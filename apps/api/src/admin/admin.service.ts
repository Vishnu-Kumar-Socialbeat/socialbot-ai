import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import type { AdminFlagRequest, AdminTenantsQuery, AdminTenantStatusRequest } from '@socialbot/contracts';
import { schema, withTenant, type DbHandle } from '@socialbot/db';
import { eq, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { widgetConfigCacheKey } from '../bots/bots.service.js';
import { AppError } from '../common/app-error.js';
import { DB, ENV, REDIS } from '../infra/tokens.js';
import { INGEST_QUEUE_NAME } from '../knowledge/ingestion.queue.js';
import { SUMMARY_QUEUE_NAME } from '../leads/summary.queue.js';
import { EXPORT_QUEUE_NAME } from '../privacy/export.queue.js';
import { Queue } from 'bullmq';

const PAGE = 25;
const NOT_FOUND = 'That workspace does not exist.';

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

/**
 * Platform console (PRD §9). Every read goes through SECURITY DEFINER functions that return metadata and
 * aggregates only (D-033): the API never reads tenant message text, contact fields or knowledge content here.
 */
@Injectable()
export class AdminService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: ApiEnv,
  ) {}

  private get db() {
    return this.dbh.db;
  }

  /** Background queue depth: waiting, delayed and failed jobs per queue (a backlog alert signal). */
  async queues() {
    const out: Record<string, { waiting: number; active: number; delayed: number; failed: number }> = {};
    const conn = this.redis.duplicate({ maxRetriesPerRequest: null });
    try {
      for (const name of [INGEST_QUEUE_NAME, SUMMARY_QUEUE_NAME, EXPORT_QUEUE_NAME]) {
        const q = new Queue(name, { connection: conn });
        try {
          const c = await q.getJobCounts('waiting', 'active', 'delayed', 'failed');
          out[name] = {
            waiting: c.waiting ?? 0,
            active: c.active ?? 0,
            delayed: c.delayed ?? 0,
            failed: c.failed ?? 0,
          };
        } finally {
          await q.close();
        }
      }
    } finally {
      await conn.quit().catch(() => undefined);
    }
    return out;
  }

  async summary() {
    const { rows } = await this.db.execute<{ s: Record<string, unknown> }>(
      sql`select admin_platform_summary() as s`,
    );
    const s = rows[0]!.s as {
      aiTokensMonth: { input: number | string; output: number | string };
    } & Record<string, unknown>;
    const input = num(s.aiTokensMonth.input);
    const output = num(s.aiTokensMonth.output);
    const inRate = this.env.AI_COST_INR_PER_MTOK_INPUT;
    const outRate = this.env.AI_COST_INR_PER_MTOK_OUTPUT;
    return {
      ...s,
      queues: await this.queues(),
      aiTokensMonth: { input, output },
      // Only when the operator set both rates; otherwise the console says the rates are not configured.
      aiCostEstimateInr:
        inRate !== undefined && outRate !== undefined
          ? Math.round(((input / 1e6) * inRate + (output / 1e6) * outRate) * 100) / 100
          : null,
    };
  }

  async tenants(q: z.infer<typeof AdminTenantsQuery>, a: AuthContext) {
    const { rows } = await this.db.execute<{
      id: string;
      name: string;
      slug: string;
      status: string;
      plan_id: string | null;
      subscription_status: string | null;
      created_at: string;
      members: string;
      bots: string;
      leads_30d: string;
      ai_sessions_month: string;
      last_activity: string | null;
      total: string;
    }>(
      sql`select * from admin_tenants(${q.q ?? null}, ${q.status ?? null}, ${PAGE}, ${(q.page - 1) * PAGE})`,
    );
    // Support staff see a workspace's name in the list, but its details only while the client has granted access.
    const granted =
      a.user.platformRole === 'support'
        ? await this.grantedSet(
            rows.map((r) => r.id),
            a.user.id,
          )
        : null;
    return {
      page: q.page,
      pageSize: PAGE,
      total: rows.length ? num(rows[0]!.total) : 0,
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        status: r.status,
        planId: r.plan_id,
        subscriptionStatus: r.subscription_status,
        createdAt: new Date(r.created_at).toISOString(),
        members: num(r.members),
        bots: num(r.bots),
        leads30d: num(r.leads_30d),
        aiSessionsMonth: num(r.ai_sessions_month),
        lastActivity: r.last_activity ? new Date(r.last_activity).toISOString() : null,
        canOpen: granted ? granted.has(r.id) : true,
      })),
    };
  }

  private async grantedSet(ids: string[], userId: string) {
    const out = new Set<string>();
    for (const id of ids) if (await this.supportAllowed(id, userId)) out.add(id);
    return out;
  }

  private async supportAllowed(tenantId: string, userId: string) {
    const { rows } = await this.db.execute<{ ok: boolean }>(
      sql`select admin_support_allowed(${tenantId}::uuid, ${userId}::uuid) as ok`,
    );
    return rows[0]?.ok === true;
  }

  async tenant(id: string, a: AuthContext, requestId: string) {
    if (a.user.platformRole === 'support' && !(await this.supportAllowed(id, a.user.id)))
      throw new AppError(
        'forbidden',
        'This workspace has not granted support access, or the grant has expired.',
      );
    const { rows } = await this.db.execute<{ d: unknown }>(sql`select admin_tenant_detail(${id}::uuid) as d`);
    if (!rows[0]?.d) throw new AppError('not_found', NOT_FOUND);
    // Opening a workspace is itself recorded, so the client can see in their audit log that staff looked.
    await this.record(id, a, 'tenant.viewed', 'tenant', id, requestId);
    return rows[0].d;
  }

  async setStatus(
    id: string,
    input: z.infer<typeof AdminTenantStatusRequest>,
    a: AuthContext,
    requestId: string,
  ) {
    const { rows } = await this.db.execute<{ prev: string | null }>(
      sql`select admin_set_tenant_status(${id}::uuid, ${input.status}::tenant_status, ${a.user.id}::uuid, ${input.reason}, ${requestId}) as prev`,
    );
    if (!rows[0]?.prev) throw new AppError('not_found', NOT_FOUND);
    await this.invalidateWidgets(id);
    return { previous: rows[0].prev, status: input.status };
  }

  /** A suspended workspace's widgets stop answering at once instead of when the config cache expires. */
  private async invalidateWidgets(tenantId: string) {
    const bots = await withTenant(this.db, tenantId, (tx) =>
      tx
        .select({ publicId: schema.bots.publicId })
        .from(schema.bots)
        .where(eq(schema.bots.tenantId, tenantId)),
    );
    if (bots.length) await this.redis.del(...bots.map((b) => widgetConfigCacheKey(b.publicId)));
  }

  async flags() {
    const { rows } = await this.db.execute<{
      id: string;
      key: string;
      tenant_id: string | null;
      tenant_name: string | null;
      enabled: boolean;
      note: string | null;
      updated_at: string;
    }>(sql`select * from admin_flags()`);
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      tenantId: r.tenant_id,
      tenantName: r.tenant_name,
      enabled: r.enabled,
      note: r.note,
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  async setFlag(input: z.infer<typeof AdminFlagRequest>, a: AuthContext, requestId: string) {
    if (input.tenantId) {
      const exists = await this.db.execute<{ d: unknown }>(
        sql`select admin_tenant_detail(${input.tenantId}::uuid) as d`,
      );
      if (!exists.rows[0]?.d) throw new AppError('not_found', NOT_FOUND);
    }
    await this.db.execute(
      sql`select admin_set_flag(${input.key}, ${input.tenantId}::uuid, ${input.enabled}, ${input.note}, ${a.user.id}::uuid, ${requestId})`,
    );
    return this.flags();
  }

  async audit(limit: number, before: string | null) {
    const { rows } = await this.db.execute<{
      id: string;
      tenant_id: string | null;
      tenant_name: string | null;
      actor_email: string | null;
      actor_type: string;
      action: string;
      target_type: string;
      target_id: string | null;
      metadata: Record<string, unknown>;
      created_at: string;
    }>(sql`select * from admin_audit(${limit}, ${before}::timestamptz)`);
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      tenantName: r.tenant_name,
      actorEmail: r.actor_email,
      actorType: r.actor_type,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      metadata: r.metadata,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  private record(
    tenantId: string | null,
    a: AuthContext,
    action: string,
    targetType: string,
    target: string,
    requestId: string,
  ) {
    const actorType = a.user.platformRole === 'support' ? 'support' : 'platform';
    return this.db.execute(
      sql`select admin_record(${tenantId}::uuid, ${a.user.id}::uuid, ${actorType}, ${action}, ${targetType}, ${target}, ${requestId})`,
    );
  }
}
