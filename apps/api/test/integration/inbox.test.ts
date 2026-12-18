import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { AddressInfo } from 'node:net';
import type { ChatEvent, ChatProvider, ChatRequest } from '../../src/ai/chat.js';
import type { DomainProbe, VerificationResult } from '../../src/domains/verifier.js';
import { CHAT, DOMAIN_PROBE } from '../../src/infra/tokens.js';
import { IngestionQueue } from '../../src/knowledge/ingestion.queue.js';
import { RealtimeService } from '../../src/realtime/realtime.service.js';
import {
  activateTenant,
  resetRateLimits,
  setup,
  signedInOwner,
  tokenFromMail,
  uniqueEmail,
  type TestCtx,
} from '../helpers.js';

/** Test double for the chat model. `gate` lets a test hold an answer mid-generation. */
const fake = {
  name: 'fake',
  model: 'fake-model',
  requests: [] as ChatRequest[],
  gate: null as Promise<void> | null,
  async *stream(req: ChatRequest): AsyncIterable<ChatEvent> {
    fake.requests.push(req);
    yield { type: 'text', text: 'Delivery runs ' };
    if (fake.gate) await fake.gate;
    yield { type: 'text', text: 'from 6am to 9am every day [1].' };
    yield { type: 'done', stopReason: 'end', inputTokens: 100, outputTokens: 12, model: 'fake-model' };
  },
} satisfies ChatProvider & Record<string, unknown>;

const probe = {
  async check(): Promise<VerificationResult> {
    return { ok: true };
  },
} satisfies DomainProbe;

let ctx: TestCtx;
let base = '';
beforeAll(async () => {
  ctx = await setup({
    overrides: [
      [CHAT, fake],
      [DOMAIN_PROBE, probe],
    ],
  });
  const server = ctx.app.getHttpServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => ctx.close());
beforeEach(async () => {
  await resetRateLimits();
  fake.requests = [];
  fake.gate = null;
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
    .send({ token, name: `Agent ${role}`, password: 'member-pass-123' })
    .expect(200);
  const me = await agent.get('/v1/me').expect(200);
  return { agent, csrf: me.body.csrfToken, me: me.body };
}

const online = (tenantId: string, userId: string) => ctx.app.get(RealtimeService).heartbeat(tenantId, userId);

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
  const host = `shop-${Date.now()}.example.in`;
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
  const a1 = await invite(o, 'agent');
  const a2 = await invite(o, 'agent');
  const token = (
    await http()
      .post('/v1/widget/session')
      .set('origin', `https://${host}`)
      .send({ bot: bot.publicId })
      .expect(201)
  ).body.token as string;
  return { o, tenantId, bot, a1, a2, token, host };
}

function sse(res: request.Test) {
  return res.buffer(true).parse((r, cb) => {
    let d = '';
    r.on('data', (c: Buffer) => (d += c.toString()));
    r.on('end', () => cb(null, d));
  });
}
const events = (text: string) =>
  text
    .split('\n\n')
    .filter((b) => b.startsWith('event:'))
    .map((b) => ({ event: b.match(/^event: (.+)$/m)![1]!, data: JSON.parse(b.match(/^data: (.+)$/m)![1]!) }));
const say = async (token: string, message: string, conversationId?: string) =>
  events(
    (
      await sse(
        http()
          .post('/v1/widget/messages')
          .set('authorization', `Bearer ${token}`)
          .send({ conversationId, clientId: `c_${Math.random().toString(36).slice(2, 12)}`, message }),
      )
    ).body as string,
  );
const visitorMessages = async (token: string, id: string) =>
  (
    await http()
      .get(`/v1/widget/conversations/${id}/messages`)
      .set('authorization', `Bearer ${token}`)
      .expect(200)
  ).body;
const post = (m: Member, path: string, body: Record<string, unknown> = {}) =>
  m.agent.post(path).set('x-csrf-token', m.csrf).send(body);

describe('handoff and ownership', () => {
  it('offers a callback when nobody is online, queues when someone is, and the AI stays silent while a person owns the chat', async () => {
    const w = await workspace();
    const first = await say(w.token, 'What are the delivery hours?');
    const convId = first[0]!.data.conversationId as string;
    expect(fake.requests).toHaveLength(1);

    // Nobody online: no false promise.
    const none = await http()
      .post('/v1/widget/handoff')
      .set('authorization', `Bearer ${w.token}`)
      .send({ conversationId: convId })
      .expect(200);
    expect(none.body).toMatchObject({ available: false, state: 'ai_active' });

    await online(w.tenantId, w.a1.me.user.id);
    const queued = await http()
      .post('/v1/widget/handoff')
      .set('authorization', `Bearer ${w.token}`)
      .send({ conversationId: convId })
      .expect(200);
    expect(queued.body).toMatchObject({ available: true, state: 'waiting_human' });
    expect((await visitorMessages(w.token, convId)).messages.at(-1)).toMatchObject({ author: 'system' });

    // Both agents see it in the queue; competing take-overs: exactly one wins.
    for (const a of [w.a1, w.a2]) {
      const q = await a.agent.get('/v1/conversations?view=queue').expect(200);
      expect(q.body.items.map((i: { id: string }) => i.id)).toContain(convId);
    }
    const race = await Promise.all([
      post(w.a1, `/v1/conversations/${convId}/takeover`),
      post(w.a2, `/v1/conversations/${convId}/takeover`),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = race[0]!.status === 200 ? w.a1 : w.a2;
    const loser = winner === w.a1 ? w.a2 : w.a1;
    await loser.agent.get(`/v1/conversations/${convId}`).expect(404);
    await post(loser, `/v1/conversations/${convId}/messages`, { clientId: 'loser-msg-1', body: 'hi' }).expect(
      409,
    );

    // AI silent while human_active.
    const during = await say(w.token, 'Are you a real person?', convId);
    expect(during.at(-1)).toMatchObject({ event: 'done', data: { handledByTeam: true } });
    expect(fake.requests).toHaveLength(1);

    const reply = await post(winner, `/v1/conversations/${convId}/messages`, {
      clientId: 'agent-msg-1',
      body: 'Yes, I am Priya from the team.',
    }).expect(201);
    await post(winner, `/v1/conversations/${convId}/messages`, {
      clientId: 'agent-msg-1',
      body: 'Yes, I am Priya from the team.',
    })
      .expect(201)
      .then((r) => expect(r.body.duplicate).toBe(true));
    await post(winner, `/v1/conversations/${convId}/notes`, { body: 'VIP customer, internal only' }).expect(
      201,
    );
    const seen = await visitorMessages(w.token, convId);
    expect(seen.state).toBe('human_active');
    expect(seen.messages.find((m: { seq: number }) => m.seq === reply.body.seq)).toMatchObject({
      author: 'agent',
      body: 'Yes, I am Priya from the team.',
    });
    expect(JSON.stringify(seen)).not.toContain('VIP customer');

    const detail = (await winner.agent.get(`/v1/conversations/${convId}`).expect(200)).body;
    expect(detail.notes[0].body).toBe('VIP customer, internal only');
    expect(detail.canReply).toBe(true);
    expect(detail.messages.find((m: { author: string }) => m.author === 'agent').authorName).toBe(
      'Agent agent',
    );

    // Release: the AI answers again. Resolve, then a new message reopens it.
    await post(winner, `/v1/conversations/${convId}/release`).expect(200);
    const after = await say(w.token, 'What are the delivery hours?', convId);
    expect(after.at(-1)!.data.handledByTeam).toBeUndefined();
    expect(fake.requests).toHaveLength(2);
    await post(w.o, `/v1/conversations/${convId}/resolve`).expect(200);
    expect((await visitorMessages(w.token, convId)).state).toBe('resolved');
    await say(w.token, 'delivery hours again', convId);
    expect((await visitorMessages(w.token, convId)).state).toBe('reopened');
    expect(fake.requests).toHaveLength(3);
  });

  it('drops an AI answer that was still being written when a person took over', async () => {
    const w = await workspace();
    const first = await say(w.token, 'Delivery hours please');
    const convId = first[0]!.data.conversationId as string;
    let open!: () => void;
    fake.gate = new Promise<void>((r) => (open = r));
    const pending = say(w.token, 'What are the delivery hours?', convId);
    await expect.poll(() => fake.requests.length).toBe(2);
    await post(w.o, `/v1/conversations/${convId}/takeover`).expect(200);
    open();
    const evs = await pending;
    expect(evs.at(-1)).toMatchObject({ event: 'done', data: { handledByTeam: true, discarded: true } });
    const msgs = (await visitorMessages(w.token, convId)).messages as { author: string }[];
    expect(msgs.filter((m) => m.author === 'ai')).toHaveLength(1);
    expect(msgs.at(-1)).toMatchObject({ author: 'system' });
  });

  it('streams agent replies and state changes to the visitor', async () => {
    const w = await workspace();
    const convId = (await say(w.token, 'Delivery hours?'))[0]!.data.conversationId as string;
    const ac = new AbortController();
    const res = await fetch(`${base}/v1/widget/conversations/${convId}/events`, {
      headers: { authorization: `Bearer ${w.token}` },
      signal: ac.signal,
    });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    let text = '';
    const until = async (needle: string) => {
      while (!text.includes(needle)) {
        const { value, done } = await reader.read();
        if (done) throw new Error('stream ended');
        text += new TextDecoder().decode(value);
      }
    };
    await until('event: state');
    await post(w.o, `/v1/conversations/${convId}/takeover`).expect(200);
    await post(w.o, `/v1/conversations/${convId}/typing`, { on: true }).expect(200);
    await until('"on":true');
    const r = await post(w.o, `/v1/conversations/${convId}/messages`, {
      clientId: 'stream-msg-1',
      body: 'Hello from the team',
    }).expect(201);
    await until(`"seq":${r.body.seq}`);
    expect(text).toContain('"state":"human_active"');
    ac.abort();

    // Another visitor of the same site cannot subscribe to this chat.
    const stranger = (
      await http()
        .post('/v1/widget/session')
        .set('origin', `https://${w.host}`)
        .send({ bot: w.bot.publicId })
        .expect(201)
    ).body.token as string;
    const denied = await fetch(`${base}/v1/widget/conversations/${convId}/events`, {
      headers: { authorization: `Bearer ${stranger}` },
    });
    expect(denied.status).toBe(404);
  });
});

describe('inbox tools and isolation', () => {
  it('lists by view with search and tags, manages canned replies, blocks abuse and isolates tenants', async () => {
    const w = await workspace();
    const convId = (await say(w.token, 'Do you deliver to Velachery?'))[0]!.data.conversationId as string;

    // Agents cannot browse AI chats; owners can, with search.
    await w.a1.agent.get('/v1/conversations?view=all').expect(403);
    const found = (await w.o.agent.get('/v1/conversations?view=ai&q=velachery').expect(200)).body;
    expect(found.items[0]).toMatchObject({ id: convId, state: 'ai_active', unread: 1 });
    expect((await w.o.agent.get('/v1/conversations?view=ai&q=100%25').expect(200)).body.items).toHaveLength(
      0,
    );

    const tags = await w.o.agent
      .put(`/v1/conversations/${convId}/tags`)
      .set('x-csrf-token', w.o.csrf)
      .send({ tags: ['Delivery', 'delivery', 'Chennai'] })
      .expect(200);
    expect(tags.body.map((t: { name: string }) => t.name).sort()).toEqual(['Chennai', 'Delivery']);
    const delivery = tags.body.find((t: { name: string }) => t.name === 'Delivery').id;
    expect(
      (await w.o.agent.get(`/v1/conversations?view=all&tag=${delivery}`).expect(200)).body.items,
    ).toHaveLength(1);

    // Canned replies: managers only, unique shortcut.
    await post(w.a1, '/v1/canned-replies', { shortcut: 'hours', body: 'We deliver 6–9am.' }).expect(403);
    const cr = await post(w.o, '/v1/canned-replies', { shortcut: 'Hours', body: 'We deliver 6–9am.' }).expect(
      201,
    );
    expect(cr.body.shortcut).toBe('hours');
    await post(w.o, '/v1/canned-replies', { shortcut: 'hours', body: 'dup' }).expect(409);
    expect((await w.a1.agent.get('/v1/canned-replies').expect(200)).body).toHaveLength(1);

    // Assign to an agent who is not a replier → refused; to agent → they own it.
    const analyst = await invite(w.o, 'analyst');
    await post(w.o, `/v1/conversations/${convId}/assign`, { userId: analyst.me.user.id }).expect(422);
    await post(w.o, `/v1/conversations/${convId}/assign`, { userId: w.a2.me.user.id }).expect(200);
    expect((await w.a2.agent.get('/v1/conversations?view=mine').expect(200)).body.items[0].id).toBe(convId);
    await post(w.a1, `/v1/conversations/${convId}/takeover`).expect(409);

    // Block: the visitor can no longer send messages.
    await post(w.a2, `/v1/conversations/${convId}/block`, { blocked: true }).expect(403);
    await post(w.o, `/v1/conversations/${convId}/block`, { blocked: true }).expect(200);
    await http()
      .post('/v1/widget/messages')
      .set('authorization', `Bearer ${w.token}`)
      .send({ conversationId: convId, clientId: 'blocked-1', message: 'spam' })
      .expect(403);

    // Another workspace sees nothing.
    const other = await signedInOwner(ctx);
    await activateTenant(ctx, other.me.activeTenant.id);
    await other.agent.get(`/v1/conversations/${convId}`).expect(404);
    expect((await other.agent.get('/v1/conversations?view=all').expect(200)).body.items).toHaveLength(0);
    await other.agent
      .post(`/v1/conversations/${convId}/takeover`)
      .set('x-csrf-token', other.csrf)
      .expect(404);

    const team = (await w.o.agent.get('/v1/inbox/team').expect(200)).body as {
      id: string;
      online: boolean;
    }[];
    expect(team.map((m) => m.id)).toEqual(expect.arrayContaining([w.a1.me.user.id, w.a2.me.user.id]));
    expect(team.map((m) => m.id)).not.toContain(analyst.me.user.id);
  });
});
