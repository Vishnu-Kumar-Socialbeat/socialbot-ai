import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { CONSENT_NOTICE } from '@socialbot/contracts';
import type { ChatEvent, ChatProvider, ChatRequest } from '../../src/ai/chat.js';
import type { DomainProbe, VerificationResult } from '../../src/domains/verifier.js';
import { CHAT, DOMAIN_PROBE } from '../../src/infra/tokens.js';
import { IngestionQueue } from '../../src/knowledge/ingestion.queue.js';
import { SummaryQueue } from '../../src/leads/summary.queue.js';
import { ExportQueue } from '../../src/privacy/export.queue.js';
import { ExportService } from '../../src/privacy/export.service.js';
import { PrivacyService } from '../../src/privacy/privacy.service.js';
import JSZip from 'jszip';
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
  const host = `leads-${Date.now()}.example.in`;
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
  return { o, tenantId, bot, visitor };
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
const leadsOf = async (m: Member) =>
  (await m.agent.get('/v1/leads').expect(200)).body.items as Record<string, unknown>[];

describe('privacy requests', () => {
  it('exports the whole workspace as a zip the owner can download once requested', async () => {
    const w = await workspace();
    const token = await w.visitor();
    const convId = await chat(token, 'What are your delivery hours?');
    await lead(token, {
      conversationId: convId,
      name: 'Priya',
      phone: '98765 43210',
      callback: true,
      ...consent(),
    }).expect(201);
    await ctx.app.get(SummaryQueue).drain();

    const admin = await invite(w.o, 'admin');
    await admin.agent.post('/v1/privacy/exports').set('x-csrf-token', admin.csrf).expect(403);

    const list = await w.o.agent.post('/v1/privacy/exports').set('x-csrf-token', w.o.csrf).expect(201);
    await ctx.app.get(ExportQueue).drain();
    const jobs = (await w.o.agent.get('/v1/privacy/exports').expect(200)).body;
    expect(jobs[0]).toMatchObject({ id: list.body[0].id, status: 'ready' });
    expect(jobs[0].counts).toMatchObject({ leads: 1, faq_entries: 1, bots: 1 });
    expect(jobs[0].counts.messages).toBeGreaterThanOrEqual(1);

    const res = await w.o.agent
      .get(`/v1/privacy/exports/${jobs[0].id}/download`)
      .buffer(true)
      .parse((r, cb) => {
        const parts: Buffer[] = [];
        r.on('data', (c: Buffer) => parts.push(c));
        r.on('end', () => cb(null, Buffer.concat(parts)));
      })
      .expect(200);
    expect(res.headers['content-type']).toBe('application/zip');
    const zip = await JSZip.loadAsync(res.body as Buffer);
    const leadsCsv = await zip.file('leads.csv')!.async('string');
    expect(leadsCsv).toContain('+919876543210');
    expect(leadsCsv).not.toMatch(/phone_hash|phone_enc/);
    const msgs = await zip.file('messages.jsonl')!.async('string');
    expect(msgs).toContain('What are your delivery hours?');
    expect(Object.keys(zip.files)).toEqual(
      expect.arrayContaining(['README.txt', 'team.csv', 'workspace.json']),
    );

    // Other workspaces cannot download it.
    const other = await signedInOwner(ctx);
    await other.agent.get(`/v1/privacy/exports/${jobs[0].id}/download`).expect(404);

    // Expired files are removed by maintenance.
    await ctx.owner.pool.query(
      `update export_jobs set expires_at = now() - interval '1 minute' where id=$1`,
      [jobs[0].id],
    );
    expect(await ctx.app.get(ExportService).expire()).toBeGreaterThanOrEqual(1);
    await w.o.agent.get(`/v1/privacy/exports/${jobs[0].id}/download`).expect(404);
  });

  it("erases one person's leads, chats and sessions by phone or email, and records only counts", async () => {
    const w = await workspace();
    const t1 = await w.visitor();
    const c1 = await chat(t1, 'What are your delivery hours?');
    await lead(t1, { conversationId: c1, name: 'Ravi', email: 'Ravi@Example.in', ...consent() }).expect(201);
    const t2 = await w.visitor();
    const c2 = await chat(t2, 'What are your delivery hours?');
    await lead(t2, { conversationId: c2, name: 'Meena', email: 'meena@example.in', ...consent() }).expect(
      201,
    );
    await ctx.app.get(SummaryQueue).drain();

    const sales = await invite(w.o, 'sales');
    await sales.agent
      .post('/v1/privacy/erasures')
      .set('x-csrf-token', sales.csrf)
      .send({ email: 'ravi@example.in', reason: 'Customer asked by email' })
      .expect(403);
    await w.o.agent
      .post('/v1/privacy/erasures')
      .set('x-csrf-token', w.o.csrf)
      .send({ reason: 'Customer asked by email' })
      .expect(422);
    const r = await w.o.agent
      .post('/v1/privacy/erasures')
      .set('x-csrf-token', w.o.csrf)
      .send({ email: 'ravi@example.in', reason: 'Customer asked by email' })
      .expect(200);
    expect(r.body).toEqual({ leads: 1, conversations: 1, visitorSessions: 1 });

    const left = await leadsOf(w.o);
    expect(left.map((l) => l.name)).toEqual(['Meena']);
    const conv = await ctx.owner.pool.query(`select count(*)::int n from messages where conversation_id=$1`, [
      c1,
    ]);
    expect(conv.rows[0].n).toBe(0);
    const hist = (await w.o.agent.get('/v1/privacy/requests').expect(200)).body;
    expect(hist[0]).toMatchObject({ scope: 'person', status: 'completed', result: { leads: 1 } });
    const audit = await ctx.owner.pool.query(
      `select metadata from audit_events where tenant_id=$1 and action='privacy.erased'`,
      [w.tenantId],
    );
    expect(JSON.stringify(audit.rows)).not.toMatch(/ravi/i);
  });

  it('schedules workspace deletion with a cooling-off period, can be cancelled, then purges content but keeps billing records', async () => {
    const w = await workspace();
    const token = await w.visitor();
    const convId = await chat(token, 'What are your delivery hours?');
    await lead(token, { conversationId: convId, name: 'Priya', email: 'p@example.in', ...consent() }).expect(
      201,
    );
    await ctx.app.get(SummaryQueue).drain();
    // A cancelled subscription with a paid invoice: billing records must survive the purge.
    await ctx.owner.pool.query(
      `with s as (insert into subscriptions (tenant_id, plan_id, interval, status, gateway, gateway_mode, amount_paise, cancel_at_period_end)
         values ($1, 'growth', 'monthly', 'active', 'razorpay', 'test', 100000, true) returning id)
       insert into invoices (tenant_id, subscription_id, gateway, gateway_invoice_id, amount_paise, tax_paise, status)
       select $1, id, 'razorpay', 'inv_test_' || $1, 118000, 18000, 'paid' from s`,
      [w.tenantId],
    );
    const name = w.o.me.activeTenant.name as string;

    await w.o.agent
      .post('/v1/privacy/workspace-deletion')
      .set('x-csrf-token', w.o.csrf)
      .send({ confirmName: 'wrong' })
      .expect(422);
    const s = await w.o.agent
      .post('/v1/privacy/workspace-deletion')
      .set('x-csrf-token', w.o.csrf)
      .send({ confirmName: name })
      .expect(201);
    const days = (new Date(s.body.executeAfter).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(ctx.mail.outbox.at(-1)!.subject).toBe('Workspace deletion scheduled');

    // Not due yet: nothing happens.
    await ctx.app.get(PrivacyService).runDuePurges();
    expect((await leadsOf(w.o)).length).toBe(1);

    await w.o.agent.delete('/v1/privacy/workspace-deletion').set('x-csrf-token', w.o.csrf).expect(200);
    await w.o.agent
      .get('/v1/privacy/workspace-deletion')
      .expect(200)
      .expect((r) => expect(r.body).toEqual({}));

    await w.o.agent
      .post('/v1/privacy/workspace-deletion')
      .set('x-csrf-token', w.o.csrf)
      .send({ confirmName: name })
      .expect(201);
    await ctx.owner.pool.query(
      `update deletion_requests set execute_after = now() - interval '1 minute' where tenant_id=$1 and status='scheduled'`,
      [w.tenantId],
    );
    expect(await ctx.app.get(PrivacyService).runDuePurges()).toBeGreaterThanOrEqual(1);

    const q = async (sqlText: string) =>
      (await ctx.owner.pool.query(sqlText, [w.tenantId])).rows[0].n as number;
    expect(await q(`select count(*)::int n from leads where tenant_id=$1`)).toBe(0);
    expect(await q(`select count(*)::int n from messages where tenant_id=$1`)).toBe(0);
    expect(await q(`select count(*)::int n from bots where tenant_id=$1`)).toBe(0);
    expect(await q(`select count(*)::int n from memberships where tenant_id=$1`)).toBe(0);
    expect(
      await q(
        `select count(*)::int n from tenants where id=$1 and deleted_at is not null and status='cancelled'`,
      ),
    ).toBe(1);
    expect(
      await q(`select count(*)::int n from audit_events where tenant_id=$1 and action='workspace.purged'`),
    ).toBe(1);
    expect(await q(`select count(*)::int n from invoices where tenant_id=$1`)).toBe(1);
    expect(await q(`select count(*)::int n from subscriptions where tenant_id=$1`)).toBe(1);

    // The owner no longer has the workspace; the widget is gone.
    const me = await w.o.agent.get('/v1/me').expect(200);
    expect(me.body.activeTenant).toBeNull();
    expect(me.body.tenants).toEqual([]);
    await http()
      .post('/v1/widget/session')
      .set('origin', 'https://nowhere.example')
      .send({ bot: w.bot.publicId, page: { url: 'https://nowhere.example/' } })
      .expect(404);
  });

  it('refuses deletion while a paid subscription is still running', async () => {
    const w = await workspace();
    await ctx.owner.pool.query(
      `insert into subscriptions (tenant_id, plan_id, interval, status, gateway, gateway_mode, amount_paise) values ($1, 'growth', 'monthly', 'active', 'razorpay', 'test', 100000)`,
      [w.tenantId],
    );
    const r = await w.o.agent
      .post('/v1/privacy/workspace-deletion')
      .set('x-csrf-token', w.o.csrf)
      .send({ confirmName: w.o.me.activeTenant.name })
      .expect(409);
    expect(r.body.error.message).toMatch(/Cancel your subscription/);
  });
});
