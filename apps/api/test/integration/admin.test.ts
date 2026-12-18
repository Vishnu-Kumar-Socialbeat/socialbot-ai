import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { totpAt } from '../../src/auth/totp.js';
import { activateTenant, resetRateLimits, setup, signedInOwner, type TestCtx } from '../helpers.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits());

type Signed = Awaited<ReturnType<typeof signedInOwner>>;

async function staff(role: 'platform_admin' | 'finance' | 'support') {
  const s = await signedInOwner(ctx);
  await ctx.owner.pool.query(`update users set platform_role=$2 where id=$1`, [s.me.user.id, role]);
  return s;
}

/** Sets up the authenticator and returns the secret. Uses the next time step for later codes (single use). */
async function enrol(s: Signed) {
  const setupRes = await s.agent.post('/v1/me/mfa/setup').set('x-csrf-token', s.csrf).expect(200);
  const secret = setupRes.body.secret as string;
  expect(setupRes.body.otpauthUri).toMatch(/^otpauth:\/\/totp\/SocialBot%20AI/);
  const used = totpAt(secret, Date.now());
  await s.agent.post('/v1/me/mfa/enable').set('x-csrf-token', s.csrf).send({ code: used }).expect(200);
  return { secret, used };
}

describe('platform admin console', () => {
  it('requires a platform role and an authenticator check; codes cannot be replayed', async () => {
    const tenant = await signedInOwner(ctx);
    await tenant.agent.get('/v1/admin/summary').expect(403);

    const admin = await staff('platform_admin');
    const blocked = await admin.agent.get('/v1/admin/summary').expect(403);
    expect(blocked.body.error.code).toBe('mfa_required');
    expect(blocked.body.error.message).toMatch(/Set up an authenticator/);

    const wrong = await admin.agent.post('/v1/me/mfa/setup').set('x-csrf-token', admin.csrf).expect(200);
    const bad = await admin.agent
      .post('/v1/me/mfa/enable')
      .set('x-csrf-token', admin.csrf)
      .send({ code: '000000' === totpAt(wrong.body.secret, Date.now()) ? '111111' : '000000' })
      .expect(400);
    expect(bad.body.error.message).toMatch(/not right/);

    // A new setup replaces the unconfirmed secret.
    const { secret, used } = await enrol(admin);
    const me = await admin.agent.get('/v1/me').expect(200);
    expect(me.body.user).toMatchObject({ mfaEnabled: true, mfaVerified: true });
    const row = await ctx.owner.pool.query(`select mfa_secret_enc from users where id=$1`, [
      admin.me.user.id,
    ]);
    expect(row.rows[0].mfa_secret_enc).not.toContain(secret);

    const summary = await admin.agent.get('/v1/admin/summary').expect(200);
    expect(summary.body).toHaveProperty('tenants');
    expect(summary.body.aiCostEstimateInr).toBeNull();

    // New session: must verify again; the code used to enable cannot be replayed.
    const again = request.agent(ctx.app.getHttpServer());
    await again.post('/v1/auth/login').send({ email: admin.email, password: 'correct-horse-42' }).expect(200);
    const me2 = await again.get('/v1/me').expect(200);
    const csrf = me2.body.csrfToken as string;
    expect(me2.body.user).toMatchObject({ mfaEnabled: true, mfaVerified: false });
    expect((await again.get('/v1/admin/summary')).body.error.code).toBe('mfa_required');
    const replay = await again.post('/v1/auth/mfa/verify').set('x-csrf-token', csrf).send({ code: used });
    expect(replay.status).toBe(400);
    expect(replay.body.error.message).toMatch(/already used/);
    await again
      .post('/v1/auth/mfa/verify')
      .set('x-csrf-token', csrf)
      .send({ code: totpAt(secret, Date.now() + 30_000) })
      .expect(200);
    await again.get('/v1/admin/summary').expect(200);

    // Setup is refused once enabled.
    await admin.agent.post('/v1/me/mfa/setup').set('x-csrf-token', admin.csrf).expect(409);
  });

  it('lists, opens and suspends workspaces with metadata only; support needs a client grant', async () => {
    const client = await signedInOwner(ctx);
    const tenantId = client.me.activeTenant.id as string;
    await activateTenant(ctx, tenantId, 'growth');
    const admin = await staff('platform_admin');
    await enrol(admin);

    const list = await admin.agent
      .get('/v1/admin/tenants')
      .query({ q: client.me.activeTenant.name })
      .expect(200);
    const item = list.body.items.find((t: { id: string }) => t.id === tenantId);
    expect(item).toMatchObject({ status: 'active', canOpen: true });

    const detail = await admin.agent.get(`/v1/admin/tenants/${tenantId}`).expect(200);
    expect(detail.body.tenant).toMatchObject({ id: tenantId, status: 'active' });
    expect(JSON.stringify(detail.body)).not.toMatch(/"(phone|email|content|text)"/);

    // Finance cannot suspend.
    const finance = await staff('finance');
    await enrol(finance);
    await finance.agent
      .post(`/v1/admin/tenants/${tenantId}/status`)
      .set('x-csrf-token', finance.csrf)
      .send({ status: 'suspended', reason: 'Card fraud review' })
      .expect(403);

    await admin.agent
      .post(`/v1/admin/tenants/${tenantId}/status`)
      .set('x-csrf-token', admin.csrf)
      .send({ status: 'suspended', reason: 'x' })
      .expect(422);
    const susp = await admin.agent
      .post(`/v1/admin/tenants/${tenantId}/status`)
      .set('x-csrf-token', admin.csrf)
      .send({ status: 'suspended', reason: 'Abuse report under review' })
      .expect(200);
    expect(susp.body).toEqual({ previous: 'active', status: 'suspended' });
    const me = await client.agent.get('/v1/me').expect(200);
    expect(me.body.activeTenant.status).toBe('suspended');
    await admin.agent
      .post(`/v1/admin/tenants/${tenantId}/status`)
      .set('x-csrf-token', admin.csrf)
      .send({ status: 'active', reason: 'Review closed, no abuse' })
      .expect(200);

    // Support: listed, but cannot open without a grant.
    const support = await staff('support');
    await enrol(support);
    const sl = await support.agent
      .get('/v1/admin/tenants')
      .query({ q: client.me.activeTenant.name })
      .expect(200);
    expect(sl.body.items.find((t: { id: string }) => t.id === tenantId).canOpen).toBe(false);
    await support.agent.get(`/v1/admin/tenants/${tenantId}`).expect(403);
    await support.agent.get('/v1/admin/summary').expect(403);

    const granted = await client.agent
      .post('/v1/support-access')
      .set('x-csrf-token', client.csrf)
      .send({ hours: 2, reason: 'Widget not showing on our site' })
      .expect(201);
    expect(granted.body[0]).toMatchObject({ active: true, scope: 'metadata' });
    await support.agent.get(`/v1/admin/tenants/${tenantId}`).expect(200);

    await client.agent
      .delete(`/v1/support-access/${granted.body[0].id}`)
      .set('x-csrf-token', client.csrf)
      .expect(200);
    await support.agent.get(`/v1/admin/tenants/${tenantId}`).expect(403);

    // Audit: the client's log shows staff activity; the platform log shows platform actions.
    const audit = await admin.agent.get('/v1/admin/audit').expect(200);
    const mine = audit.body
      .filter((e: { tenantId: string }) => e.tenantId === tenantId)
      .map((e: { action: string }) => e.action);
    expect(mine).toEqual(expect.arrayContaining(['tenant.suspended', 'tenant.reactivated', 'tenant.viewed']));
    const own = await ctx.owner.pool.query(
      `select action, actor_type from audit_events where tenant_id=$1 order by created_at`,
      [tenantId],
    );
    const actions = own.rows.map((r) => `${r.actor_type}:${r.action}`);
    expect(actions).toEqual(
      expect.arrayContaining([
        'user:support_access.granted',
        'support:tenant.viewed',
        'user:support_access.revoked',
      ]),
    );
  });

  it('sets feature flags globally and per workspace', async () => {
    const admin = await staff('platform_admin');
    await enrol(admin);
    const key = `test.flag_${Date.now()}`;
    const flags = await admin.agent
      .put('/v1/admin/flags')
      .set('x-csrf-token', admin.csrf)
      .send({ key, enabled: true, note: 'Pilot' })
      .expect(200);
    expect(flags.body.find((f: { key: string }) => f.key === key)).toMatchObject({
      enabled: true,
      tenantId: null,
    });
    await admin.agent
      .put('/v1/admin/flags')
      .set('x-csrf-token', admin.csrf)
      .send({ key, enabled: false, tenantId: '00000000-0000-4000-8000-000000000000' })
      .expect(404);
    await admin.agent
      .put('/v1/admin/flags')
      .set('x-csrf-token', admin.csrf)
      .send({ key: 'Bad Key', enabled: true })
      .expect(422);
  });
});
