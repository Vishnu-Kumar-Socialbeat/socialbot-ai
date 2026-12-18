import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import {
  normalizePhone,
  WORKSPACE_DELETION_COOLING_OFF_DAYS,
  type ErasureRequest,
} from '@socialbot/contracts';
import { schema, withScope, withTenant, type DbHandle, type Tx } from '@socialbot/db';
import { and, desc, eq, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { widgetConfigCacheKey } from '../bots/bots.service.js';
import { AppError } from '../common/app-error.js';
import { DataCrypto } from '../common/data-crypto.js';
import type { Logger } from '../common/logger.js';
import { DB, ENV, LOGGER, REDIS } from '../infra/tokens.js';
import { MailService } from '../mail/mail.service.js';
import { StorageService } from '../storage/storage.service.js';

const D = schema.deletionRequests;
const L = schema.leads;

/**
 * Tenant content removed by a workspace purge, children before parents where there is no cascade.
 * Kept on purpose (D-034): the tenant row (name, GSTIN, billing address), subscriptions, invoices, payments,
 * refunds, usage ledger and audit log, because tax and accounting law require billing records to be retained.
 */
const PURGE_TABLES = [
  'lead_summaries',
  'leads',
  'conversation_tags',
  'internal_notes',
  'assignments',
  'messages',
  'conversations',
  'visitor_sessions',
  'canned_replies',
  'tags',
  'chunks',
  'documents',
  'ingestion_jobs',
  'faq_entries',
  'source_versions',
  'knowledge_sources',
  'products',
  'dealers',
  'theme_assets',
  'trigger_rules',
  'domains',
  'bot_versions',
  'bots',
  'integrations',
  'webhook_deliveries',
  'export_jobs',
  'support_access_grants',
  'invitations',
  'tenant_entitlements',
  'usage_counters',
  'memberships',
] as const;

@Injectable()
export class PrivacyService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: ApiEnv,
    @Inject(LOGGER) private readonly log: Logger,
    private readonly crypto: DataCrypto,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  private scope<T>(a: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }

  /** Recent privacy requests for this workspace (no erased values are stored, only counts). */
  history(a: AuthContext) {
    return this.scope(a, (tx) =>
      tx
        .select({
          id: D.id,
          scope: D.scope,
          status: D.status,
          executeAfter: D.executeAfter,
          result: D.result,
          completedAt: D.completedAt,
          createdAt: D.createdAt,
          requestedBy: schema.users.name,
        })
        .from(D)
        .leftJoin(schema.users, eq(schema.users.id, D.requestedBy))
        .where(eq(D.tenantId, a.tenant!.id))
        .orderBy(desc(D.createdAt))
        .limit(20),
    );
  }

  /**
   * Erase one person: every lead matching the phone or email (exact, via the per-tenant hash), the chats
   * those leads came from, their visitor sessions, summaries and consent records.
   */
  async erase(a: AuthContext, input: z.infer<typeof ErasureRequest>, requestId: string) {
    const t = a.tenant!.id;
    const ors: SQL[] = [];
    if (input.email) ors.push(eq(L.emailHash, this.crypto.hash(t, 'email', input.email)));
    if (input.phone) {
      const p = normalizePhone(input.phone);
      if (!p)
        throw new AppError('validation_failed', 'Enter a valid phone number.', [
          { path: 'phone', message: 'Enter a valid phone number' },
        ]);
      ors.push(eq(L.phoneHash, this.crypto.hash(t, 'phone', p)));
    }
    return this.scope(a, async (tx) => {
      const leads = await tx
        .select({ id: L.id, conversationId: L.conversationId })
        .from(L)
        .where(and(eq(L.tenantId, t), or(...ors)));
      const convIds = leads.map((l) => l.conversationId).filter((x): x is string => !!x);
      let sessions = 0;
      let conversations = 0;
      if (convIds.length) {
        const convs = await tx
          .select({ id: schema.conversations.id, vs: schema.conversations.visitorSessionId })
          .from(schema.conversations)
          .where(and(eq(schema.conversations.tenantId, t), inArray(schema.conversations.id, convIds)));
        const vsIds = convs.map((c) => c.vs).filter((x): x is string => !!x);
        conversations = (
          await tx
            .delete(schema.conversations)
            .where(and(eq(schema.conversations.tenantId, t), inArray(schema.conversations.id, convIds)))
            .returning({ id: schema.conversations.id })
        ).length;
        if (vsIds.length)
          sessions = (
            await tx
              .delete(schema.visitorSessions)
              .where(and(eq(schema.visitorSessions.tenantId, t), inArray(schema.visitorSessions.id, vsIds)))
              .returning({ id: schema.visitorSessions.id })
          ).length;
      }
      if (leads.length)
        await tx.delete(L).where(
          and(
            eq(L.tenantId, t),
            inArray(
              L.id,
              leads.map((l) => l.id),
            ),
          ),
        );
      const result = { leads: leads.length, conversations, visitorSessions: sessions };
      const [req] = await tx
        .insert(D)
        .values({
          tenantId: t,
          scope: 'person',
          requestedBy: a.user.id,
          status: 'completed',
          result,
          completedAt: new Date(),
        })
        .returning({ id: D.id });
      // The audit entry records that an erasure happened and its size, never who was erased.
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'privacy.erased',
        targetType: 'deletion_request',
        targetId: req!.id,
        metadata: { ...result, reason: input.reason },
        requestId,
      });
      return result;
    });
  }

  async scheduleWorkspaceDeletion(a: AuthContext, confirmName: string, requestId: string) {
    const t = a.tenant!.id;
    if (confirmName.trim() !== a.tenant!.name.trim())
      throw new AppError('validation_failed', 'Type the workspace name exactly to confirm.', [
        { path: 'confirmName', message: 'Does not match the workspace name' },
      ]);
    const executeAfter = new Date(Date.now() + WORKSPACE_DELETION_COOLING_OFF_DAYS * 86_400_000);
    await this.scope(a, async (tx) => {
      const [paying] = await tx
        .select({ id: schema.subscriptions.id })
        .from(schema.subscriptions)
        .where(
          and(
            eq(schema.subscriptions.tenantId, t),
            inArray(schema.subscriptions.status, ['active', 'past_due', 'grace']),
            eq(schema.subscriptions.cancelAtPeriodEnd, false),
          ),
        );
      if (paying)
        throw new AppError(
          'conflict',
          'Cancel your subscription in Billing first, then delete the workspace.',
        );
      const [open] = await tx
        .select({ id: D.id })
        .from(D)
        .where(and(eq(D.tenantId, t), eq(D.scope, 'tenant'), eq(D.status, 'scheduled')));
      if (open) throw new AppError('conflict', 'Deletion is already scheduled.');
      const [req] = await tx
        .insert(D)
        .values({
          tenantId: t,
          scope: 'tenant',
          targetId: t,
          requestedBy: a.user.id,
          status: 'scheduled',
          executeAfter,
        })
        .returning({ id: D.id });
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'workspace.deletion_scheduled',
        targetType: 'deletion_request',
        targetId: req!.id,
        metadata: { executeAfter: executeAfter.toISOString() },
        requestId,
      });
    });
    const when = executeAfter.toLocaleString('en-IN', {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    });
    const m = this.mail.render({
      heading: 'Your workspace is scheduled for deletion',
      intro: `${a.tenant!.name} and all its chats, leads and knowledge will be permanently deleted on ${when} IST. To keep it, open Settings and cancel the deletion before then. We suggest downloading a data export first.`,
      cta: { label: 'Open settings', url: `${this.env.WEB_ORIGIN}/app/settings` },
    });
    await this.mail.send({ to: a.user.email, subject: 'Workspace deletion scheduled', ...m });
    return { executeAfter };
  }

  async cancelWorkspaceDeletion(a: AuthContext, requestId: string) {
    const t = a.tenant!.id;
    await this.scope(a, async (tx) => {
      const [row] = await tx
        .update(D)
        .set({ status: 'cancelled', completedAt: new Date() })
        .where(and(eq(D.tenantId, t), eq(D.scope, 'tenant'), eq(D.status, 'scheduled')))
        .returning({ id: D.id });
      if (!row) throw new AppError('not_found', 'No deletion is scheduled.');
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'workspace.deletion_cancelled',
        targetType: 'deletion_request',
        targetId: row.id,
        requestId,
      });
    });
    return { status: 'cancelled' };
  }

  async scheduledDeletion(a: AuthContext) {
    return this.scope(a, async (tx) => {
      const [row] = await tx
        .select({ id: D.id, executeAfter: D.executeAfter, createdAt: D.createdAt })
        .from(D)
        .where(and(eq(D.tenantId, a.tenant!.id), eq(D.scope, 'tenant'), eq(D.status, 'scheduled')));
      return row ?? null;
    });
  }

  /** Maintenance: purge workspaces whose cooling-off period has ended. */
  async runDuePurges() {
    const { rows } = await this.dbh.db.execute<{ id: string; tenant_id: string }>(
      sql`select * from due_workspace_deletions(5)`,
    );
    for (const r of rows) await this.purge(r.tenant_id, r.id);
    return rows.length;
  }

  async purge(tenantId: string, requestId: string) {
    try {
      const botIds = await withTenant(this.dbh.db, tenantId, (tx) =>
        tx.select({ p: schema.bots.publicId }).from(schema.bots).where(eq(schema.bots.tenantId, tenantId)),
      );
      const result: Record<string, number> = {};
      await withTenant(this.dbh.db, tenantId, async (tx) => {
        // Re-check inside the transaction: the owner may have cancelled a moment ago.
        const [req] = await tx
          .select({ status: D.status })
          .from(D)
          .where(and(eq(D.id, requestId), eq(D.tenantId, tenantId)))
          .for('update');
        if (req?.status !== 'scheduled') return;
        // Consent records are append-only for the API role; a definer function removes them for a due purge.
        const c = await tx.execute<{ n: string }>(
          sql`select purge_tenant_consent(${tenantId}::uuid, ${requestId}::uuid) as n`,
        );
        result.consent_events = Number(c.rows[0]?.n ?? 0);
        for (const table of PURGE_TABLES) {
          const r = await tx.execute(sql`delete from ${sql.identifier(table)} where tenant_id = ${tenantId}`);
          result[table] = r.rowCount ?? 0;
        }
        await tx
          .update(schema.tenants)
          .set({
            status: 'cancelled',
            deletedAt: new Date(),
            website: null,
            industry: null,
            updatedAt: new Date(),
          })
          .where(eq(schema.tenants.id, tenantId));
        await tx
          .update(D)
          .set({ status: 'completed', completedAt: new Date(), result })
          .where(eq(D.id, requestId));
        await this.audit.record(tx, {
          tenantId,
          actorUserId: null,
          actorType: 'system',
          action: 'workspace.purged',
          targetType: 'tenant',
          targetId: tenantId,
          metadata: result,
          requestId: `purge:${requestId}`,
        });
      });
      if (!Object.keys(result).length) return;
      // Sessions pointing at the workspace drop back to "no workspace selected".
      await this.dbh.db
        .update(schema.sessions)
        .set({ activeTenantId: null })
        .where(and(isNotNull(schema.sessions.activeTenantId), eq(schema.sessions.activeTenantId, tenantId)));
      await this.storage.removeTenant(tenantId);
      if (botIds.length) await this.redis.del(...botIds.map((b) => widgetConfigCacheKey(b.p)));
      this.log.info({ tenantId, rows: result }, 'workspace purged');
    } catch (err) {
      this.log.error({ err, tenantId }, 'workspace purge failed');
      await withTenant(this.dbh.db, tenantId, (tx) =>
        tx.update(D).set({ error: 'Purge failed; will retry.' }).where(eq(D.id, requestId)),
      );
    }
  }
}
