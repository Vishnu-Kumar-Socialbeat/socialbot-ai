// Load test for the visitor path: start a widget session, ask a question (streamed answer), read the transcript.
//
// Run against a LOCAL or STAGING API only, never production. Uses throwaway workspaces it creates itself.
// The API must trust one proxy hop (TRUST_PROXY=1) so each simulated visitor can carry its own IP in
// X-Forwarded-For; otherwise the per-IP limits (by design) cap the test at one visitor.
//
//   LOAD_API=http://localhost:4001 LOAD_OWNER_DB_URL=postgres://... LOAD_MAILPIT=http://localhost:8025 \
//   LOAD_BOTS=5 LOAD_CONCURRENCY=40 LOAD_SECONDS=60 node tests/e2e/load/widget-load.mjs
//
// Each bot is capped at 600 visitor messages per minute (widget.controller.ts), so spread load over bots.
import pg from 'pg';
import { writeFileSync } from 'node:fs';

const API = process.env.LOAD_API ?? 'http://localhost:4001';
const OWNER_DB =
  process.env.LOAD_OWNER_DB_URL ?? 'postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot';
const MAILPIT = process.env.LOAD_MAILPIT ?? 'http://localhost:8025';
const BOTS = Number(process.env.LOAD_BOTS ?? 5);
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY ?? 40);
const SECONDS = Number(process.env.LOAD_SECONDS ?? 60);
const OUT = process.env.LOAD_OUT;
const WIDGET_ORIGIN = process.env.LOAD_WIDGET_ORIGIN ?? 'http://localhost:4100';
const HOST = 'load.socialbot.test';
const ORIGIN = `https://${HOST}`;

if (/socialbot\.(ai|in|com)|prod/i.test(API)) throw new Error(`Refusing to load-test ${API}`);

// ---------------------------------------------------------------- setup
let setupSeq = 0;
class Session {
  cookies = new Map();
  ip = `172.16.${(setupSeq >> 8) & 255}.${setupSeq++ & 255}`; // distinct IP so sign-up limits do not stop setup
  csrf = '';
  async req(method, path, body) {
    const headers = {
      'content-type': 'application/json',
      'x-forwarded-for': this.ip,
      cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    };
    if (this.csrf && method !== 'GET') headers['x-csrf-token'] = this.csrf;
    const r = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      this.cookies.set(kv.slice(0, i), kv.slice(i + 1));
    }
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  }
}

async function verifyLink(email) {
  for (let i = 0; i < 40; i++) {
    const list = await (
      await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)
    ).json();
    const id = list.messages?.[0]?.ID;
    if (id) {
      const m = await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json();
      const link = (m.Text + m.HTML).match(/https?:\/\/[^\s"'<>]*\/verify-email[^\s"'<>]*/);
      if (link) return new URL(link[0].replace(/&amp;/g, '&')).searchParams.get('token');
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no verification mail for ${email}`);
}

async function makeBot(db, n) {
  const stamp = `${Date.now()}-${n}`;
  const email = `load+${stamp}@load.socialbot.test`;
  const s = new Session();
  await s.req('POST', '/v1/auth/register', {
    name: 'Load Test',
    email,
    password: `Load-pass-${stamp}!`,
    companyName: `Load Test ${stamp}`,
    website: 'https://load.socialbot.test',
    industry: 'Other',
    acceptTerms: true,
  });
  await s.req('POST', '/v1/auth/verify-email', { token: await verifyLink(email) });
  const me = await s.req('GET', '/v1/me');
  s.csrf = me.csrfToken;
  const tenantId = me.activeTenant.id;
  await db.query(`update tenants set status='active' where id=$1`, [tenantId]);
  await db.query(
    `insert into tenant_entitlements (tenant_id, key, limit_value, enabled)
     select $1, key, case when key='ai_sessions' then 100000000 else limit_value end, enabled
     from plan_entitlements where plan_id='starter'
     on conflict (tenant_id, key) do update set limit_value=excluded.limit_value, enabled=excluded.enabled`,
    [tenantId],
  );
  const bot = await s.req('POST', '/v1/bots', { name: `Load bot ${n}` });
  await s.req('POST', '/v1/knowledge/faqs', {
    botId: bot.id,
    question: 'What are your delivery hours?',
    answer: 'Deliveries run 6am to 9am every day.',
  });
  const dom = await s.req('POST', '/v1/domains', { botId: bot.id, hostname: HOST });
  await db.query(`update domains set status='verified', verified_at=now() where id=$1`, [dom.id]);
  await s.req('POST', `/v1/bots/${bot.id}/publish`);
  return { publicId: bot.publicId, tenantId };
}

// ---------------------------------------------------------------- traffic
const stats = {};
const record = (step, ms, status) => {
  const s = (stats[step] ??= { ms: [], status: {} });
  s.ms.push(ms);
  s.status[status] = (s.status[status] ?? 0) + 1;
};
async function timed(step, fn) {
  const t = performance.now();
  try {
    const status = await fn();
    record(step, performance.now() - t, status);
    return status;
  } catch (e) {
    record(step, performance.now() - t, `error:${e.cause?.code ?? e.message}`);
    return 0;
  }
}

let ipSeq = 0;
async function visitor(bots, deadline) {
  while (performance.now() < deadline) {
    const ip = `10.${(ipSeq >> 16) & 255}.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;
    const bot = bots[ipSeq % bots.length];
    const base = { 'content-type': 'application/json', origin: ORIGIN, 'x-forwarded-for': ip };
    let token;
    const st = await timed('session', async () => {
      const r = await fetch(`${API}/v1/widget/session`, {
        method: 'POST',
        headers: base,
        body: JSON.stringify({ bot: bot.publicId }),
      });
      const body = await r.json().catch(() => ({}));
      token = body.token;
      return r.status;
    });
    if (st !== 200 && st !== 201) continue;
    const auth = { ...base, origin: WIDGET_ORIGIN, authorization: `Bearer ${token}` };
    let conversationId;
    await timed('message (full streamed answer)', async () => {
      const r = await fetch(`${API}/v1/widget/messages`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          clientId: `load${ipSeq}x${Math.random().toString(36).slice(2, 10)}`,
          message: 'What are your delivery hours?',
        }),
      });
      const text = await r.text();
      conversationId = text.match(/"conversationId":"([0-9a-f-]{36})"/)?.[1];
      return r.ok && !/event: error/.test(text)
        ? r.status
        : `${r.status}${/event: error/.test(text) ? ' stream-error' : ''}`;
    });
    if (conversationId)
      await timed('read transcript', async () => {
        const r = await fetch(`${API}/v1/widget/conversations/${conversationId}/messages`, { headers: auth });
        await r.arrayBuffer();
        return r.status;
      });
  }
}

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;

const db = new pg.Client({ connectionString: OWNER_DB });
await db.connect();
const bots = [];
for (let i = 0; i < BOTS; i++) bots.push(await makeBot(db, i));
await db.end();
console.warn(
  `setup: ${bots.length} published bots; running ${CONCURRENCY} visitors for ${SECONDS}s against ${API}`,
);

const started = performance.now();
const deadline = started + SECONDS * 1000;
await Promise.all(Array.from({ length: CONCURRENCY }, () => visitor(bots, deadline)));
const elapsed = (performance.now() - started) / 1000;

const summary = { api: API, bots: BOTS, concurrency: CONCURRENCY, seconds: Math.round(elapsed), steps: {} };
for (const [step, s] of Object.entries(stats)) {
  const sorted = s.ms.sort((a, b) => a - b);
  summary.steps[step] = {
    count: sorted.length,
    perSecond: +(sorted.length / elapsed).toFixed(1),
    p50ms: Math.round(pct(sorted, 50)),
    p95ms: Math.round(pct(sorted, 95)),
    p99ms: Math.round(pct(sorted, 99)),
    status: s.status,
  };
}
console.log(JSON.stringify(summary, null, 2));
if (OUT) writeFileSync(OUT, JSON.stringify(summary, null, 2));
