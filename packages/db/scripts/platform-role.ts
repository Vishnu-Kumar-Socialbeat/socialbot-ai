import { eq, sql } from 'drizzle-orm';
import { createDb, schema } from '../src/index.js';

/**
 * Grant or remove a platform role for an existing, verified account. There is deliberately no web route that
 * does this: platform roles are given by an operator with database owner access, and every change is audited.
 *
 *   MIGRATION_DATABASE_URL=... pnpm --filter @socialbot/db platform-role <email> <platform_admin|finance|support|none>
 */
const ROLES = ['none', 'platform_admin', 'finance', 'support'] as const;
type Role = (typeof ROLES)[number];

const [email, role] = process.argv.slice(2);
const url = process.env.MIGRATION_DATABASE_URL;
if (!url || !email || !ROLES.includes(role as Role)) {
  console.error(
    'Usage: MIGRATION_DATABASE_URL=... platform-role <email> <platform_admin|finance|support|none>',
  );
  process.exit(1);
}

const { db, close } = createDb(url, { max: 1 });
try {
  const [u] = await db
    .select({ id: schema.users.id, verified: schema.users.emailVerifiedAt, prev: schema.users.platformRole })
    .from(schema.users)
    .where(sql`lower(${schema.users.email}) = ${email.toLowerCase()}`);
  if (!u) throw new Error('No account with that email. The person must sign up first.');
  if (!u.verified && role !== 'none') throw new Error('That account has not verified its email address yet.');
  await db.transaction(async (tx) => {
    await tx
      .update(schema.users)
      .set({ platformRole: role as Role, updatedAt: new Date() })
      .where(eq(schema.users.id, u.id));
    // Signed-in sessions must pass a fresh authenticator check under the new role.
    await tx.update(schema.sessions).set({ mfaVerifiedAt: null }).where(eq(schema.sessions.userId, u.id));
    await tx.insert(schema.auditEvents).values({
      tenantId: null,
      actorUserId: null,
      actorType: 'system',
      action: 'platform_role.changed',
      targetType: 'user',
      targetId: u.id,
      metadata: { from: u.prev, to: role },
      requestId: 'cli',
    });
  });
  console.warn(
    `Platform role for ${email}: ${u.prev} -> ${role}. They must set up an authenticator app before the admin console opens.`,
  );
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await close();
}
