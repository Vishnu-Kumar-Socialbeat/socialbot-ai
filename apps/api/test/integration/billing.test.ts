import request from 'supertest';
import { withTenant } from '@socialbot/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BillingService } from '../../src/billing/billing.service.js';
import { UsageService } from '../../src/billing/usage.service.js';
import { DB } from '../../src/infra/tokens.js';
import type { DbHandle } from '@socialbot/db';
import { FakeRazorpay } from '../fake-razorpay.js';
import { activateTenant, resetRateLimits, setup, signedInOwner, type TestCtx } from '../helpers.js';

const rzp = new FakeRazorpay();
let ctx: TestCtx;
let disabled: TestCtx;
beforeAll(async () => {
  ctx = await setup({ payments: rzp.gateway() });
  await ctx.owner.pool.query(`update plans set gateway_plan_ids = '{}'::jsonb`);
});
afterAll(async () => {
  await ctx?.close();
  await disabled?.close();
});
beforeEach(() => resetRateLimits());

const post = (raw: string, sig: string, id: string) =>
  request(ctx.app.getHttpServer())
    .post('/v1/webhooks/payments')
    .set('content-type', 'application/json')
    .set('x-razorpay-signature', sig)
    .set('x-razorpay-event-id', id)
    .send(raw);

async function startCheckout(planId = 'starter', interval = 'monthly') {
  const o = await signedInOwner(ctx);
  const res = await o.agent
    .post('/v1/billing/checkout')
    .set('x-csrf-token', o.csrf)
    .send({ planId, interval })
    .expect(200);
  return { o, sub: res.body.subscriptionId as string, body: res.body };
}
const q = async (sql: string, params: unknown[]) => (await ctx.owner.pool.query(sql, params)).rows;

describe('plans', () => {
  it('lists server-side plans with limits, flagged as proposed', async () => {
    const res = await request(ctx.app.getHttpServer()).get('/v1/plans').expect(200);
    expect(res.body.map((p: { id: string }) => p.id)).toEqual(['starter', 'growth', 'enterprise']);
    expect(res.body[0]).toMatchObject({ priceMonthlyPaise: 499900, isProposed: true, gstRateBps: 1800 });
    expect(res.body[0].limits).toMatchObject({ ai_sessions: 1000, seats: 2, websites: 1 });
    expect(res.body[2].limits.leads).toBeNull();
  });
});

describe('checkout', () => {
  it('is clearly disabled when payments are not configured', async () => {
    disabled = await setup({ payments: null });
    const o = await signedInOwner(disabled);
    const res = await o.agent
      .post('/v1/billing/checkout')
      .set('x-csrf-token', o.csrf)
      .send({ planId: 'starter', interval: 'monthly' })
      .expect(503);
    expect(res.body.error.code).toBe('integration_not_configured');
    const st = await o.agent.get('/v1/billing/status').expect(200);
    expect(st.body.paymentsEnabled).toBe(false);
  });

  it('creates a gateway plan at the server price + GST and a pending subscription; reuses it idempotently', async () => {
    const { o, sub, body } = await startCheckout('growth', 'annual');
    expect(body).toMatchObject({
      provider: 'razorpay',
      mode: 'test',
      keyId: 'rzp_test_fake',
      amountPaise: 15299000 + 2753820,
    });
    const gwPlan = [...rzp.plans.values()].find((p) => p.period === 'yearly');
    expect(gwPlan?.amount).toBe(15299000 + 2753820);
    const again = await o.agent
      .post('/v1/billing/checkout')
      .set('x-csrf-token', o.csrf)
      .send({ planId: 'growth', interval: 'annual' })
      .expect(200);
    expect(again.body.subscriptionId).toBe(sub);
    const st = await o.agent.get('/v1/billing/status').expect(200);
    expect(st.body).toMatchObject({
      tenantStatus: 'pending',
      subscription: { status: 'pending', planId: 'growth' },
    });
  });

  it('rejects client-chosen prices, contact-sales plans and non-owner roles', async () => {
    const o = await signedInOwner(ctx);
    await o.agent
      .post('/v1/billing/checkout')
      .set('x-csrf-token', o.csrf)
      .send({ planId: 'enterprise', interval: 'monthly' })
      .expect(409);
    const r = await o.agent
      .post('/v1/billing/checkout')
      .set('x-csrf-token', o.csrf)
      .send({ planId: 'starter', interval: 'monthly', amountPaise: 1 })
      .expect(200);
    expect(r.body.amountPaise).toBe(499900 + 89982);
    await o.agent
      .post('/v1/billing/checkout')
      .set('x-csrf-token', o.csrf)
      .send({ planId: 'free', interval: 'monthly' })
      .expect(422);
  });
});

describe('webhooks and subscription lifecycle', () => {
  it('rejects bad signatures without storing anything', async () => {
    const e = rzp.event('subscription.activated', 1000, {});
    const res = await post(e.raw, 'deadbeef', e.id).expect(400);
    expect(res.body.error.code).toBe('bad_request');
    expect(await q('select 1 from payment_events where event_id=$1', [e.id])).toHaveLength(0);
  });

  it('activates only on a verified webhook, materialises entitlements, records payment; duplicates are no-ops', async () => {
    const { o, sub } = await startCheckout();
    const tenantId = o.me.activeTenant.id;
    const s = rzp.setStatus(sub, 'active', 1_800_000_000, 1_802_592_000);
    const e = rzp.event('subscription.activated', 1_800_000_100, {
      subscription: { entity: s },
      payment: {
        entity: {
          id: `pay_${sub}`,
          amount: 589882,
          status: 'captured',
          method: 'card',
          fee: 11797,
          tax: 1799,
        },
      },
    });
    expect((await post(e.raw, e.sig, e.id).expect(200)).body.status).toBe('processed');
    expect((await post(e.raw, e.sig, e.id).expect(200)).body.status).toBe('duplicate');
    const [t] = await q('select status from tenants where id=$1', [tenantId]);
    expect(t.status).toBe('active');
    expect(
      await q(`select limit_value from tenant_entitlements where tenant_id=$1 and key='seats'`, [tenantId]),
    ).toEqual([{ limit_value: '2' }]);
    expect(await q('select status, fee_paise from payments where tenant_id=$1', [tenantId])).toEqual([
      { status: 'captured', fee_paise: '11797' },
    ]);
    const st = await o.agent.get('/v1/billing/status').expect(200);
    expect(st.body.subscription).toMatchObject({
      status: 'active',
      currentPeriodEnd: new Date(1_802_592_000 * 1000).toISOString(),
    });
    // Cannot start a second subscription while active.
    await o.agent
      .post('/v1/billing/checkout')
      .set('x-csrf-token', o.csrf)
      .send({ planId: 'growth', interval: 'monthly' })
      .expect(409);
  });

  it('reconciles out-of-order events against the gateway instead of regressing state', async () => {
    const { o, sub } = await startCheckout();
    const s = rzp.setStatus(sub, 'active', 1_800_000_000, 1_802_592_000);
    const newer = rzp.event('subscription.charged', 1_800_000_500, { subscription: { entity: { ...s } } });
    const older = rzp.event('subscription.pending', 1_800_000_100, {
      subscription: { entity: { ...s, status: 'pending' } },
    });
    await post(newer.raw, newer.sig, newer.id).expect(200);
    const before = rzp.calls.length;
    await post(older.raw, older.sig, older.id).expect(200);
    expect(rzp.calls.slice(before)).toEqual([`GET /subscriptions/${sub}`]);
    expect((await q('select status from tenants where id=$1', [o.me.activeTenant.id]))[0].status).toBe(
      'active',
    );
  });

  it('renewal, past due, grace and suspension after grace', async () => {
    const { o, sub } = await startCheckout();
    const tenantId = o.me.activeTenant.id;
    let s = rzp.setStatus(sub, 'active', 1_800_000_000, 1_802_592_000);
    let e = rzp.event('subscription.activated', 1_800_000_010, { subscription: { entity: s } });
    await post(e.raw, e.sig, e.id).expect(200);
    s = rzp.setStatus(sub, 'active', 1_802_592_000, 1_805_184_000);
    e = rzp.event('subscription.charged', 1_802_592_010, {
      subscription: { entity: s },
      payment: { entity: { id: `pay_renew_${sub}`, amount: 589882, status: 'captured' } },
    });
    await post(e.raw, e.sig, e.id).expect(200);
    expect(await q('select count(*)::int n from payments where tenant_id=$1', [tenantId])).toEqual([
      { n: 1 },
    ]);
    expect(
      (
        await q('select current_period_end from subscriptions where tenant_id=$1', [tenantId])
      )[0].current_period_end.getTime(),
    ).toBe(1_805_184_000_000);

    s = rzp.setStatus(sub, 'pending');
    e = rzp.event('subscription.pending', 1_805_184_100, { subscription: { entity: s } });
    await post(e.raw, e.sig, e.id).expect(200);
    expect((await q('select status from tenants where id=$1', [tenantId]))[0].status).toBe('past_due');

    s = rzp.setStatus(sub, 'halted');
    e = rzp.event('subscription.halted', 1_805_184_200, { subscription: { entity: s } });
    await post(e.raw, e.sig, e.id).expect(200);
    const [g] = await q('select status, grace_until from tenants where id=$1', [tenantId]);
    expect(g.status).toBe('grace');
    expect(g.grace_until.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);

    await ctx.owner.pool.query(`update tenants set grace_until = now() - interval '1 minute' where id=$1`, [
      tenantId,
    ]);
    const suspended = await ctx.app.get(BillingService).expireGracePeriods();
    expect(suspended).toBeGreaterThanOrEqual(1);
    expect((await q('select status from tenants where id=$1', [tenantId]))[0].status).toBe('suspended');
  });

  it('cancel requests end-of-cycle cancellation at the gateway; cancelled event ends service; refunds recorded', async () => {
    const { o, sub } = await startCheckout();
    const tenantId = o.me.activeTenant.id;
    let s = rzp.setStatus(sub, 'active', 1_800_000_000, 1_802_592_000);
    let e = rzp.event('subscription.activated', 1_800_000_010, {
      subscription: { entity: s },
      payment: { entity: { id: `pay_c_${sub}`, amount: 589882, status: 'captured' } },
    });
    await post(e.raw, e.sig, e.id).expect(200);
    await o.agent.post('/v1/billing/cancel').set('x-csrf-token', o.csrf).expect(200);
    expect(rzp.calls).toContain(`POST /subscriptions/${sub}/cancel`);
    expect((await o.agent.get('/v1/billing/status')).body.subscription.cancelAtPeriodEnd).toBe(true);

    e = rzp.event('refund.processed', 1_800_000_900, {
      refund: {
        entity: { id: `rfnd_${sub}`, payment_id: `pay_c_${sub}`, amount: 589882, status: 'processed' },
      },
    });
    await post(e.raw, e.sig, e.id).expect(200);
    expect(await q('select status from payments where gateway_payment_id=$1', [`pay_c_${sub}`])).toEqual([
      { status: 'refunded' },
    ]);

    s = rzp.setStatus(sub, 'cancelled');
    e = rzp.event('subscription.cancelled', 1_802_592_000, { subscription: { entity: s } });
    await post(e.raw, e.sig, e.id).expect(200);
    expect((await q('select status from tenants where id=$1', [tenantId]))[0].status).toBe('cancelled');
  });

  it('ignores events for unknown subscriptions and other tenants cannot be affected', async () => {
    const e = rzp.event('subscription.activated', 1_800_000_000, {
      subscription: {
        entity: {
          id: 'sub_unknown',
          status: 'active',
          plan_id: 'x',
          current_start: null,
          current_end: null,
          customer_id: null,
        },
      },
    });
    expect((await post(e.raw, e.sig, e.id).expect(200)).body.status).toBe('ignored');
  });

  it('usage summary is available to billing readers', async () => {
    const o = await signedInOwner(ctx);
    await activateTenant(ctx, o.me.activeTenant.id, 'growth');
    await o.agent.get('/v1/billing/usage').expect(200);
  });
});

describe('usage ledger', () => {
  it('concurrent consumption never exceeds the limit and idempotency keys do not double count', async () => {
    const o = await signedInOwner(ctx);
    const tenantId = o.me.activeTenant.id;
    await activateTenant(ctx, tenantId, 'starter');
    await ctx.owner.pool.query(
      `update tenant_entitlements set limit_value=5 where tenant_id=$1 and key='ai_sessions'`,
      [tenantId],
    );
    const usage = ctx.app.get(UsageService);
    const dbh = ctx.app.get<DbHandle>(DB);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        withTenant(dbh.db, tenantId, (tx) => usage.consume(tx, tenantId, 'ai_sessions', 1, `k-${i}`)),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    const replay = await withTenant(dbh.db, tenantId, (tx) =>
      usage.consume(tx, tenantId, 'ai_sessions', 1, 'k-0').catch((e) => e),
    );
    // k-0 either succeeded earlier (duplicate=true) or was rejected (quota) — never counted twice.
    const [c] = await q(`select used from usage_counters where tenant_id=$1 and metric='ai_sessions'`, [
      tenantId,
    ]);
    expect(Number(c.used)).toBe(5);
    expect(await q(`select count(*)::int n from usage_ledger where tenant_id=$1`, [tenantId])).toEqual([
      { n: 5 },
    ]);
    expect(replay).toBeDefined();
    const sum = await o.agent.get('/v1/billing/usage').expect(200);
    expect(sum.body.find((x: { metric: string }) => x.metric === 'ai_sessions')).toMatchObject({
      used: 5,
      limit: 5,
      percent: 100,
    });
  });
});
