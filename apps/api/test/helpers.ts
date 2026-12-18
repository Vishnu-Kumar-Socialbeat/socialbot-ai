import './env.js';
import type { INestApplication } from '@nestjs/common';
import { createDb, seedPlans, type DbHandle } from '@socialbot/db';
import { Redis } from 'ioredis';
import request from 'supertest';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '../src/app.module.js';
import { APP_OPTIONS, configureApp } from '../src/bootstrap.js';
import { PAYMENTS } from '../src/infra/tokens.js';
import type { PaymentGateway } from '../src/billing/gateway.js';
import { MailService } from '../src/mail/mail.service.js';

export interface TestCtx {
  app: INestApplication;
  owner: DbHandle;
  mail: MailService;
  close(): Promise<void>;
}

/**
 * Clears rate-limit counters only. Test files run in parallel, so a full flush here would also wipe other
 * files' state mid-test (for example the single-use TOTP markers the admin tests rely on).
 */
export async function resetRateLimits() {
  const redis = new Redis(process.env.REDIS_URL!);
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', 'rl:*', 'COUNT', 500);
    if (keys.length) await redis.del(...keys);
    cursor = next;
  } while (cursor !== '0');
  await redis.quit();
}

export async function setup(
  opts: {
    payments?: PaymentGateway | null;
    overrides?: [symbol | (abstract new (...a: never[]) => unknown), unknown][];
  } = {},
): Promise<TestCtx> {
  await resetRateLimits();
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (opts.payments !== undefined) builder = builder.overrideProvider(PAYMENTS).useValue(opts.payments);
  for (const [token, value] of opts.overrides ?? [])
    builder = builder.overrideProvider(token).useValue(value);
  const mod = await builder.compile();
  const app = configureApp(mod.createNestApplication<NestExpressApplication>(APP_OPTIONS));
  await app.init();
  const owner = createDb(process.env.MIGRATION_DATABASE_URL!, { max: 2 });
  await seedPlans(owner.db);
  return {
    app,
    owner,
    mail: app.get(MailService),
    close: async () => {
      await app.close();
      await owner.close();
    },
  };
}

let seq = 0;
export const uniqueEmail = (p = 'user') => `${p}-${Date.now()}-${++seq}@example.test`;

export const registerBody = (email: string, extra: Record<string, unknown> = {}) => ({
  companyName: 'Test Foods Pvt Ltd',
  website: 'testfoods.example',
  industry: 'FMCG',
  name: 'Test Owner',
  email,
  password: 'correct-horse-42',
  acceptTerms: true,
  ...extra,
});

export function tokenFromMail(mail: MailService, to: string, path: string) {
  const m = [...mail.outbox].reverse().find((x) => x.to === to && x.text.includes(path));
  if (!m) throw new Error(`no mail to ${to} with ${path}`);
  const match = m.text.match(new RegExp(`${path}\\?token=([^\\s]+)`));
  return decodeURIComponent(match![1]!);
}

/** Registers, verifies and returns a signed-in agent plus its CSRF token. */
export async function signedInOwner(ctx: TestCtx, email = uniqueEmail('owner')) {
  const server = ctx.app.getHttpServer();
  await request(server).post('/v1/auth/register').send(registerBody(email)).expect(202);
  const token = tokenFromMail(ctx.mail, email, '/verify-email');
  const agent = request.agent(server);
  await agent.post('/v1/auth/verify-email').send({ token }).expect(201);
  const me = await agent.get('/v1/me').expect(200);
  return { agent, email, csrf: me.body.csrfToken as string, me: me.body };
}

/** Simulates a confirmed payment for tests that are not about billing: activate tenant + materialise plan. */
export async function activateTenant(ctx: TestCtx, tenantId: string, planId = 'starter') {
  await ctx.owner.pool.query(`update tenants set status='active' where id=$1`, [tenantId]);
  await ctx.owner.pool.query(
    `insert into tenant_entitlements (tenant_id, key, limit_value, enabled)
     select $1, key, limit_value, enabled from plan_entitlements where plan_id=$2
     on conflict (tenant_id, key) do update set limit_value=excluded.limit_value, enabled=excluded.enabled`,
    [tenantId, planId],
  );
}
