import { Inject, Injectable } from '@nestjs/common';
import { EXPORT_RETENTION_DAYS } from '@socialbot/contracts';
import { schema, withScope, withTenant, type DbHandle, type Tx } from '@socialbot/db';
import { and, desc, eq, sql } from 'drizzle-orm';
import JSZip from 'jszip';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { DataCrypto } from '../common/data-crypto.js';
import type { Logger } from '../common/logger.js';
import { DB, LOGGER } from '../infra/tokens.js';
import { StorageService } from '../storage/storage.service.js';

const E = schema.exportJobs;

/**
 * Tables included in a workspace export, in the order a reader would want them. Every row is filtered by
 * tenant explicitly as well as by RLS. Columns holding secrets or derived data are dropped (see SKIP).
 */
const TABLES = [
  'memberships',
  'invitations',
  'bots',
  'bot_versions',
  'domains',
  'trigger_rules',
  'knowledge_sources',
  'source_versions',
  'documents',
  'faq_entries',
  'products',
  'dealers',
  'visitor_sessions',
  'conversations',
  'messages',
  'internal_notes',
  'tags',
  'conversation_tags',
  'canned_replies',
  'leads',
  'lead_summaries',
  'consent_events',
  'subscriptions',
  'invoices',
  'payments',
  'refunds',
  'usage_ledger',
  'audit_events',
] as const;
/** Hashes, tokens, secrets, ciphertext and embeddings are never exported. */
const SKIP = /(hash|token|secret|embedding|_enc|tsv)$/;
/** In-memory zip: refuse very large workspaces rather than exhaust the worker (raise with a streaming writer). */
const MAX_FILE_BYTES = 512 * 1024 * 1024;

const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // formula-safe for spreadsheet apps
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

@Injectable()
export class ExportService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(LOGGER) private readonly log: Logger,
    private readonly crypto: DataCrypto,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  private scope<T>(a: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }

  list(a: AuthContext) {
    return this.scope(a, (tx) =>
      tx
        .select({
          id: E.id,
          status: E.status,
          sizeBytes: E.sizeBytes,
          counts: E.counts,
          error: E.error,
          expiresAt: E.expiresAt,
          downloadedAt: E.downloadedAt,
          completedAt: E.completedAt,
          createdAt: E.createdAt,
        })
        .from(E)
        .where(eq(E.tenantId, a.tenant!.id))
        .orderBy(desc(E.createdAt))
        .limit(10),
    );
  }

  async request(a: AuthContext, requestId: string) {
    const t = a.tenant!.id;
    const id = await this.scope(a, async (tx) => {
      const [busy] = await tx
        .select({ id: E.id })
        .from(E)
        .where(and(eq(E.tenantId, t), sql`${E.status} in ('pending','running')`));
      if (busy) throw new AppError('conflict', 'An export is already being prepared.');
      const [row] = await tx
        .insert(E)
        .values({ tenantId: t, requestedBy: a.user.id })
        .returning({ id: E.id });
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'data_export.requested',
        targetType: 'export_job',
        targetId: row!.id,
        requestId,
      });
      return row!.id;
    });
    return { id, tenantId: t };
  }

  /** Builds the zip. Runs in the worker (or inline in development/tests). */
  async build(tenantId: string, jobId: string) {
    const claimed = await withTenant(this.dbh.db, tenantId, (tx) =>
      tx
        .update(E)
        .set({ status: 'running' })
        .where(and(eq(E.id, jobId), eq(E.tenantId, tenantId), eq(E.status, 'pending')))
        .returning({ id: E.id }),
    );
    if (!claimed.length) return;
    try {
      const zip = new JSZip();
      const counts: Record<string, number> = {};
      let fileBytes = 0;
      await withTenant(this.dbh.db, tenantId, async (tx) => {
        const [tenant] = await tx.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId));
        zip.file('workspace.json', JSON.stringify(tenant, null, 2));
        for (const table of TABLES) {
          const { rows } = await tx.execute<Record<string, unknown>>(
            sql`select * from ${sql.identifier(table)} where tenant_id = ${tenantId} order by 1`,
          );
          const out = rows.map((r) => this.clean(table, r));
          counts[table] = out.length;
          if (
            table === 'leads' ||
            table === 'faq_entries' ||
            table === 'dealers' ||
            table === 'canned_replies'
          )
            zip.file(`${table}.csv`, this.csv(out));
          zip.file(`${table}.jsonl`, out.map((r) => JSON.stringify(r)).join('\n'));
        }
        // Members' names and emails (the users table itself is not tenant-owned).
        const members = await tx
          .select({ name: schema.users.name, email: schema.users.email, role: schema.memberships.role })
          .from(schema.memberships)
          .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
          .where(eq(schema.memberships.tenantId, tenantId));
        zip.file('team.csv', this.csv(members));
        // Original uploaded files and widget images.
        const files = await tx.execute<{ key: string; name: string }>(sql`
          select v.storage_key as key, coalesce(s.title, s.id::text) || '-v' || v.version as name
            from source_versions v join knowledge_sources s on s.id = v.source_id
           where v.tenant_id = ${tenantId} and v.storage_key is not null
          union all
          select a.storage_key, 'widget-image-' || a.id from theme_assets a where a.tenant_id = ${tenantId}`);
        let n = 0;
        for (const f of files.rows) {
          const data = await this.storage.get('clean', f.key).catch(() => null);
          if (!data) continue;
          fileBytes += data.length;
          if (fileBytes > MAX_FILE_BYTES)
            throw new Error('Files are larger than this export can hold in one archive.');
          zip.file(`files/${f.name.replace(/[^\w.-]+/g, '_').slice(0, 120)}`, data);
          n++;
        }
        counts.files = n;
      });
      zip.file(
        'README.txt',
        [
          'SocialBot AI workspace export',
          `Created ${new Date().toISOString()}`,
          '',
          'Each table is one JSON object per line (.jsonl); leads, FAQs, dealers and canned replies are also CSV.',
          'Lead phone numbers and emails are decrypted for you. Password hashes, tokens, secrets and search',
          'embeddings are not included. Original uploaded files are in files/.',
        ].join('\n'),
      );
      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const key = `${tenantId}/exports/${jobId}`;
      await this.storage.put('clean', key, buf);
      await withTenant(this.dbh.db, tenantId, (tx) =>
        tx
          .update(E)
          .set({
            status: 'ready',
            storageKey: key,
            sizeBytes: buf.length,
            counts,
            completedAt: new Date(),
            expiresAt: new Date(Date.now() + EXPORT_RETENTION_DAYS * 86_400_000),
          })
          .where(eq(E.id, jobId)),
      );
    } catch (err) {
      this.log.error({ err, jobId }, 'export failed');
      await withTenant(this.dbh.db, tenantId, (tx) =>
        tx
          .update(E)
          .set({
            status: 'failed',
            error:
              err instanceof Error && err.message.startsWith('Files are') ? err.message : 'Export failed.',
            completedAt: new Date(),
          })
          .where(eq(E.id, jobId)),
      );
    }
  }

  private clean(table: string, r: Record<string, unknown>) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) if (!SKIP.test(k)) out[k] = v;
    if (table === 'leads') {
      out.phone = this.crypto.decrypt(r.phone_enc as Buffer | null);
      out.email = this.crypto.decrypt(r.email_enc as Buffer | null);
    }
    return out;
  }

  private csv(rows: Record<string, unknown>[]) {
    if (!rows.length) return '';
    const cols = Object.keys(rows[0]!);
    return [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n');
  }

  async download(a: AuthContext, id: string, requestId: string) {
    const t = a.tenant!.id;
    const row = await this.scope(a, async (tx) => {
      const [r] = await tx
        .select()
        .from(E)
        .where(and(eq(E.id, id), eq(E.tenantId, t)));
      if (!r || r.status !== 'ready' || !r.storageKey || (r.expiresAt && r.expiresAt.getTime() < Date.now()))
        throw new AppError('not_found', 'That export is not available. Request a new one.');
      await tx.update(E).set({ downloadedAt: new Date() }).where(eq(E.id, id));
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'data_export.downloaded',
        targetType: 'export_job',
        targetId: id,
        requestId,
      });
      return r;
    });
    return { data: await this.storage.get('clean', row.storageKey!), createdAt: row.createdAt };
  }

  /** Maintenance: delete export files past their retention. */
  async expire() {
    const { rows } = await this.dbh.db.execute<{ id: string; tenant_id: string; storage_key: string }>(
      sql`select * from expired_exports(200)`,
    );
    for (const r of rows) {
      await this.storage.remove(r.storage_key);
      await withTenant(this.dbh.db, r.tenant_id, (tx) =>
        tx.update(E).set({ status: 'expired', storageKey: null }).where(eq(E.id, r.id)),
      );
    }
    return rows.length;
  }
}
