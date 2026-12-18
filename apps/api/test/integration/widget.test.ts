import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { sql } from 'drizzle-orm';
import type { ChatEvent, ChatProvider, ChatRequest } from '../../src/ai/chat.js';
import type { DomainProbe, VerificationResult } from '../../src/domains/verifier.js';
import { CHAT, DOMAIN_PROBE } from '../../src/infra/tokens.js';
import { IngestionQueue } from '../../src/knowledge/ingestion.queue.js';
import { activateTenant, resetRateLimits, setup, signedInOwner, type TestCtx } from '../helpers.js';

const fake = {
  name: 'fake',
  model: 'fake-model',
  requests: [] as ChatRequest[],
  reply: 'Delivery runs from 6am to 9am every day [1].',
  async *stream(req: ChatRequest): AsyncIterable<ChatEvent> {
    fake.requests.push(req);
    for (const part of fake.reply.match(/.{1,7}/gs) ?? []) yield { type: 'text', text: part };
    yield { type: 'done', stopReason: 'end', inputTokens: 100, outputTokens: 12, model: 'fake-model' };
  },
} satisfies ChatProvider & Record<string, unknown>;

/** Test probe: a domain "publishes" the token when the test adds it to `published`. */
const probe = {
  published: new Set<string>(),
  calls: [] as { host: string; method: string }[],
  async check(host: string, method: string, token: string): Promise<VerificationResult> {
    probe.calls.push({ host, method });
    return probe.published.has(`${host}:${token}`) ? { ok: true } : { ok: false, reason: 'Code not found.' };
  },
} satisfies DomainProbe & Record<string, unknown>;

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
    .filter(Boolean)
    .map((b) => ({ event: b.match(/^event: (.+)$/m)![1]!, data: JSON.parse(b.match(/^data: (.+)$/m)![1]!) }));

async function liveBot(hostname = 'shop.example.in') {
  const o = await signedInOwner(ctx);
  await activateTenant(ctx, o.me.activeTenant.id);
  const csrf = (r: request.Test) => r.set('x-csrf-token', o.csrf);
  const bot = (await csrf(o.agent.post('/v1/bots')).send({ name: 'Meadow help' }).expect(201)).body;
  await csrf(o.agent.post('/v1/knowledge/faqs'))
    .send({
      botId: bot.id,
      question: 'What are your delivery hours?',
      answer: 'Milk delivery runs 6am to 9am daily.',
    })
    .expect(201);
  await ctx.app.get(IngestionQueue).drain();
  const dom = (await csrf(o.agent.post('/v1/domains')).send({ botId: bot.id, hostname }).expect(201)).body;
  const token = dom.instructions.file.contents as string;
  probe.published.add(`${hostname}:${token}`);
  await csrf(o.agent.post(`/v1/domains/${dom.id}/verify`))
    .send({ method: 'file' })
    .expect(200);
  await csrf(o.agent.post(`/v1/bots/${bot.id}/publish`)).expect(201);
  return { ...o, csrf, bot, domain: dom, origin: `https://${hostname}` };
}

async function session(publicId: string, origin: string, extra: Record<string, unknown> = {}) {
  const r = await http()
    .post('/v1/widget/session')
    .set('origin', origin)
    .send({ bot: publicId, ...extra });
  return r;
}

const send = (token: string, body: Record<string, unknown>) =>
  sse(
    http()
      .post('/v1/widget/messages')
      .set('origin', 'http://localhost:4100')
      .set('authorization', `Bearer ${token}`)
      .send(body),
  );

describe('domains', () => {
  it('normalises, refuses duplicates, and verifies only when the code is published', async () => {
    const o = await signedInOwner(ctx);
    await activateTenant(ctx, o.me.activeTenant.id);
    const bot = (
      await o.agent.post('/v1/bots').set('x-csrf-token', o.csrf).send({ name: 'Site' }).expect(201)
    ).body;
    const add = (hostname: string) =>
      o.agent.post('/v1/domains').set('x-csrf-token', o.csrf).send({ botId: bot.id, hostname });
    const d = (await add('https://WWW.Meadow.example/').expect(201)).body;
    expect(d).toMatchObject({ hostname: 'www.meadow.example', status: 'pending' });
    expect(d.instructions.dns_txt).toMatchObject({
      name: '_socialbot-challenge.www.meadow.example',
      type: 'TXT',
    });
    expect(d.instructions.meta.tag).toContain(d.instructions.file.contents);
    await add('www.meadow.example').expect(409);
    await add('meadow.example/blog').expect(422);

    const fail = await o.agent
      .post(`/v1/domains/${d.id}/verify`)
      .set('x-csrf-token', o.csrf)
      .send({ method: 'dns_txt' })
      .expect(200);
    expect(fail.body).toMatchObject({ status: 'failed', reason: 'Code not found.' });
    probe.published.add(`www.meadow.example:${d.instructions.file.contents}`);
    const ok = await o.agent
      .post(`/v1/domains/${d.id}/verify`)
      .set('x-csrf-token', o.csrf)
      .send({ method: 'meta' })
      .expect(200);
    expect(ok.body).toMatchObject({ status: 'verified', method: 'meta' });
    const list = await o.agent.get(`/v1/domains?botId=${bot.id}`).expect(200);
    expect(list.body).toHaveLength(1);
  });
});

describe('publish and rollback', () => {
  it('publishes the draft, starts a new draft on edit, and rolls back', async () => {
    const o = await signedInOwner(ctx);
    await activateTenant(ctx, o.me.activeTenant.id);
    const c = (r: request.Test) => r.set('x-csrf-token', o.csrf);
    const bot = (await c(o.agent.post('/v1/bots')).send({ name: 'Site' }).expect(201)).body;
    const d0 = (await o.agent.get(`/v1/bots/${bot.id}/draft`).expect(200)).body;
    expect(d0).toMatchObject({
      draft: { version: 1 },
      publishedVersionId: null,
      hasUnpublishedChanges: true,
    });
    expect(d0.draft.config.appearance.displayName).toBe('Site');
    await c(o.agent.patch(`/v1/bots/${bot.id}/draft`))
      .send({ appearance: { colors: { primary: '#123456' } } })
      .expect(200);
    await c(o.agent.patch(`/v1/bots/${bot.id}/draft`))
      .send({ appearance: { colors: { primary: 'blue' } } })
      .expect(422);
    const p1 = (await c(o.agent.post(`/v1/bots/${bot.id}/publish`)).expect(201)).body;
    expect(p1.version).toBe(1);
    const d1 = (
      await c(o.agent.patch(`/v1/bots/${bot.id}/draft`))
        .send({ appearance: { welcome: 'Vanakkam!' } })
        .expect(200)
    ).body;
    expect(d1.version).toBe(2);
    expect(d1.config.appearance.colors.primary).toBe('#123456');
    await c(o.agent.post(`/v1/bots/${bot.id}/publish`)).expect(201);
    const versions = (await o.agent.get(`/v1/bots/${bot.id}/versions`).expect(200)).body;
    expect(versions.map((v: { version: number; live: boolean }) => [v.version, v.live])).toEqual([
      [2, true],
      [1, false],
    ]);
    await c(o.agent.post(`/v1/bots/${bot.id}/rollback`))
      .send({ versionId: p1.versionId })
      .expect(201);
    const list = (await o.agent.get('/v1/bots').expect(200)).body;
    expect(list[0].publishedVersionId).toBe(p1.versionId);
  });
});

describe('widget public API', () => {
  it('serves config and sessions only to verified origins of a live bot', async () => {
    const b = await liveBot();
    const cfg = await http()
      .get(`/v1/widget/config?bot=${b.bot.publicId}`)
      .set('origin', b.origin)
      .expect(200);
    expect(cfg.headers['access-control-allow-origin']).toBe(b.origin);
    expect(cfg.headers['access-control-allow-credentials']).toBeUndefined();
    expect(cfg.body).toMatchObject({ bot: b.bot.publicId, appearance: { displayName: 'Meadow help' } });
    expect(JSON.stringify(cfg.body)).not.toMatch(/tenant|instructions|abstain/i);

    await http()
      .get(`/v1/widget/config?bot=${b.bot.publicId}`)
      .set('origin', 'https://evil.example')
      .expect(403);
    await http().get(`/v1/widget/config?bot=${b.bot.publicId}`).expect(403);
    await http().get('/v1/widget/config?bot=bot_doesnotexist1').set('origin', b.origin).expect(404);
    expect((await session(b.bot.publicId, 'https://evil.example')).status).toBe(403);
    expect((await session(b.bot.publicId, 'https://shop.example.in.evil.example')).status).toBe(403);

    const s = await session(b.bot.publicId, b.origin, {
      page: { url: `${b.origin}/milk?email=a@b.c&utm_source=ig#x`, title: 'Milk' },
    });
    expect(s.status).toBe(201);
    expect(s.body.token).toMatch(/^wst1\./);
    expect(s.body.visitorId).toMatch(/^v_/);
    const [vs] = (
      await ctx.owner.db.execute<{ page_url: string; utm: Record<string, string> }>(
        sql`select page_url, utm from visitor_sessions where visitor_id = ${s.body.visitorId}`,
      )
    ).rows;
    expect(vs).toEqual({ page_url: `${b.origin}/milk?utm_source=ig`, utm: { utm_source: 'ig' } });
    const [d] = (
      await ctx.owner.db.execute<{ last_handshake_at: Date | null }>(
        sql`select last_handshake_at from domains where id = ${b.domain.id}`,
      )
    ).rows;
    expect(d!.last_handshake_at).not.toBeNull();
  });

  it('answers, stores the transcript, replays it, dedupes retries and meters one AI session', async () => {
    const b = await liveBot();
    const s = (await session(b.bot.publicId, b.origin)).body;
    const r1 = await send(s.token, { clientId: 'msg-000001', message: 'When do you deliver milk?' }).expect(
      200,
    );
    const ev = events(r1.body as string);
    expect(ev.map((e) => e.event)).toEqual(expect.arrayContaining(['accepted', 'sources', 'delta', 'done']));
    const conversationId = ev[0]!.data.conversationId as string;
    const done = ev.at(-1)!.data;
    expect(done).toMatchObject({
      abstained: false,
      citations: [{ n: 1, title: 'What are your delivery hours?' }],
    });
    expect(done.usage).toBeUndefined();
    expect(fake.requests[0]!.system).toContain('Milk delivery runs 6am to 9am daily.');

    // Retry of the same client message: no second AI call, client is told to replay.
    const dup = events(
      (
        await send(s.token, {
          conversationId,
          clientId: 'msg-000001',
          message: 'When do you deliver milk?',
        }).expect(200)
      ).body as string,
    );
    expect(dup).toEqual([{ event: 'duplicate', data: { conversationId } }]);
    expect(fake.requests).toHaveLength(1);

    // Follow-up in the same conversation includes history; still one billable AI session.
    await send(s.token, { conversationId, clientId: 'msg-000002', message: 'And on Sundays?' }).expect(200);
    expect(fake.requests[1]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);

    const replay = await http()
      .get(`/v1/widget/conversations/${conversationId}/messages?after=0`)
      .set('origin', 'http://localhost:4100')
      .set('authorization', `Bearer ${s.token}`)
      .expect(200);
    expect(replay.headers['access-control-allow-origin']).toBe('http://localhost:4100');
    expect(replay.body.messages.map((m: { seq: number; author: string }) => [m.seq, m.author])).toEqual([
      [1, 'visitor'],
      [2, 'ai'],
      [3, 'visitor'],
      [4, 'ai'],
    ]);
    const after2 = await http()
      .get(`/v1/widget/conversations/${conversationId}/messages?after=2`)
      .set('authorization', `Bearer ${s.token}`)
      .expect(200);
    expect(after2.body.messages).toHaveLength(2);

    const [u] = (
      await ctx.owner.db.execute<{ n: number }>(
        sql`select count(*)::int as n from usage_ledger where metric = 'ai_sessions' and ref_id = ${conversationId}`,
      )
    ).rows;
    expect(u!.n).toBe(1);
  });

  it('keeps conversations private to their visitor and tenant, and rejects bad tokens', async () => {
    const a = await liveBot('a.example.in');
    const b = await liveBot('b.example.in');
    const sa = (await session(a.bot.publicId, a.origin)).body;
    const sa2 = (await session(a.bot.publicId, a.origin)).body; // different visitor, same site
    const sb = (await session(b.bot.publicId, b.origin)).body;
    const ev = events(
      (await send(sa.token, { clientId: 'priv-00001', message: 'When do you deliver milk?' })).body as string,
    );
    const conv = ev[0]!.data.conversationId as string;
    for (const t of [sa2.token, sb.token])
      await http()
        .get(`/v1/widget/conversations/${conv}/messages`)
        .set('authorization', `Bearer ${t}`)
        .expect(404);
    await send(sb.token, { conversationId: conv, clientId: 'priv-00003', message: 'hi there' }).expect(404);

    const tampered = sa.token.replace(/.$/, (ch: string) => (ch === 'A' ? 'B' : 'A'));
    await send(tampered, { clientId: 'priv-00004', message: 'hi' }).expect(401);
    await send('', { clientId: 'priv-00005', message: 'hi' }).expect(401);
  });

  it('abstains without metering, stays silent when a person owns the chat, and stops after domain removal', async () => {
    const b = await liveBot();
    const s = (await session(b.bot.publicId, b.origin)).body;
    const ev = events(
      (await send(s.token, { clientId: 'abs-000001', message: 'Do you repair bicycles in Madurai?' }))
        .body as string,
    );
    const conv = ev[0]!.data.conversationId as string;
    expect(ev.at(-1)!.data).toMatchObject({ abstained: true });
    expect(fake.requests).toHaveLength(0);
    const [u] = (
      await ctx.owner.db.execute<{ n: number }>(
        sql`select count(*)::int as n from usage_ledger where ref_id = ${conv}`,
      )
    ).rows;
    expect(u!.n).toBe(0);

    await ctx.owner.db.execute(sql`update conversations set state = 'human_active' where id = ${conv}`);
    const silent = events(
      (
        await send(s.token, {
          conversationId: conv,
          clientId: 'abs-000002',
          message: 'When do you deliver milk?',
        })
      ).body as string,
    );
    expect(silent.map((e) => e.event)).toEqual(['accepted', 'done']);
    expect(silent[1]!.data).toEqual({ handledByTeam: true });
    expect(fake.requests).toHaveLength(0);

    await b.csrf(b.agent.delete(`/v1/domains/${b.domain.id}`)).expect(200);
    expect((await session(b.bot.publicId, b.origin)).status).toBe(403);
    await send(s.token, { clientId: 'abs-000003', message: 'When do you deliver milk?' }).expect(403);
  });
});

describe('proactive triggers', () => {
  it('manages rules; only published rules reach the widget, without internal names', async () => {
    const b = await liveBot('triggers.example.in');
    const rule = {
      name: 'Product page help',
      message: 'Questions about this product? Ask me.',
      priority: 200,
      cooldownSeconds: 3600,
      conditions: {
        pages: [{ match: 'prefix', path: '/products' }],
        delaySeconds: 5,
        scrollPercent: 30,
        minPagesViewed: 1,
        businessHours: { timezone: 'Asia/Kolkata', days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' },
      },
    };
    const draft = (
      await b
        .csrf(b.agent.post(`/v1/bots/${b.bot.id}/triggers`))
        .send(rule)
        .expect(201)
    ).body;
    expect(draft).toMatchObject({ status: 'draft', priority: 200 });
    await b
      .csrf(b.agent.post(`/v1/bots/${b.bot.id}/triggers`))
      .send({ ...rule, conditions: { ...rule.conditions, delaySeconds: 9999 } })
      .expect(422);

    const cfg = async () =>
      (await http().get(`/v1/widget/config?bot=${b.bot.publicId}`).set('origin', b.origin).expect(200)).body;
    expect((await cfg()).triggers).toEqual([]);

    await b
      .csrf(b.agent.put(`/v1/bots/${b.bot.id}/triggers/${draft.id}`))
      .send({ ...rule, status: 'published' })
      .expect(200);
    const live = (await cfg()).triggers;
    expect(live).toEqual([
      {
        id: draft.id,
        message: rule.message,
        priority: 200,
        cooldownSeconds: 3600,
        conditions: rule.conditions,
      },
    ]);
    expect((await session(b.bot.publicId, b.origin)).body.triggers).toHaveLength(1);

    // Another workspace cannot see or change this rule.
    const other = await signedInOwner(ctx);
    await activateTenant(ctx, other.me.activeTenant.id);
    await other.agent.get(`/v1/bots/${b.bot.id}/triggers`).expect(404);
    await other.agent
      .put(`/v1/bots/${b.bot.id}/triggers/${draft.id}`)
      .set('x-csrf-token', other.csrf)
      .send({ ...rule, status: 'disabled' })
      .expect(404);

    await b.csrf(b.agent.delete(`/v1/bots/${b.bot.id}/triggers/${draft.id}`)).expect(200);
    expect((await cfg()).triggers).toEqual([]);
  });
});

describe('logo and avatar images', () => {
  const img = (w: number, h: number, fmt: 'png' | 'jpeg' = 'png') =>
    sharp({ create: { width: w, height: h, channels: 3, background: '#0f766e' } })
      .withExif({ IFD0: { Artist: 'Private Person', Copyright: 'secret-gps-like-data' } })
      .toFormat(fmt)
      .toBuffer();

  it('re-encodes uploads, strips metadata, validates references and serves them publicly once live', async () => {
    const o = await liveBot('img.example.in');
    const up = (kind: string, data: Buffer, name: string) =>
      o
        .csrf(o.agent.post(`/v1/bots/${o.bot.id}/assets`))
        .field('kind', kind)
        .attach('file', data, name);

    await up(
      'logo',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      'x.svg',
    ).expect(422);
    await up('logo', Buffer.from('not really an image'), 'x.png').expect(422);
    await up('avatar', await img(10, 10), 'tiny.png').expect(422);
    await up('banner', await img(100, 100), 'a.png').expect(422);

    const jpeg = await img(800, 600, 'jpeg');
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();
    const avatar = (await up('avatar', jpeg, 'me.jpg').expect(201)).body;
    expect(avatar).toMatchObject({ kind: 'avatar' });

    const preview = await o.agent.get(`/v1/bots/${o.bot.id}/assets/${avatar.id}`).buffer(true).expect(200);
    expect(preview.headers['content-type']).toBe('image/webp');
    expect(preview.headers['x-content-type-options']).toBe('nosniff');
    const meta = await sharp(preview.body as Buffer).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 256, height: 256 });
    expect(meta.exif).toBeUndefined();
    expect((preview.body as Buffer).includes(Buffer.from('Private Person'))).toBe(false);

    // Draft may only reference this bot's clean images of the right kind.
    await o
      .csrf(o.agent.patch(`/v1/bots/${o.bot.id}/draft`))
      .send({ appearance: { logoAssetId: avatar.id } })
      .expect(422);
    await o
      .csrf(o.agent.patch(`/v1/bots/${o.bot.id}/draft`))
      .send({ appearance: { avatarAssetId: '00000000-0000-4000-8000-000000000000' } })
      .expect(422);
    await o
      .csrf(o.agent.patch(`/v1/bots/${o.bot.id}/draft`))
      .send({ appearance: { avatarAssetId: avatar.id } })
      .expect(200);
    await o.csrf(o.agent.post(`/v1/bots/${o.bot.id}/publish`)).expect(201);

    const cfg = await http()
      .get(`/v1/widget/config?bot=${o.bot.publicId}`)
      .set('origin', o.origin)
      .expect(200);
    expect(cfg.body.appearance.avatarAssetId).toBe(avatar.id);
    const pub = await http().get(`/v1/widget/assets/${o.bot.publicId}/${avatar.id}`).buffer(true).expect(200);
    expect(pub.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(pub.headers['cache-control']).toContain('immutable');

    // Another tenant cannot read it through either route.
    const other = await liveBot('other-img.example.in');
    await other.agent.get(`/v1/bots/${o.bot.id}/assets/${avatar.id}`).expect(404);
    await http().get(`/v1/widget/assets/${other.bot.publicId}/${avatar.id}`).expect(404);
    await other
      .csrf(other.agent.patch(`/v1/bots/${other.bot.id}/draft`))
      .send({ appearance: { avatarAssetId: avatar.id } })
      .expect(422);
  });
});
