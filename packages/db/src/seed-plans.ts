import type { Db } from './index.js';
import * as schema from './schema/index.js';
import { PLAN_SEED } from './seed-data.js';

/** Upserts the plan catalogue (prices flagged proposed). Safe to run repeatedly; requires owner role. */
export async function seedPlans(db: Db) {
  for (const p of PLAN_SEED) {
    const { entitlements, ...plan } = p;
    await db
      .insert(schema.plans)
      .values({ ...plan, features: [...plan.features], isProposed: true })
      .onConflictDoUpdate({
        target: schema.plans.id,
        set: {
          name: plan.name,
          description: plan.description,
          features: [...plan.features],
          sortOrder: plan.sortOrder,
        },
      });
    for (const [key, limit] of Object.entries(entitlements)) {
      const isFeature = key.startsWith('feature.');
      await db
        .insert(schema.planEntitlements)
        .values({
          planId: p.id,
          key,
          limitValue: isFeature ? null : limit,
          enabled: isFeature ? limit === 1 : true,
        })
        .onConflictDoNothing();
    }
  }
}
