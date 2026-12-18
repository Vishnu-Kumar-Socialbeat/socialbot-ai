import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, schema, withScope, withTenant, type DbHandle } from '../../src/index.js';

/**
 * Cross-tenant isolation at the database layer (threat T1).
 * Requires migrated test DB. Uses the OWNER connection to arrange data and the APP role to assert.
 */
const ownerUrl =
  process.env.TEST_MIGRATION_DATABASE_URL ??
  'postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot_test';
const appUrl =
  process.env.TEST_DATABASE_URL ?? 'postgres://socialbot_app:socialbot_app_dev@localhost:5432/socialbot_test';

/** Drizzle wraps driver errors; assert on the underlying Postgres message. */
async function pgError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as { message: string; cause?: { message?: string } };
    return err.cause?.message ?? err.message;
  }
  return 'no error';
}

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
let owner: DbHandle;
let app: DbHandle;
let userA: string;

beforeAll(async () => {
  owner = createDb(ownerUrl, { max: 2 });
  app = createDb(appUrl, { max: 4 });
  await owner.db.execute(sql`delete from tenants where id in (${A}, ${B})`);
  await owner.db.execute(sql`delete from users where email in ('rls-a@example.test')`);
  await owner.db.insert(schema.tenants).values([
    { id: A, name: 'Tenant A', slug: 'rls-a' },
    { id: B, name: 'Tenant B', slug: 'rls-b' },
  ]);
  const [u] = await owner.db
    .insert(schema.users)
    .values({ email: 'rls-a@example.test', name: 'A user' })
    .returning({ id: schema.users.id });
  userA = u!.id;
  await owner.db.insert(schema.memberships).values({ tenantId: A, userId: userA, role: 'owner' });
  await owner.db.insert(schema.bots).values([
    { tenantId: A, publicId: 'bot_rls_a', name: 'A bot' },
    { tenantId: B, publicId: 'bot_rls_b', name: 'B bot' },
  ]);
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where id in (${A}, ${B})`);
  await owner.db.execute(sql`delete from users where email in ('rls-a@example.test')`);
  await owner.close();
  await app.close();
});

describe('row level security', () => {
  it('app role sees no tenant rows without a tenant context', async () => {
    const rows = await app.db.select().from(schema.bots);
    expect(rows).toHaveLength(0);
  });

  it('app role only sees rows of the scoped tenant', async () => {
    const rows = await withTenant(app.db, A, (tx) => tx.select().from(schema.bots));
    expect(rows.map((r) => r.publicId)).toEqual(['bot_rls_a']);
  });

  it('cannot read another tenant row even by explicit id filter', async () => {
    const rows = await withTenant(app.db, A, (tx) =>
      tx.select().from(schema.bots).where(eq(schema.bots.publicId, 'bot_rls_b')),
    );
    expect(rows).toHaveLength(0);
  });

  it('rejects writes that target another tenant', async () => {
    expect(
      await pgError(
        withTenant(app.db, A, (tx) =>
          tx.insert(schema.bots).values({ tenantId: B, publicId: 'bot_evil', name: 'x' }),
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it('cannot update or delete another tenant row', async () => {
    const updated = await withTenant(app.db, A, (tx) =>
      tx.update(schema.bots).set({ name: 'pwned' }).where(eq(schema.bots.publicId, 'bot_rls_b')).returning(),
    );
    expect(updated).toHaveLength(0);
    const deleted = await withTenant(app.db, A, (tx) =>
      tx.delete(schema.bots).where(eq(schema.bots.publicId, 'bot_rls_b')).returning(),
    );
    expect(deleted).toHaveLength(0);
  });

  it('context does not leak across pooled connections after the transaction', async () => {
    await withTenant(app.db, A, (tx) => tx.select().from(schema.bots));
    const results = await Promise.all(Array.from({ length: 8 }, () => app.db.select().from(schema.bots)));
    for (const r of results) expect(r).toHaveLength(0);
  });

  it('user context lists only own memberships and member tenants', async () => {
    const rows = await withScope(app.db, { userId: userA }, async (tx) => ({
      memberships: await tx.select().from(schema.memberships),
      tenants: await tx.select({ id: schema.tenants.id }).from(schema.tenants),
    }));
    expect(rows.memberships.map((m) => m.tenantId)).toEqual([A]);
    expect(rows.tenants.map((t) => t.id)).toEqual([A]);
  });

  it('public resolver returns only minimal routing fields', async () => {
    const res = await app.db.execute<{ tenant_id: string; bot_id: string }>(
      sql`select * from resolve_widget_bot('bot_rls_b')`,
    );
    expect(res.rows[0]?.tenant_id).toBe(B);
    expect(Object.keys(res.rows[0]!)).toEqual([
      'tenant_id',
      'bot_id',
      'bot_status',
      'tenant_status',
      'published_version_id',
    ]);
  });

  it('app role cannot modify the plan catalogue or rewrite the usage ledger', async () => {
    expect(await pgError(app.db.execute(sql`update plans set price_monthly_paise = 1`))).toMatch(
      /permission denied/,
    );
    expect(await pgError(withTenant(app.db, A, (tx) => tx.execute(sql`delete from usage_ledger`)))).toMatch(
      /permission denied/,
    );
  });

  it('rejects non-uuid scope values (no SQL smuggling through context)', async () => {
    await expect(withTenant(app.db, "x' or 1=1 --", async () => 1)).rejects.toThrow(/invalid uuid/);
  });
});
