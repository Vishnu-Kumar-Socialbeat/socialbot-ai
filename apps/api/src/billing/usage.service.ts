import { Injectable } from '@nestjs/common';
import { schema, type Tx } from '@socialbot/db';
import { and, eq, sql } from 'drizzle-orm';
import { AppError } from '../common/app-error.js';
import { EntitlementsService } from '../tenants/entitlements.service.js';
import { QuotaAlertService } from './quota-alerts.service.js';

type Metric = (typeof schema.usageMetric.enumValues)[number];

/** Calendar-month periods in UTC (D-016). */
export function currentPeriod(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

export interface ConsumeResult {
  allowed: true;
  used: number;
  limit: number | null;
  duplicate: boolean;
  crossed80: boolean;
  crossed100: boolean;
}

/**
 * Atomic usage metering: the per-period counter row is locked FOR UPDATE, the limit is checked, and the
 * ledger insert is idempotent on (tenant, idempotency_key). Concurrent callers cannot exceed the limit.
 */
@Injectable()
export class UsageService {
  constructor(
    private readonly ents: EntitlementsService,
    private readonly alerts: QuotaAlertService,
  ) {}

  async consume(
    tx: Tx,
    tenantId: string,
    metric: Metric,
    quantity: number,
    idempotencyKey: string,
    ref?: { type: string; id: string },
  ): Promise<ConsumeResult> {
    if (!Number.isInteger(quantity) || quantity <= 0) throw new Error('quantity must be a positive integer');
    const { start, end } = currentPeriod();
    await tx
      .insert(schema.usageCounters)
      .values({ tenantId, metric, periodStart: start, periodEnd: end, used: 0 })
      .onConflictDoNothing();
    const [counter] = await tx
      .select()
      .from(schema.usageCounters)
      .where(
        and(
          eq(schema.usageCounters.tenantId, tenantId),
          eq(schema.usageCounters.metric, metric),
          eq(schema.usageCounters.periodStart, start),
        ),
      )
      .for('update');
    const limit = await this.ents.limit(tx, tenantId, metric);
    if (limit === undefined) throw new AppError('payment_required', 'Activate a plan to use this feature.');

    const dup = await tx
      .select({ id: schema.usageLedger.id })
      .from(schema.usageLedger)
      .where(
        and(eq(schema.usageLedger.tenantId, tenantId), eq(schema.usageLedger.idempotencyKey, idempotencyKey)),
      );
    if (dup.length)
      return {
        allowed: true,
        used: counter!.used,
        limit,
        duplicate: true,
        crossed80: false,
        crossed100: false,
      };

    if (limit !== null && counter!.used + quantity > limit) {
      throw new AppError(
        'quota_exceeded',
        `Your plan's monthly ${metric.replace('_', ' ')} allowance is used up. Upgrade to continue.`,
      );
    }
    await tx.insert(schema.usageLedger).values({
      tenantId,
      metric,
      quantity,
      periodStart: start,
      idempotencyKey,
      refType: ref?.type,
      refId: ref?.id,
    });
    const used = counter!.used + quantity;
    const crossed80 = limit !== null && !counter!.warned80At && used >= limit * 0.8;
    const crossed100 = limit !== null && !counter!.warned100At && used >= limit;
    await tx
      .update(schema.usageCounters)
      .set({
        used: sql`${schema.usageCounters.used} + ${quantity}`,
        ...(crossed80 ? { warned80At: new Date() } : {}),
        ...(crossed100 ? { warned100At: new Date() } : {}),
      })
      .where(eq(schema.usageCounters.id, counter!.id));
    if (crossed80) this.alerts.later(tenantId, metric, 80, start);
    if (crossed100) this.alerts.later(tenantId, metric, 100, start);
    return { allowed: true, used, limit, duplicate: false, crossed80, crossed100 };
  }

  /** True when at least `quantity` units remain this period (null limit = unlimited). Does not consume. */
  async hasRemaining(tx: Tx, tenantId: string, metric: Metric, quantity = 1): Promise<boolean> {
    const limit = await this.ents.limit(tx, tenantId, metric);
    if (limit === undefined) return false;
    if (limit === null) return true;
    const { start } = currentPeriod();
    const [c] = await tx
      .select({ used: schema.usageCounters.used })
      .from(schema.usageCounters)
      .where(
        and(
          eq(schema.usageCounters.tenantId, tenantId),
          eq(schema.usageCounters.metric, metric),
          eq(schema.usageCounters.periodStart, start),
        ),
      );
    return (c?.used ?? 0) + quantity <= limit;
  }

  async summary(tx: Tx, tenantId: string) {
    const { start, end } = currentPeriod();
    const counters = await tx
      .select()
      .from(schema.usageCounters)
      .where(and(eq(schema.usageCounters.tenantId, tenantId), eq(schema.usageCounters.periodStart, start)));
    const metrics: Metric[] = ['ai_sessions', 'leads', 'storage_bytes', 'ocr_pages'];
    const out = [];
    for (const m of metrics) {
      const used = counters.find((c) => c.metric === m)?.used ?? 0;
      const limit = (await this.ents.limit(tx, tenantId, m)) ?? null;
      out.push({
        metric: m,
        used,
        limit,
        percent: limit ? Math.min(100, Math.round((used / limit) * 100)) : null,
        periodStart: start.toISOString(),
        periodEnd: end.toISOString(),
      });
    }
    return out;
  }
}
