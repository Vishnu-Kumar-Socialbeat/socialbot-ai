import { hash } from '@node-rs/argon2';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { createDb, schema } from '../src/index.js';
import { DEMO_TENANTS, PLAN_SEED } from '../src/seed-data.js';

/** Seeds run as the owner role (RLS not forced for the owner). Idempotent. */
const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error('MIGRATION_DATABASE_URL is required');
  process.exit(1);
}
if (process.env.APP_ENV === 'production') {
  console.error('Refusing to seed demo tenants in production. Plans can be managed from the admin console.');
  process.exit(1);
}
const { db, close } = createDb(url, { max: 1 });

const demoPassword = process.env.SEED_DEMO_PASSWORD ?? randomBytes(12).toString('base64url');

try {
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

  const passwordHash = await hash(demoPassword);
  for (const t of DEMO_TENANTS) {
    await db
      .insert(schema.tenants)
      .values({
        id: t.id,
        name: t.name,
        slug: t.slug,
        industry: t.industry,
        website: t.website,
        status: 'active',
      })
      .onConflictDoNothing();
    let [owner] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(sql`lower(${schema.users.email}) = ${t.ownerEmail.toLowerCase()}`);
    if (owner) {
      await db
        .update(schema.users)
        .set({ passwordHash })
        .where(sql`${schema.users.id} = ${owner.id}`);
    } else {
      [owner] = await db
        .insert(schema.users)
        .values({ email: t.ownerEmail, name: t.ownerName, passwordHash, emailVerifiedAt: new Date() })
        .returning({ id: schema.users.id });
    }
    await db
      .insert(schema.memberships)
      .values({ tenantId: t.id, userId: owner!.id, role: 'owner' })
      .onConflictDoNothing();
    // Materialise growth entitlements for demo tenants.
    const ents = PLAN_SEED.find((p) => p.id === 'growth')!.entitlements;
    for (const [key, limit] of Object.entries(ents)) {
      const isFeature = key.startsWith('feature.');
      await db
        .insert(schema.tenantEntitlements)
        .values({
          tenantId: t.id,
          key,
          limitValue: isFeature ? null : limit,
          enabled: isFeature ? limit === 1 : true,
        })
        .onConflictDoNothing();
    }
    const [bot] = await db
      .insert(schema.bots)
      .values({ tenantId: t.id, publicId: t.botPublicId, name: t.botName })
      .onConflictDoUpdate({ target: schema.bots.publicId, set: { name: t.botName } })
      .returning({ id: schema.bots.id });
    for (const p of t.products) {
      await db
        .insert(schema.products)
        .values({ tenantId: t.id, ...p })
        .onConflictDoNothing();
    }
    const existingDealers = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.dealers)
      .where(sql`${schema.dealers.tenantId} = ${t.id}`);
    if ((existingDealers[0]?.n ?? 0) === 0) {
      for (const d of t.dealers) {
        await db.insert(schema.dealers).values({
          tenantId: t.id,
          name: d.name,
          address: d.address,
          city: d.city,
          pinCode: d.pinCode,
          productSkus: [...d.skus],
          approved: true,
          sourceUpdatedAt: new Date(),
        });
      }
    }
    void bot;
  }
  console.warn(`Seed complete. Demo owner logins: ${DEMO_TENANTS.map((t) => t.ownerEmail).join(', ')}`);
  if (!process.env.SEED_DEMO_PASSWORD) console.warn(`Generated demo password (local only): ${demoPassword}`);
} finally {
  await close();
}
