import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { CONSENT_NOTICE } from '@socialbot/contracts';
import type { ChatEvent, ChatProvider, ChatRequest } from '../../src/ai/chat.js';
import type { DomainProbe, VerificationResult } from '../../src/domains/verifier.js';
import { CHAT, DOMAIN_PROBE } from '../../src/infra/tokens.js';
import { IngestionQueue } from '../../src/knowledge/ingestion.queue.js';
import {
  activateTenant,
  resetRateLimits,
  setup,
  signedInOwner,
  tokenFromMail,
  uniqueEmail,
  type TestCtx,
} from '../helpers.js';

/** Test double: answers chat normally, returns a fixed JSON summary (or garbage) for summary requests. */
const fake = {
  name: 'fake',
  model: 'fake-model',
  summary: JSON.stringify({
    short:
      'Customer wants a callback about the 1 litre milk subscription and asked about the price and morning delivery times in Velachery, Chennai area today.',
    needs: ['1 litre milk subscription'],
    questions: ['What is the price?'],
    nextStep: 'Call the customer back',
    unresolved: ['Exact price'],
  }),
  requests: [] as ChatRequest[],
  async *stream(req: ChatRequest): AsyncIterable<ChatEvent> {
    fake.requests.push(req);
    const text = req.system.includes('summarise a customer chat')
      ? fake.summary
      : 'Delivery runs 6am to 9am [1].';
    yield { type: 'text', text };
    yield { type: 'done', stopReason: 'end', inputTokens: 10, outputTokens: 10, model: 'fake-model' };
  },
} satisfies ChatProvider & Record<string, unknown>;
const probe = {
  async check(): Promise<VerificationResult> {
    return { ok: true };
  },
} satisfies DomainProbe;

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setup({
    overrides: [
      [CHAT, fake],
      [DOMAIN_PROBE, probe],
    ],
  });
});
afterAll(() => ctx.close());
beforeEach(async () => {
  await resetRateLimits();
  fake.requests = [];
});

const http = () => request(ctx.app.getHttpServer());
type Member = { agent: ReturnType<typeof request.agent>; csrf: string; me: { user: { id: string } } };

async function invite(owner: Member, role: string): Promise<Member> {
  const email = uniqueEmail(role);
  await owner.agent.post('/v1/invitations').set('x-csrf-token', owner.csrf).send({ email, role }).expect(201);
  const token = tokenFromMail(ctx.mail, email, '/accept-invite');
  const agent = request.agent(ctx.app.getHttpServer());
  await agent
    .post('/v1/invitations/accept')
    .send({ token, name: `Member ${role}`, password: 'member-pass-123' })
    .expect(200);
  const me = await agent.get('/v1/me').expect(200);
  return { agent, csrf: me.body.csrfToken, me: me.body };
}

async function workspace() {
  const o = await signedInOwner(ctx);
  const tenantId = o.me.activeTenant.id as string;
  await activateTenant(ctx, tenantId, 'growth');
  const bot = (await o.agent.post('/v1/bots').set('x-csrf-token', o.csrf).send({ name: 'Help' }).expect(201))
    .body;
  await o.agent
    .post('/v1/knowledge/faqs')
    .set('x-csrf-token', o.csrf)
    .send({
      botId: bot.id,
      question: 'What are your delivery hours?',
      answer: 'Delivery runs 6am to 9am daily.',
    })
    .expect(201);
  await ctx.app.get(IngestionQueue).drain();
  const host = `stats-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.example.in`;
  const dom = (
    await o.agent
      .post('/v1/domains')
      .set('x-csrf-token', o.csrf)
      .send({ botId: bot.id, hostname: host })
      .expect(201)
  ).body;
  await o.agent
    .post(`/v1/domains/${dom.id}/verify`)
    .set('x-csrf-token', o.csrf)
    .send({ method: 'file' })
    .expect(200);
  await o.agent.post(`/v1/bots/${bot.id}/publish`).set('x-csrf-token', o.csrf).expect(201);
  const visitor = async (page = `https://${host}/milk?utm_source=google&utm_medium=cpc&email=x@y.z`) =>
    (
      await http()
        .post('/v1/widget/session')
        .set('origin', `https://${host}`)
        .send({ bot: bot.publicId, page: { url: page, title: 'Milk' } })
        .expect(201)
    ).body.token as string;
  return { o, tenantId, bot, visitor, host };
}

const consent = (serviceFollowup = true, marketing = false) => ({
  consent: { serviceFollowup, marketing },
  noticeVersion: CONSENT_NOTICE.version,
});
const lead = (token: string, body: Record<string, unknown>) =>
  http().post('/v1/widget/lead').set('authorization', `Bearer ${token}`).send(body);
async function chat(token: string, message: string) {
  const res = await http()
    .post('/v1/widget/messages')
    .set('authorization', `Bearer ${token}`)
    .send({ clientId: `c_${Math.random().toString(36).slice(2, 12)}`, message })
    .buffer(true)
    .parse((r, cb) => {
      let d = '';
      r.on('data', (c: Buffer) => (d += c.toString()));
      r.on('end', () => cb(null, d));
    });
  return JSON.parse((res.body as string).match(/^event: accepted\ndata: (.+)$/m)![1]!)
    .conversationId as string;
}

const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

describe('analytics', () => {
  it('counts sessions, chats, handoffs, leads and reply times for this workspace only', async () => {
    const w = await workspace();
    const other = await workspace();
    const day = istToday();

    // Two engaged visitors, one silent visitor.
    const t1 = await w.visitor();
    const c1 = await chat(t1, 'What are your delivery hours?');
    const t2 = await w.visitor();
    await chat(t2, 'What are your delivery hours?');
    await w.visitor();
    await lead(t1, {
      conversationId: c1,
      phone: '9876543210',
      callback: true,
      productInterest: 'Milk',
      ...consent(),
    }).expect(201);
    // Activity in another workspace never shows up here.
    const o1 = await other.visitor();
    await chat(o1, 'When do you deliver?');

    const res = await w.o.agent.get(`/v1/analytics?from=${day}&to=${day}`).expect(200);
    const s = res.body;
    expect(s.sessions.total).toBeGreaterThanOrEqual(2);
    expect(s.sessions.eligible).toBe(2);
    expect(s.conversations).toMatchObject({ total: 2, aiOnly: 2, withHuman: 0 });
    expect(s.ai.answers).toBe(2);
    expect(s.ai.inputTokens).toBe(20);
    expect(s.replyTimes.ai.count).toBe(2);
    expect(s.replyTimes.ai.p50Seconds).toBeGreaterThanOrEqual(0);
    expect(s.leads).toMatchObject({ total: 1, callbacks: 1, conversionRate: 50 });
    expect(s.leads.byProduct).toEqual([{ key: 'Milk', count: 1 }]);
    expect(s.leads.bySource).toEqual([{ key: 'google', count: 1 }]);
    expect(s.estimatedAiCostInr).toBeNull(); // no price configured
    expect(s.daily).toEqual([{ date: day, sessions: s.sessions.total, conversations: 2, leads: 1 }]);
    // Aggregates only: no contact details or message text in the payload.
    expect(JSON.stringify(s)).not.toMatch(/9876543210|deliver/i);

    const csv = await w.o.agent.get(`/v1/analytics/export?from=${day}&to=${day}`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toBe(`date,sessions,conversations,leads\r\n${day},${s.sessions.total},2,1\r\n`);

    await w.o.agent.get(`/v1/analytics?from=${day}&to=2020-01-01`).expect(422);
    const agentRole = await invite(w.o, 'agent');
    await agentRole.agent.get(`/v1/analytics?from=${day}&to=${day}`).expect(403);
    const analyst = await invite(w.o, 'analyst');
    await analyst.agent.get(`/v1/analytics?from=${day}&to=${day}`).expect(200);
  });
});

describe('dealer directory', () => {
  it('manages dealers, imports CSV, and only shows approved dealers to visitors', async () => {
    const w = await workspace();
    const csrf = { 'x-csrf-token': w.o.csrf };
    let token = await w.visitor();
    void token;
    const config = async () =>
      (
        await http()
          .get(`/v1/widget/config?bot=${w.bot.publicId}`)
          .set('origin', `https://${w.host}`)
          .expect(200)
      ).body;
    expect((await config()).dealerLookup).toBeNull();

    await w.o.agent.post('/v1/dealers').set(csrf).send({ name: 'A', address: 'x', city: 'C' }).expect(422);
    const a = (
      await w.o.agent
        .post('/v1/dealers')
        .set(csrf)
        .send({
          name: 'Sri Murugan Stores',
          address: '12 Gandhi Road, T Nagar',
          city: 'Chennai',
          pinCode: '600017',
          products: ['Milk', 'Curd'],
          availability: { Milk: 'in_stock' },
          approved: true,
          sourceUpdatedAt: '2026-12-01',
        })
        .expect(201)
    ).body;
    const imp = (
      await w.o.agent
        .post('/v1/dealers/import')
        .set(csrf)
        .send({
          csv: 'name,address,city,pin_code,products,approved\nAnand Dairy,4 Main St,Chennai,600020,Milk,no\nBad,,Chennai,,,\nsri murugan stores,12 Gandhi Road,chennai,600017,Milk|Curd|Ghee,yes',
        })
        .expect(201)
    ).body;
    expect(imp).toMatchObject({ added: 1, updated: 1, rejected: 1 });

    const list = (await w.o.agent.get('/v1/dealers').expect(200)).body;
    expect(list).toMatchObject({ total: 2, approved: 1 });

    expect((await w.o.agent.get(`/v1/dealers?q=anand`).expect(200)).body.items).toHaveLength(1);
    // The widget offers the lookup with the approved dealers' products (config cache was cleared).
    expect((await config()).dealerLookup).toEqual({ products: ['Curd', 'Ghee', 'Milk'] });

    token = await w.visitor();
    const look = (q: string) => http().get(`/v1/widget/dealers?${q}`).set('authorization', `Bearer ${token}`);
    await look('product=Milk').expect(422);
    const byCity = (await look('city=chennai&product=milk').expect(200)).body.dealers;
    // Unapproved Anand Dairy is never shown; availability only where the client supplied it.
    expect(byCity).toEqual([
      expect.objectContaining({ name: 'sri murugan stores', pinCode: '600017', availability: null }),
    ]);
    expect((await look('pin=600020').expect(200)).body.dealers).toEqual([]);
    expect((await look('city=Chennai&product=Paneer').expect(200)).body.dealers).toEqual([]);
    await look('city=Chennai').set('authorization', 'Bearer nope').expect(401);

    // Another workspace cannot read, change or look up these dealers.
    const other = await workspace();
    expect((await other.o.agent.get('/v1/dealers').expect(200)).body.total).toBe(0);
    await other.o.agent
      .put(`/v1/dealers/${a.id}`)
      .set('x-csrf-token', other.o.csrf)
      .send({ name: 'Hijack', address: 'Somewhere 1', city: 'Xyz' })
      .expect(404);
    await other.o.agent.delete(`/v1/dealers/${a.id}`).set('x-csrf-token', other.o.csrf).expect(404);
    const ot = await other.visitor();
    expect(
      (await http().get('/v1/widget/dealers?city=Chennai').set('authorization', `Bearer ${ot}`).expect(200))
        .body.dealers,
    ).toEqual([]);

    // Roles: agents cannot manage the directory.
    const agentRole = await invite(w.o, 'agent');
    await agentRole.agent.get('/v1/dealers').expect(403);

    await w.o.agent.delete(`/v1/dealers/${a.id}`).set(csrf).expect(200);
    expect((await w.o.agent.get('/v1/dealers').expect(200)).body.total).toBe(1);
  });
});
