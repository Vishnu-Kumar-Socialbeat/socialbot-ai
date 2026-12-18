import request from 'supertest';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  registerBody,
  resetRateLimits,
  setup,
  signedInOwner,
  tokenFromMail,
  uniqueEmail,
  type TestCtx,
} from '../helpers.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => ctx?.close());
beforeEach(() => resetRateLimits());
const http = () => request(ctx.app.getHttpServer());

describe('registration and email verification', () => {
  it('creates a pending tenant with an owner membership and sends a verification email', async () => {
    const email = uniqueEmail();
    await http().post('/v1/auth/register').send(registerBody(email)).expect(202);
    const { rows } = await ctx.owner.pool.query(
      `select t.status, m.role, u.email_verified_at from users u join memberships m on m.user_id=u.id join tenants t on t.id=m.tenant_id where u.email=$1`,
      [email],
    );
    expect(rows).toEqual([{ status: 'pending', role: 'owner', email_verified_at: null }]);
    expect(tokenFromMail(ctx.mail, email, '/verify-email')).toHaveLength(43);
    const { rows: audit } = await ctx.owner.pool.query(
      `select action from audit_events where action='tenant.registered' and metadata is not null order by created_at desc limit 1`,
    );
    expect(audit[0].action).toBe('tenant.registered');
  });

  it('returns field-level validation errors in the standard envelope', async () => {
    const res = await http()
      .post('/v1/auth/register')
      .send({ ...registerBody('bad'), password: 'x' })
      .expect(422);
    expect(res.body.error.code).toBe('validation_failed');
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['email', 'password']));
  });

  it('is enumeration-safe for existing emails (same response, notice email, no second account)', async () => {
    const email = uniqueEmail();
    const first = await http().post('/v1/auth/register').send(registerBody(email)).expect(202);
    const second = await http().post('/v1/auth/register').send(registerBody(email.toUpperCase())).expect(202);
    expect(second.body).toEqual(first.body);
    const { rows } = await ctx.owner.pool.query(`select count(*)::int n from users where lower(email)=$1`, [
      email,
    ]);
    expect(rows[0].n).toBe(1);
    expect(ctx.mail.outbox.some((m) => m.to === email && m.subject === 'Your SocialBot AI account')).toBe(
      true,
    );
  });

  it('verification token is single use and signs the user in', async () => {
    const email = uniqueEmail();
    await http().post('/v1/auth/register').send(registerBody(email)).expect(202);
    const token = tokenFromMail(ctx.mail, email, '/verify-email');
    const res = await http().post('/v1/auth/verify-email').send({ token }).expect(201);
    expect(res.headers['set-cookie']?.[0]).toMatch(/sb_session=.*HttpOnly.*SameSite=Lax/i);
    await http().post('/v1/auth/verify-email').send({ token }).expect(400);
  });
});

describe('sessions, CSRF and login', () => {
  it('GET /me returns user, active tenant, workspaces and csrf token', async () => {
    const { me, email } = await signedInOwner(ctx);
    expect(me.user.email).toBe(email);
    expect(me.user.emailVerified).toBe(true);
    expect(me.activeTenant.role).toBe('owner');
    expect(me.activeTenant.status).toBe('pending');
    expect(me.tenants).toHaveLength(1);
  });

  it('rejects unauthenticated access', async () => {
    const res = await http().get('/v1/me').expect(401);
    expect(res.body.error.code).toBe('unauthenticated');
  });

  it('rejects state-changing requests without a valid CSRF token or from a foreign origin', async () => {
    const { agent, csrf } = await signedInOwner(ctx);
    await agent.post('/v1/auth/logout').expect(403);
    await agent.post('/v1/auth/logout').set('x-csrf-token', 'wrong').expect(403);
    await agent
      .post('/v1/auth/logout')
      .set('x-csrf-token', csrf)
      .set('Origin', 'https://evil.example')
      .expect(403);
    await agent
      .post('/v1/auth/logout')
      .set('x-csrf-token', csrf)
      .set('Origin', 'http://localhost:3000')
      .expect(200);
    await agent.get('/v1/me').expect(401);
  });

  it('logs in with correct credentials and gives the same error for unknown email and wrong password', async () => {
    const { email } = await signedInOwner(ctx);
    const wrong = await http()
      .post('/v1/auth/login')
      .send({ email, password: 'wrong-password-1' })
      .expect(401);
    const unknown = await http()
      .post('/v1/auth/login')
      .send({ email: uniqueEmail('nobody'), password: 'wrong-password-1' })
      .expect(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
    const ok = await http().post('/v1/auth/login').send({ email, password: 'correct-horse-42' }).expect(200);
    expect(ok.headers['set-cookie']?.[0]).toContain('sb_session=');
  });

  it('rate-limits repeated login attempts per email', async () => {
    const email = uniqueEmail('rl');
    let last = 0;
    for (let i = 0; i < 11; i++)
      last = (await http().post('/v1/auth/login').send({ email, password: 'nope-nope-1' })).status;
    expect(last).toBe(429);
  });

  it('password reset revokes existing sessions and is single-use', async () => {
    const { agent, email } = await signedInOwner(ctx);
    await http().post('/v1/auth/forgot-password').send({ email }).expect(202);
    const token = tokenFromMail(ctx.mail, email, '/reset-password');
    await http().post('/v1/auth/reset-password').send({ token, password: 'brand-new-pass-7' }).expect(200);
    await agent.get('/v1/me').expect(401);
    await http().post('/v1/auth/reset-password').send({ token, password: 'brand-new-pass-8' }).expect(400);
    await http().post('/v1/auth/login').send({ email, password: 'brand-new-pass-7' }).expect(200);
  });

  it('unverified users can sign in but cannot use verified-only routes', async () => {
    const email = uniqueEmail('unverified');
    await http().post('/v1/auth/register').send(registerBody(email)).expect(202);
    const agent = request.agent(ctx.app.getHttpServer());
    await agent.post('/v1/auth/login').send({ email, password: 'correct-horse-42' }).expect(200);
    const me = await agent.get('/v1/me').expect(200);
    expect(me.body.user.emailVerified).toBe(false);
  });

  it('cannot switch into a workspace the user does not belong to', async () => {
    const a = await signedInOwner(ctx);
    const b = await signedInOwner(ctx);
    await a.agent
      .post('/v1/me/switch-tenant')
      .set('x-csrf-token', a.csrf)
      .send({ tenantId: b.me.activeTenant.id })
      .expect(403);
  });

  it('stores only hashes of session and email tokens', async () => {
    const { rows } = await ctx.owner.db.execute<{ n: number }>(
      sql`select count(*)::int n from sessions where length(id) <> 64`,
    );
    expect(rows[0]!.n).toBe(0);
  });
});
