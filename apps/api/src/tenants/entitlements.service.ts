import { Injectable } from '@nestjs/common';
import { schema, type Tx } from '@socialbot/db';
import { and, eq } from 'drizzle-orm';

export const ACTIVE_STATUSES = new Set(['active', 'past_due', 'grace']);

@Injectable()
export class EntitlementsService {
  /** Limit for a metric; `undefined` = not provisioned (no plan), `null` = contractual/fair use. */
  async limit(tx: Tx, tenantId: string, key: string): Promise<number | null | undefined> {
    const [row] = await tx
      .select({ v: schema.tenantEntitlements.limitValue, enabled: schema.tenantEntitlements.enabled })
      .from(schema.tenantEntitlements)
      .where(and(eq(schema.tenantEntitlements.tenantId, tenantId), eq(schema.tenantEntitlements.key, key)));
    if (!row) return undefined;
    return row.enabled ? row.v : 0;
  }

  async featureEnabled(tx: Tx, tenantId: string, key: string): Promise<boolean> {
    const [row] = await tx
      .select({ enabled: schema.tenantEntitlements.enabled })
      .from(schema.tenantEntitlements)
      .where(and(eq(schema.tenantEntitlements.tenantId, tenantId), eq(schema.tenantEntitlements.key, key)));
    return !!row?.enabled;
  }

  /** Copy plan entitlements to the tenant (keeps manual overrides). */
  async materialise(tx: Tx, tenantId: string, planId: string) {
    const rows = await tx
      .select()
      .from(schema.planEntitlements)
      .where(eq(schema.planEntitlements.planId, planId));
    for (const r of rows) {
      await tx
        .insert(schema.tenantEntitlements)
        .values({ tenantId, key: r.key, limitValue: r.limitValue, enabled: r.enabled, source: 'plan' })
        .onConflictDoUpdate({
          target: [schema.tenantEntitlements.tenantId, schema.tenantEntitlements.key],
          set: { limitValue: r.limitValue, enabled: r.enabled },
          setWhere: eq(schema.tenantEntitlements.source, 'plan'),
        });
    }
  }
}
