import { Inject, Injectable } from '@nestjs/common';
import {
  CONSENT_NOTICE,
  csvCell,
  hasPurchaseIntent,
  normalizePhone,
  scoreLead,
  type ExportLeadsRequest,
  type ListLeadsQuery,
  type UpdateLeadRequest,
  type WidgetLeadRequest,
} from '@socialbot/contracts';
import { schema, withScope, withTenant, type DbHandle, type Tx } from '@socialbot/db';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { randomToken } from '../common/crypto.js';
import { DataCrypto } from '../common/data-crypto.js';
import { DB, REDIS } from '../infra/tokens.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import type { WidgetClaims } from '../widget/widget-token.js';
import { WidgetService } from '../widget/widget.service.js';
import { SummaryQueue } from './summary.queue.js';

const L = schema.leads;
export const LEAD_THANKS = 'Thanks! Your details were sent to the team.';
const EXPORT_TTL_SECONDS = 300;
const EXPORT_MAX_ROWS = 50_000;

type Lead = typeof L.$inferSelect;
type Purpose = 'service_followup' | 'marketing';

function encodeCursor(at: Date, id: string) {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}
function decodeCursor(s: string) {
  const [iso, id] = Buffer.from(s, 'base64url').toString('utf8').split('|');
  const at = new Date(iso ?? '');
  if (!id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/.test(id))
    throw new AppError('bad_request', 'Invalid cursor.');
  return { at, id };
}

@Injectable()
export class LeadsService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly crypto: DataCrypto,
    private readonly widget: WidgetService,
    private readonly rt: RealtimeService,
    private readonly audit: AuditService,
    private readonly summaries: SummaryQueue,
  ) {}

  private scope<T>(a: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }

  /** Consent snapshot: latest event per purpose. */
  private async consentOf(tx: Tx, tenantId: string, leadIds: string[]) {
    if (!leadIds.length) return new Map<string, Record<Purpose, boolean | null>>();
    const rows = await tx
      .select({
        leadId: schema.consentEvents.leadId,
        purpose: schema.consentEvents.purpose,
        granted: schema.consentEvents.granted,
      })
      .from(schema.consentEvents)
      .where(and(eq(schema.consentEvents.tenantId, tenantId), inArray(schema.consentEvents.leadId, leadIds)))
      .orderBy(asc(schema.consentEvents.createdAt), asc(schema.consentEvents.id));
    const out = new Map<string, Record<Purpose, boolean | null>>();
    for (const r of rows) {
      const cur = out.get(r.leadId!) ?? { service_followup: null, marketing: null };
      cur[r.purpose] = r.granted;
      out.set(r.leadId!, cur);
    }
    return out;
  }

  private async queueSummaries(tx: Tx, tenantId: string, leadId: string) {
    const [v] = await tx
      .select({ v: sql<number>`coalesce(max(${schema.leadSummaries.version}), 0)::int` })
      .from(schema.leadSummaries)
      .where(and(eq(schema.leadSummaries.tenantId, tenantId), eq(schema.leadSummaries.leadId, leadId)));
    const version = (v?.v ?? 0) + 1;
    await tx.insert(schema.leadSummaries).values([
      { tenantId, leadId, kind: 'short', version, status: 'pending' },
      { tenantId, leadId, kind: 'detailed', version, status: 'pending' },
    ]);
  }

  /** Callback / contact form from the widget. Contact fields are encrypted; duplicates are flagged, never merged. */
  async capture(c: WidgetClaims, input: WidgetLeadRequest, requestId: string) {
    const t = c.t;
    const out = await withTenant(this.dbh.db, t, async (tx) => {
      let conv = input.conversationId
        ? await this.widget.ownedConversation(tx, c, input.conversationId, true)
        : null;
      if (!conv) {
        const [created] = await tx
          .insert(schema.conversations)
          .values({ tenantId: t, botId: c.b, visitorSessionId: c.s, state: 'ai_active' })
          .returning();
        conv = created!;
      }
      const [session] = await tx
        .select({ pageUrl: schema.visitorSessions.pageUrl, utm: schema.visitorSessions.utm })
        .from(schema.visitorSessions)
        .where(and(eq(schema.visitorSessions.id, c.s), eq(schema.visitorSessions.tenantId, t)));
      const visitorText = (
        await tx
          .select({ body: schema.messages.body })
          .from(schema.messages)
          .where(
            and(
              eq(schema.messages.tenantId, t),
              eq(schema.messages.conversationId, conv.id),
              eq(schema.messages.author, 'visitor'),
            ),
          )
      )
        .map((m) => m.body)
        .concat(input.message ?? '')
        .join('\n');

      const phoneHash = input.phone ? this.crypto.hash(t, 'phone', input.phone) : null;
      const emailHash = input.email ? this.crypto.hash(t, 'email', input.email) : null;
      const [existing] = await tx
        .select()
        .from(L)
        .where(and(eq(L.tenantId, t), eq(L.conversationId, conv.id)))
        .orderBy(desc(L.createdAt))
        .limit(1)
        .for('update');
      const match = (
        await tx
          .select({ id: L.id, duplicateOfId: L.duplicateOfId })
          .from(L)
          .where(
            and(
              eq(L.tenantId, t),
              or(
                phoneHash ? eq(L.phoneHash, phoneHash) : sql`false`,
                emailHash ? eq(L.emailHash, emailHash) : sql`false`,
              ),
              existing ? sql`${L.id} <> ${existing.id}` : undefined,
            ),
          )
          .orderBy(asc(L.createdAt))
          .limit(1)
      )[0];

      const fields = {
        name: input.name ?? existing?.name ?? null,
        phoneEnc: input.phone ? this.crypto.encrypt(input.phone) : (existing?.phoneEnc ?? null),
        phoneHash: phoneHash ?? existing?.phoneHash ?? null,
        emailEnc: input.email ? this.crypto.encrypt(input.email) : (existing?.emailEnc ?? null),
        emailHash: emailHash ?? existing?.emailHash ?? null,
        city: input.city ?? existing?.city ?? null,
        pinCode: input.pinCode ?? existing?.pinCode ?? null,
        productInterest: input.productInterest ?? existing?.productInterest ?? null,
        callbackRequested: input.callback || !!existing?.callbackRequested,
      };
      const { score, rationale } = scoreLead({
        callback: fields.callbackRequested,
        purchaseIntent: hasPurchaseIntent(visitorText),
        product: !!fields.productInterest,
        contact: !!(fields.phoneHash || fields.emailHash),
      });

      let leadId: string;
      if (existing) {
        leadId = existing.id;
        await tx
          .update(L)
          .set({
            ...fields,
            intentScore: score,
            intentRationale: rationale,
            duplicateOfId: existing.duplicateOfId ?? (match ? (match.duplicateOfId ?? match.id) : null),
          })
          .where(and(eq(L.id, existing.id), eq(L.tenantId, t)));
      } else {
        const [row] = await tx
          .insert(L)
          .values({
            tenantId: t,
            botId: c.b,
            conversationId: conv.id,
            ...fields,
            sourceUrl: session?.pageUrl ?? null,
            utm: session?.utm ?? {},
            intentScore: score,
            intentRationale: rationale,
            duplicateOfId: match ? (match.duplicateOfId ?? match.id) : null,
          })
          .returning({ id: L.id });
        leadId = row!.id;
      }
      await tx.insert(schema.consentEvents).values(
        (['service_followup', 'marketing'] as const).map((purpose) => ({
          tenantId: t,
          leadId,
          visitorSessionId: c.s,
          purpose,
          channel: 'any',
          granted: purpose === 'marketing' ? input.consent.marketing : input.consent.serviceFollowup,
          noticeVersion: CONSENT_NOTICE.version,
          source: 'widget',
        })),
      );
      if (input.message)
        await this.widget.append(tx, t, conv.id, {
          author: 'visitor',
          body: input.message,
          metadata: { kind: 'contact_form' },
        });
      const thanks = await this.widget.append(tx, t, conv.id, {
        author: 'system',
        body: LEAD_THANKS,
        metadata: { reason: input.callback ? 'callback_requested' : 'lead_captured' },
      });
      await this.queueSummaries(tx, t, leadId);
      await this.audit.record(tx, {
        tenantId: t,
        actorType: 'visitor',
        action: input.callback ? 'lead.callback_requested' : 'lead.captured',
        targetType: 'lead',
        targetId: leadId,
        requestId,
        metadata: { duplicate: !!match, marketingConsent: input.consent.marketing },
      });
      return { leadId, conversationId: conv.id, seq: thanks!.seq };
    });
    await this.summaries.enqueue({ tenantId: t, leadId: out.leadId });
    this.rt.inbox(t, { type: 'conversation', id: out.conversationId });
    this.rt.visitor(out.conversationId, { type: 'message', seq: out.seq });
    return { ok: true, conversationId: out.conversationId };
  }

  async list(a: AuthContext, q: z.infer<typeof ListLeadsQuery>) {
    const t = a.tenant!.id;
    const where: (SQL | undefined)[] = [eq(L.tenantId, t)];
    if (q.status) where.push(eq(L.status, q.status));
    if (q.callback !== undefined) where.push(eq(L.callbackRequested, q.callback));
    if (q.minScore !== undefined) where.push(gte(L.intentScore, q.minScore));
    if (q.q) {
      // Contact details are encrypted: search by exact phone/email (hashed) or by name/city/product text.
      const term = q.q.trim();
      const esc = `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      const ors: SQL[] = [ilike(L.name, esc), ilike(L.city, esc), ilike(L.productInterest, esc)];
      if (term.includes('@')) ors.push(eq(L.emailHash, this.crypto.hash(t, 'email', term.toLowerCase())));
      const ph = normalizePhone(term);
      if (ph) ors.push(eq(L.phoneHash, this.crypto.hash(t, 'phone', ph)));
      where.push(or(...ors));
    }
    if (q.cursor) {
      const cur = decodeCursor(q.cursor);
      where.push(or(lt(L.createdAt, cur.at), and(eq(L.createdAt, cur.at), lt(L.id, cur.id))));
    }
    return this.scope(a, async (tx) => {
      const rows = await tx
        .select({ lead: L, ownerName: schema.users.name })
        .from(L)
        .leftJoin(schema.users, eq(schema.users.id, L.ownerUserId))
        .where(and(...where))
        .orderBy(desc(L.createdAt), desc(L.id))
        .limit(q.limit + 1);
      const page = rows.slice(0, q.limit);
      const shorts = page.length
        ? await tx
            .select({
              leadId: schema.leadSummaries.leadId,
              content: schema.leadSummaries.content,
              status: schema.leadSummaries.status,
              version: schema.leadSummaries.version,
            })
            .from(schema.leadSummaries)
            .where(
              and(
                eq(schema.leadSummaries.tenantId, t),
                eq(schema.leadSummaries.kind, 'short'),
                inArray(
                  schema.leadSummaries.leadId,
                  page.map((r) => r.lead.id),
                ),
              ),
            )
            .orderBy(desc(schema.leadSummaries.version))
        : [];
      const consent = await this.consentOf(
        tx,
        t,
        page.map((r) => r.lead.id),
      );
      const last = page.at(-1);
      return {
        items: page.map(({ lead, ownerName }) => {
          const s = shorts.find((x) => x.leadId === lead.id);
          return {
            id: lead.id,
            name: lead.name,
            phone: this.crypto.decrypt(lead.phoneEnc),
            email: this.crypto.decrypt(lead.emailEnc),
            city: lead.city,
            productInterest: lead.productInterest,
            status: lead.status,
            score: lead.intentScore,
            callbackRequested: lead.callbackRequested,
            duplicateOfId: lead.duplicateOfId,
            owner: lead.ownerUserId ? { id: lead.ownerUserId, name: ownerName } : null,
            summary: s ? { status: s.status, content: s.content } : null,
            consent: consent.get(lead.id) ?? { service_followup: null, marketing: null },
            createdAt: lead.createdAt,
          };
        }),
        nextCursor: rows.length > q.limit && last ? encodeCursor(last.lead.createdAt, last.lead.id) : null,
      };
    });
  }

  private async row(tx: Tx, a: AuthContext, id: string, lock = false): Promise<Lead> {
    const q = tx
      .select()
      .from(L)
      .where(and(eq(L.id, id), eq(L.tenantId, a.tenant!.id)));
    const [lead] = lock ? await q.for('update') : await q;
    if (!lead) throw new AppError('not_found', 'Lead not found.');
    return lead;
  }

  async detail(a: AuthContext, id: string) {
    const t = a.tenant!.id;
    return this.scope(a, async (tx) => {
      const lead = await this.row(tx, a, id);
      const transcript = lead.conversationId
        ? await tx
            .select({
              seq: schema.messages.seq,
              author: schema.messages.author,
              authorName: schema.users.name,
              body: schema.messages.body,
              createdAt: schema.messages.createdAt,
            })
            .from(schema.messages)
            .leftJoin(schema.users, eq(schema.users.id, schema.messages.authorUserId))
            .where(
              and(eq(schema.messages.tenantId, t), eq(schema.messages.conversationId, lead.conversationId)),
            )
            .orderBy(asc(schema.messages.seq))
            .limit(1000)
        : [];
      const sums = await tx
        .select({
          kind: schema.leadSummaries.kind,
          status: schema.leadSummaries.status,
          content: schema.leadSummaries.content,
          error: schema.leadSummaries.error,
          version: schema.leadSummaries.version,
          editedBy: schema.users.name,
          updatedAt: schema.leadSummaries.updatedAt,
        })
        .from(schema.leadSummaries)
        .leftJoin(schema.users, eq(schema.users.id, schema.leadSummaries.editedBy))
        .where(and(eq(schema.leadSummaries.tenantId, t), eq(schema.leadSummaries.leadId, id)))
        .orderBy(desc(schema.leadSummaries.version));
      const consentLog = await tx
        .select({
          purpose: schema.consentEvents.purpose,
          granted: schema.consentEvents.granted,
          noticeVersion: schema.consentEvents.noticeVersion,
          source: schema.consentEvents.source,
          createdAt: schema.consentEvents.createdAt,
        })
        .from(schema.consentEvents)
        .where(and(eq(schema.consentEvents.tenantId, t), eq(schema.consentEvents.leadId, id)))
        .orderBy(asc(schema.consentEvents.createdAt), asc(schema.consentEvents.id));
      const duplicates = await tx
        .select({ id: L.id, name: L.name, createdAt: L.createdAt })
        .from(L)
        .where(
          and(
            eq(L.tenantId, t),
            sql`${L.id} <> ${id}`,
            or(eq(L.duplicateOfId, lead.duplicateOfId ?? id), eq(L.id, lead.duplicateOfId ?? sql`null`)),
          ),
        )
        .orderBy(asc(L.createdAt))
        .limit(20);
      const [owner] = lead.ownerUserId
        ? await tx
            .select({ id: schema.users.id, name: schema.users.name })
            .from(schema.users)
            .where(eq(schema.users.id, lead.ownerUserId))
        : [];
      const latest = (kind: 'short' | 'detailed') => sums.find((s) => s.kind === kind) ?? null;
      const consent = (await this.consentOf(tx, t, [id])).get(id) ?? {
        service_followup: null,
        marketing: null,
      };
      return {
        id: lead.id,
        name: lead.name,
        phone: this.crypto.decrypt(lead.phoneEnc),
        email: this.crypto.decrypt(lead.emailEnc),
        city: lead.city,
        area: lead.area,
        pinCode: lead.pinCode,
        productInterest: lead.productInterest,
        sourceUrl: lead.sourceUrl,
        utm: lead.utm,
        status: lead.status,
        score: lead.intentScore,
        scoreRationale: lead.intentRationale,
        callbackRequested: lead.callbackRequested,
        owner: owner ?? null,
        conversationId: lead.conversationId,
        createdAt: lead.createdAt,
        updatedAt: lead.updatedAt,
        summaries: { short: latest('short'), detailed: latest('detailed') },
        consent,
        consentLog,
        duplicates,
        transcript,
      };
    });
  }

  async update(a: AuthContext, id: string, patch: z.infer<typeof UpdateLeadRequest>, requestId: string) {
    const t = a.tenant!.id;
    return this.scope(a, async (tx) => {
      const lead = await this.row(tx, a, id, true);
      if (patch.ownerUserId) {
        const [m] = await tx
          .select({ status: schema.memberships.status })
          .from(schema.memberships)
          .where(and(eq(schema.memberships.tenantId, t), eq(schema.memberships.userId, patch.ownerUserId)));
        if (m?.status !== 'active') throw new AppError('validation_failed', 'Pick an active team member.');
      }
      const product = patch.productInterest !== undefined ? patch.productInterest : lead.productInterest;
      const rescored = scoreLead({
        callback: lead.callbackRequested,
        purchaseIntent: lead.intentRationale.some((r) => r.points === 30),
        product: !!product,
        contact: !!(lead.phoneHash || lead.emailHash),
      });
      await tx
        .update(L)
        .set({ ...patch, intentScore: rescored.score, intentRationale: rescored.rationale })
        .where(and(eq(L.id, id), eq(L.tenantId, t)));
      const changed = Object.fromEntries(
        Object.entries(patch).map(([k, v]) => [
          k,
          { from: (lead as Record<string, unknown>)[k] ?? null, to: v },
        ]),
      );
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'lead.updated',
        targetType: 'lead',
        targetId: id,
        requestId,
        metadata: { changed },
      });
      return { ok: true };
    });
  }

  /** Manual edit creates a new version (audit trail); the AI text is kept as an older version. */
  async editSummary(
    a: AuthContext,
    id: string,
    kind: 'short' | 'detailed',
    content: string,
    requestId: string,
  ) {
    if (kind === 'short' && content.length > 160)
      throw new AppError('validation_failed', 'Short summaries are at most 160 characters.');
    const t = a.tenant!.id;
    return this.scope(a, async (tx) => {
      await this.row(tx, a, id, true);
      const [v] = await tx
        .select({ v: sql<number>`coalesce(max(${schema.leadSummaries.version}), 0)::int` })
        .from(schema.leadSummaries)
        .where(
          and(
            eq(schema.leadSummaries.tenantId, t),
            eq(schema.leadSummaries.leadId, id),
            eq(schema.leadSummaries.kind, kind),
          ),
        );
      const version = (v?.v ?? 0) + 1;
      await tx
        .insert(schema.leadSummaries)
        .values({ tenantId: t, leadId: id, kind, version, status: 'ready', content, editedBy: a.user.id });
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'lead.summary_edited',
        targetType: 'lead',
        targetId: id,
        requestId,
        metadata: { kind, version },
      });
      return { kind, version, content };
    });
  }

  async regenerate(a: AuthContext, id: string) {
    const t = a.tenant!.id;
    await this.scope(a, async (tx) => {
      await this.row(tx, a, id, true);
      await this.queueSummaries(tx, t, id);
    });
    await this.summaries.enqueue({ tenantId: t, leadId: id });
    return { status: 'pending' };
  }

  /** Records a consent change made on the visitor's behalf (e.g. they asked by phone to stop marketing). */
  async changeConsent(a: AuthContext, id: string, purpose: Purpose, granted: boolean, requestId: string) {
    const t = a.tenant!.id;
    return this.scope(a, async (tx) => {
      await this.row(tx, a, id);
      await tx.insert(schema.consentEvents).values({
        tenantId: t,
        leadId: id,
        purpose,
        channel: 'any',
        granted,
        noticeVersion: CONSENT_NOTICE.version,
        source: 'agent',
      });
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: granted ? 'lead.consent_granted' : 'lead.consent_withdrawn',
        targetType: 'lead',
        targetId: id,
        requestId,
        metadata: { purpose },
      });
      return (await this.consentOf(tx, t, [id])).get(id);
    });
  }

  /** Step 1 of an export: a single-use download link valid for 5 minutes, bound to this user. */
  async createExport(a: AuthContext, filters: z.infer<typeof ExportLeadsRequest>, requestId: string) {
    const token = randomToken(24);
    await this.redis.set(
      `leadexport:${token}`,
      JSON.stringify({ tenantId: a.tenant!.id, userId: a.user.id, filters }),
      'EX',
      EXPORT_TTL_SECONDS,
    );
    await this.scope(a, (tx) =>
      this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'lead.export_requested',
        targetType: 'tenant',
        targetId: a.tenant!.id,
        requestId,
        metadata: { filters },
      }),
    );
    return {
      url: `/leads/exports/${token}`,
      expiresAt: new Date(Date.now() + EXPORT_TTL_SECONDS * 1000).toISOString(),
    };
  }

  /** Step 2: the CSV. Marketing exports contain only leads whose latest marketing consent is granted. */
  async download(a: AuthContext, token: string, requestId: string) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token))
      throw new AppError('not_found', 'This download link is invalid.');
    const raw = await this.redis.getdel(`leadexport:${token}`);
    if (!raw) throw new AppError('not_found', 'This download link has expired. Start the export again.');
    const job = JSON.parse(raw) as {
      tenantId: string;
      userId: string;
      filters: z.infer<typeof ExportLeadsRequest>;
    };
    if (job.tenantId !== a.tenant!.id || job.userId !== a.user.id)
      throw new AppError('not_found', 'This download link is invalid.');
    const f = job.filters;
    const t = a.tenant!.id;
    return this.scope(a, async (tx) => {
      const where: (SQL | undefined)[] = [eq(L.tenantId, t), isNull(L.duplicateOfId)];
      if (f.status) where.push(eq(L.status, f.status));
      if (f.from) where.push(gte(L.createdAt, new Date(`${f.from}T00:00:00+05:30`)));
      if (f.to)
        where.push(lt(L.createdAt, new Date(new Date(`${f.to}T00:00:00+05:30`).getTime() + 86_400_000)));
      const rows = await tx
        .select({ lead: L, ownerName: schema.users.name })
        .from(L)
        .leftJoin(schema.users, eq(schema.users.id, L.ownerUserId))
        .where(and(...where))
        .orderBy(asc(L.createdAt))
        .limit(EXPORT_MAX_ROWS);
      const ids = rows.map((r) => r.lead.id);
      const consent = await this.consentOf(tx, t, ids);
      const shorts = ids.length
        ? await tx
            .select({
              leadId: schema.leadSummaries.leadId,
              content: schema.leadSummaries.content,
              version: schema.leadSummaries.version,
            })
            .from(schema.leadSummaries)
            .where(
              and(
                eq(schema.leadSummaries.tenantId, t),
                eq(schema.leadSummaries.kind, 'short'),
                eq(schema.leadSummaries.status, 'ready'),
                inArray(schema.leadSummaries.leadId, ids),
              ),
            )
            .orderBy(desc(schema.leadSummaries.version))
        : [];
      const header = [
        'Created (IST)',
        'Name',
        'Phone',
        'Email',
        'City',
        'PIN code',
        'Product interest',
        'Status',
        'Score',
        'Callback requested',
        'Source page',
        'UTM source',
        'UTM medium',
        'UTM campaign',
        'Short summary',
        'Service follow-up consent',
        'Marketing consent',
        'Owner',
      ];
      const lines = [header.map(csvCell).join(',')];
      let exported = 0;
      let excluded = 0;
      const yesNo = (v: boolean | null) => (v === null ? 'not asked' : v ? 'yes' : 'withdrawn/no');
      for (const { lead, ownerName } of rows) {
        const c = consent.get(lead.id) ?? { service_followup: null, marketing: null };
        if (f.purpose === 'marketing' && c.marketing !== true) {
          excluded++;
          continue;
        }
        // Service exports keep the record but drop contact details if follow-up consent was withdrawn.
        const contactOk = f.purpose === 'marketing' || c.service_followup !== false;
        lines.push(
          [
            new Date(lead.createdAt.getTime() + 5.5 * 3600_000).toISOString().replace('T', ' ').slice(0, 16),
            lead.name,
            contactOk ? this.crypto.decrypt(lead.phoneEnc) : '',
            contactOk ? this.crypto.decrypt(lead.emailEnc) : '',
            lead.city,
            lead.pinCode,
            lead.productInterest,
            lead.status,
            lead.intentScore,
            lead.callbackRequested ? 'yes' : 'no',
            lead.sourceUrl,
            lead.utm.utm_source,
            lead.utm.utm_medium,
            lead.utm.utm_campaign,
            shorts.find((s) => s.leadId === lead.id)?.content,
            yesNo(c.service_followup),
            yesNo(c.marketing),
            ownerName,
          ]
            .map(csvCell)
            .join(','),
        );
        exported++;
      }
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'lead.exported',
        targetType: 'tenant',
        targetId: t,
        requestId,
        metadata: { filters: f, exported, excludedWithoutConsent: excluded },
      });
      return { csv: `\uFEFF${lines.join('\r\n')}\r\n`, exported };
    });
  }
}
