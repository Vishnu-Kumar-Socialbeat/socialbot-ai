import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  activateTenant,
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

async function inviteAndAccept(owner: Awaited<ReturnType<typeof signedInOwner>>, role: string) {
  const email = uniqueEmail(role);
  await owner.agent.post('/v1/invitations').set('x-csrf-token', owner.csrf).send({ email, role }).expect(201);
  const token = tokenFromMail(ctx.mail, email, '/accept-invite');
  const agent = request.agent(ctx.app.getHttpServer());
  await agent
    .post('/v1/invitations/accept')
    .send({ token, name: 'Team Member', password: 'member-pass-123' })
    .expect(200);
  const me = await agent.get('/v1/me').expect(200);
  return { agent, email, csrf: me.body.csrfToken as string, me: me.body };
}

describe('tenant profile', () => {
  it('owner can read and update the workspace; validation applies', async () => {
    const o = await signedInOwner(ctx);
    const t = await o.agent.get('/v1/tenant').expect(200);
    expect(t.body.status).toBe('pending');
    const u = await o.agent
      .patch('/v1/tenant')
      .set('x-csrf-token', o.csrf)
      .send({ name: 'Renamed Foods', gstin: '33AAAAA0000A1Z5' })
      .expect(200);
    expect(u.body.name).toBe('Renamed Foods');
    await o.agent.patch('/v1/tenant').set('x-csrf-token', o.csrf).send({ gstin: 'nope' }).expect(422);
  });
});

describe('team, invitations and roles', () => {
  it('blocks invitations until the workspace has an active plan', async () => {
    const o = await signedInOwner(ctx);
    const res = await o.agent
      .post('/v1/invitations')
      .set('x-csrf-token', o.csrf)
      .send({ email: uniqueEmail(), role: 'agent' })
      .expect(402);
    expect(res.body.error.code).toBe('payment_required');
  });

  it('invites, accepts, enforces seats and role permissions', async () => {
    const o = await signedInOwner(ctx);
    await activateTenant(ctx, o.me.activeTenant.id, 'starter'); // 2 seats
    const agentUser = await inviteAndAccept(o, 'agent');
    expect(agentUser.me.activeTenant).toMatchObject({ id: o.me.activeTenant.id, role: 'agent' });
    expect(agentUser.me.user.emailVerified).toBe(true);

    const full = await o.agent
      .post('/v1/invitations')
      .set('x-csrf-token', o.csrf)
      .send({ email: uniqueEmail(), role: 'sales' })
      .expect(402);
    expect(full.body.error.code).toBe('quota_exceeded');

    // Agent cannot manage members, update tenant or read billing-level data.
    await agentUser.agent
      .post('/v1/invitations')
      .set('x-csrf-token', agentUser.csrf)
      .send({ email: uniqueEmail(), role: 'agent' })
      .expect(403);
    await agentUser.agent
      .patch('/v1/tenant')
      .set('x-csrf-token', agentUser.csrf)
      .send({ name: 'Hacked' })
      .expect(403);
    await agentUser.agent.get('/v1/members').expect(403);
    await agentUser.agent.get('/v1/tenant').expect(200);
  });

  it('owner role cannot be changed; role change revokes the member sessions', async () => {
    const o = await signedInOwner(ctx);
    await activateTenant(ctx, o.me.activeTenant.id, 'growth');
    const m = await inviteAndAccept(o, 'agent');
    const list = await o.agent.get('/v1/members').expect(200);
    const ownerRow = list.body.members.find((x: { role: string }) => x.role === 'owner');
    const agentRow = list.body.members.find((x: { role: string }) => x.role === 'agent');
    expect(list.body.members).toHaveLength(2);
    await o.agent
      .patch(`/v1/members/${ownerRow.id}`)
      .set('x-csrf-token', o.csrf)
      .send({ role: 'admin' })
      .expect(403);
    await o.agent
      .patch(`/v1/members/${agentRow.id}`)
      .set('x-csrf-token', o.csrf)
      .send({ role: 'owner' })
      .expect(422);
    await o.agent
      .patch(`/v1/members/${agentRow.id}`)
      .set('x-csrf-token', o.csrf)
      .send({ role: 'supervisor' })
      .expect(200);
    await m.agent.get('/v1/me').expect(401);
  });

  it('cannot touch members of another tenant (cross-tenant ids return not found)', async () => {
    const a = await signedInOwner(ctx);
    const b = await signedInOwner(ctx);
    await activateTenant(ctx, b.me.activeTenant.id, 'growth');
    await inviteAndAccept(b, 'sales');
    const bList = await b.agent.get('/v1/members').expect(200);
    const bSales = bList.body.members.find((x: { role: string }) => x.role === 'sales');
    await a.agent
      .patch(`/v1/members/${bSales.id}`)
      .set('x-csrf-token', a.csrf)
      .send({ role: 'agent' })
      .expect(404);
    await a.agent.delete(`/v1/members/${bSales.id}`).set('x-csrf-token', a.csrf).expect(404);
    const aList = await a.agent.get('/v1/members').expect(200);
    expect(aList.body.members).toHaveLength(1);
  });

  it('a user in two workspaces only sees the active workspace members', async () => {
    const a = await signedInOwner(ctx);
    const b = await signedInOwner(ctx);
    await activateTenant(ctx, a.me.activeTenant.id, 'growth');
    // Invite B's owner into A as analyst; B accepts while signed in.
    await a.agent
      .post('/v1/invitations')
      .set('x-csrf-token', a.csrf)
      .send({ email: b.email, role: 'analyst' })
      .expect(201);
    const token = tokenFromMail(ctx.mail, b.email, '/accept-invite');
    await b.agent.post('/v1/invitations/accept').send({ token }).expect(200);
    const me = await b.agent.get('/v1/me').expect(200);
    expect(me.body.tenants).toHaveLength(2);
    expect(me.body.activeTenant).toMatchObject({ id: a.me.activeTenant.id, role: 'analyst' });
    await b.agent
      .post('/v1/me/switch-tenant')
      .set('x-csrf-token', me.body.csrfToken)
      .send({ tenantId: b.me.activeTenant.id })
      .expect(200);
    const list = await b.agent.get('/v1/members').expect(200);
    expect(list.body.members.every((m: { email: string }) => m.email === b.email)).toBe(true);
  });

  it('invitation tokens are single use and an existing account must sign in to accept', async () => {
    const o = await signedInOwner(ctx);
    await activateTenant(ctx, o.me.activeTenant.id, 'growth');
    const other = await signedInOwner(ctx);
    await o.agent
      .post('/v1/invitations')
      .set('x-csrf-token', o.csrf)
      .send({ email: other.email, role: 'sales' })
      .expect(201);
    const token = tokenFromMail(ctx.mail, other.email, '/accept-invite');
    await request(ctx.app.getHttpServer()).post('/v1/invitations/accept').send({ token }).expect(401);
    await other.agent.post('/v1/invitations/accept').send({ token }).expect(200);
    await other.agent.post('/v1/invitations/accept').send({ token }).expect(400);
  });
});
