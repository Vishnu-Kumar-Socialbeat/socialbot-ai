import { QuotaAlertService } from '../../src/billing/quota-alerts.service.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChatEvent, ChatProvider, ChatRequest } from '../../src/ai/chat.js';
import { CHAT } from '../../src/infra/tokens.js';
import { IngestionQueue } from '../../src/knowledge/ingestion.queue.js';
import { activateTenant, resetRateLimits, setup, signedInOwner, type TestCtx } from '../helpers.js';

/** Scripted provider: records requests; replies per test. */
const fake = {
  name: 'fake',
  model: 'fake-model',
  requests: [] as ChatRequest[],
  reply: 'Delivery runs from 6am to 9am every day [1].',
  async *stream(req: ChatRequest): AsyncIterable<ChatEvent> {
    fake.requests.push(req);
    for (const part of fake.reply.match(/.{1,5}/gs) ?? []) yield { type: 'text', text: part };
    yield { type: 'done', stopReason: 'end', inputTokens: 100, outputTokens: 12, model: 'fake-model' };
  },
} satisfies ChatProvider & Record<string, unknown>;

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setup({ overrides: [[CHAT, fake]] });
});
afterAll(() => ctx.close());
beforeEach(async () => {
  await resetRateLimits();
  fake.requests = [];
});

function parseSse(text: string) {
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((b) => ({ event: b.match(/^event: (.+)$/m)![1], data: JSON.parse(b.match(/^data: (.+)$/m)![1]!) }));
}

async function ready() {
  const o = await signedInOwner(ctx);
  await activateTenant(ctx, o.me.activeTenant.id);
  const bot = await o.agent.post('/v1/bots').set('x-csrf-token', o.csrf).send({ name: 'Site' }).expect(201);
  await o.agent
    .post('/v1/knowledge/faqs')
    .set('x-csrf-token', o.csrf)
    .send({
      botId: bot.body.id,
      question: 'What are your delivery hours?',
      answer: 'Milk delivery runs from 6am to 9am every day.',
    })
    .expect(201);
  await ctx.app.get(IngestionQueue).drain();
  const chat = (message: string, sessionId = crypto.randomUUID(), history: unknown[] = []) =>
    o.agent
      .post('/v1/ai/test-chat')
      .set('x-csrf-token', o.csrf)
      .send({ botId: bot.body.id, sessionId, message, history })
      .buffer(true)
      .parse((res, cb) => {
        let d = '';
        res.on('data', (c: Buffer) => (d += c.toString()));
        res.on('end', () => cb(null, d));
      });
  return { ...o, botId: bot.body.id as string, chat };
}

describe('grounded answers (test console)', () => {
  it('streams an answer grounded in retrieved sources with citations', async () => {
    const o = await ready();
    const r = await o.chat('When do you deliver milk?').expect(200);
    expect(r.headers['content-type']).toMatch(/text\/event-stream/);
    const ev = parseSse(r.body as string);
    expect(ev[0]).toMatchObject({
      event: 'sources',
      data: { sources: [{ n: 1, title: 'What are your delivery hours?' }] },
    });
    expect(
      ev
        .filter((e) => e.event === 'delta')
        .map((e) => e.data.text)
        .join(''),
    ).toBe(fake.reply);
    const done = ev.at(-1)!;
    expect(done.data).toMatchObject({
      abstained: false,
      citations: [{ n: 1, title: 'What are your delivery hours?' }],
      usage: { outputTokens: 12 },
    });
    expect(fake.requests[0]!.system).toContain('Milk delivery runs from 6am to 9am');
    expect(fake.requests[0]!.messages.at(-1)).toEqual({ role: 'user', content: 'When do you deliver milk?' });
  });

  it('abstains without calling the model when nothing relevant is found', async () => {
    const o = await ready();
    const ev = parseSse((await o.chat('Do you sell bicycles?').expect(200)).body as string);
    expect(fake.requests).toHaveLength(0);
    expect(ev.at(-1)!.data).toMatchObject({ abstained: true, reason: 'no_sources' });
    expect(ev.find((e) => e.event === 'delta')!.data.text).toMatch(/don't have that information/);
  });

  it('hides the NO_ANSWER sentinel and returns the abstain message', async () => {
    const o = await ready();
    fake.reply = 'NO_ANSWER';
    try {
      const ev = parseSse(
        (await o.chat('What are the delivery charges on milk?').expect(200)).body as string,
      );
      const text = ev
        .filter((e) => e.event === 'delta')
        .map((e) => e.data.text)
        .join('');
      expect(text).not.toContain('NO_ANSWER');
      expect(ev.at(-1)!.data).toMatchObject({ abstained: true, reason: 'not_in_sources' });
    } finally {
      fake.reply = 'Delivery runs from 6am to 9am every day [1].';
    }
  });

  it('meters one AI session per console session id and enforces the monthly limit', async () => {
    const o = await ready();
    const sid = crypto.randomUUID();
    await o.chat('When do you deliver milk?', sid).expect(200);
    await o
      .chat('And on Sundays?', sid, [
        { role: 'user', content: 'When do you deliver milk?' },
        { role: 'assistant', content: 'x' },
      ])
      .expect(200);
    const usage = await o.agent.get('/v1/billing/usage').expect(200);
    expect(usage.body.find((u: { metric: string }) => u.metric === 'ai_sessions').used).toBe(1);
    await ctx.owner.pool.query(
      `update tenant_entitlements set limit_value = 1 where tenant_id = $1 and key = 'ai_sessions'`,
      [o.me.activeTenant.id],
    );
    const r = await o.agent
      .post('/v1/ai/test-chat')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, sessionId: crypto.randomUUID(), message: 'hello there' })
      .expect(402);
    expect(r.body.error.code).toBe('quota_exceeded');
  });

  it('emails owners once at 80% and 100% of the monthly AI allowance', async () => {
    const o = await ready();
    await ctx.owner.pool.query(
      `update tenant_entitlements set limit_value = 2 where tenant_id = $1 and key = 'ai_sessions'`,
      [o.me.activeTenant.id],
    );
    const sent = () => ctx.mail.outbox.filter((m) => m.to === o.email).map((m) => m.subject);
    await o.chat('When do you deliver milk?', crypto.randomUUID()).expect(200);
    await ctx.app.get(QuotaAlertService).drain();
    expect(sent().filter((s) => /AI conversations/.test(s))).toEqual([]);
    await o.chat('When do you deliver milk?', crypto.randomUUID()).expect(200);
    await ctx.app.get(QuotaAlertService).drain();
    expect(
      sent()
        .filter((s) => /AI conversations/.test(s))
        .sort(),
    ).toEqual(['80% of AI conversations used', 'Allowance used up: AI conversations']);
    const audit = await ctx.owner.pool.query(
      `select count(*)::int n from audit_events where tenant_id=$1 and action='quota.alert_sent'`,
      [o.me.activeTenant.id],
    );
    expect(audit.rows[0].n).toBe(2);
  });

  it('rejects other tenants’ assistants and reports status', async () => {
    const a = await ready();
    const b = await ready();
    await b.agent
      .post('/v1/ai/test-chat')
      .set('x-csrf-token', b.csrf)
      .send({ botId: a.botId, sessionId: crypto.randomUUID(), message: 'delivery hours' })
      .expect(404);
    const usage = await b.agent.get('/v1/billing/usage').expect(200);
    expect(usage.body.find((u: { metric: string }) => u.metric === 'ai_sessions').used).toBe(0);
    const st = await a.agent.get('/v1/ai/status').expect(200);
    expect(st.body).toEqual({ answering: true, semanticSearch: false });
  });
});
