import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { schema, withTenant, type DbHandle } from '@socialbot/db';
import { and, eq, inArray } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { AuditService } from '../audit/audit.service.js';
import type { Logger } from '../common/logger.js';
import { DB, ENV, LOGGER, REDIS } from '../infra/tokens.js';
import { MailService } from '../mail/mail.service.js';

type Metric = (typeof schema.usageMetric.enumValues)[number];
const LABEL: Record<string, string> = {
  ai_sessions: 'AI conversations',
  leads: 'leads',
  storage_bytes: 'knowledge storage',
  ocr_pages: 'scanned pages',
};

/**
 * Emails workspace owners and admins when a monthly allowance reaches 80% and 100% (PRD §9 alerts).
 * Runs after the metering transaction: it re-reads the committed warning stamp, so a rolled-back meter
 * never sends, and a Redis marker keeps it to one email per threshold per period.
 */
@Injectable()
export class QuotaAlertService implements OnModuleDestroy {
  private readonly inflight = new Set<Promise<unknown>>();

  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: ApiEnv,
    @Inject(LOGGER) private readonly log: Logger,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  later(tenantId: string, metric: Metric, level: 80 | 100, periodStart: Date) {
    const p = new Promise((r) => setTimeout(r, 250))
      .then(() => this.send(tenantId, metric, level, periodStart))
      .catch((err) => this.log.error({ err, tenantId }, 'quota alert failed'));
    this.inflight.add(p);
    void p.finally(() => this.inflight.delete(p));
  }

  async drain() {
    while (this.inflight.size) await Promise.allSettled([...this.inflight]);
  }

  onModuleDestroy() {
    return this.drain();
  }

  private async send(tenantId: string, metric: Metric, level: 80 | 100, periodStart: Date) {
    const info = await withTenant(this.dbh.db, tenantId, async (tx) => {
      const [c] = await tx
        .select()
        .from(schema.usageCounters)
        .where(
          and(
            eq(schema.usageCounters.tenantId, tenantId),
            eq(schema.usageCounters.metric, metric),
            eq(schema.usageCounters.periodStart, periodStart),
          ),
        );
      if (!c || !(level === 80 ? c.warned80At : c.warned100At)) return null;
      const [t] = await tx
        .select({ name: schema.tenants.name })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId));
      const to = await tx
        .select({ email: schema.users.email })
        .from(schema.memberships)
        .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
        .where(
          and(
            eq(schema.memberships.tenantId, tenantId),
            eq(schema.memberships.status, 'active'),
            inArray(schema.memberships.role, ['owner', 'admin']),
          ),
        );
      const limit = await tx
        .select({ v: schema.tenantEntitlements.limitValue })
        .from(schema.tenantEntitlements)
        .where(
          and(eq(schema.tenantEntitlements.tenantId, tenantId), eq(schema.tenantEntitlements.key, metric)),
        );
      return { used: c.used, limit: limit[0]?.v ?? null, name: t?.name ?? 'Your workspace', to };
    });
    if (!info) return;
    const marker = `quota-alert:${tenantId}:${metric}:${periodStart.toISOString().slice(0, 7)}:${level}`;
    if (!(await this.redis.set(marker, '1', 'EX', 40 * 86_400, 'NX'))) return;
    const what = LABEL[metric] ?? metric;
    const fmt = (n: number) => new Intl.NumberFormat('en-IN').format(n);
    const m = this.mail.render({
      heading:
        level === 100 ? `You have used all your ${what} this month` : `You have used 80% of your ${what}`,
      intro:
        level === 100
          ? `${info.name} has used ${fmt(info.used)} of ${fmt(Number(info.limit ?? info.used))} ${what} this month. New AI answers pause until the allowance resets or you upgrade; your team can still reply from the inbox.`
          : `${info.name} has used ${fmt(info.used)} of ${fmt(Number(info.limit ?? 0))} ${what} this month. Upgrade before you run out to keep AI answers going.`,
      cta: { label: 'Open billing and usage', url: `${this.env.WEB_ORIGIN}/app/billing` },
    });
    for (const r of info.to)
      await this.mail.send({
        to: r.email,
        subject: level === 100 ? `Allowance used up: ${what}` : `80% of ${what} used`,
        ...m,
      });
    await withTenant(this.dbh.db, tenantId, (tx) =>
      this.audit.record(tx, {
        tenantId,
        actorUserId: null,
        actorType: 'system',
        action: 'quota.alert_sent',
        targetType: 'usage_metric',
        targetId: metric,
        metadata: { level, used: info.used, recipients: info.to.length },
        requestId: 'quota-alert',
      }),
    );
  }
}
