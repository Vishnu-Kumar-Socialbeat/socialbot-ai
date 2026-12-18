/**
 * Route-level security sweep (M5d). Every route the app registers is discovered at runtime, so a new
 * endpoint is covered automatically:
 *  - the set of public (no session) routes must equal the reviewed allowlist below;
 *  - every other route refuses anonymous callers;
 *  - every state-changing route refuses a signed-in caller without the CSRF token, or from a foreign origin;
 *  - platform routes refuse workspace users;
 *  - a second workspace cannot read or change the first workspace's records by id.
 */
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner, ModulesContainer } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUTH_KEY } from '../../src/auth/auth.guard.js';
import { activateTenant, resetRateLimits, setup, signedInOwner, type TestCtx } from '../helpers.js';

interface Route {
  method: string;
  path: string;
  isPublic: boolean;
  platform: boolean;
}

/** Reviewed list of routes that work without a session. Adding one here is a security review decision. */
const PUBLIC_ROUTES = [
  // account entry points (rate limited, never reveal whether an email exists)
  'POST /v1/auth/forgot-password',
  'POST /v1/auth/login',
  'POST /v1/auth/register',
  'POST /v1/auth/resend-verification',
  'POST /v1/auth/reset-password',
  'POST /v1/auth/verify-email',
  'POST /v1/invitations/accept',
  // probes and the public price list
  'GET /v1/health/live',
  'GET /v1/health/ready',
  'GET /v1/plans',
  // signed by the payment gateway (HMAC checked in the handler)
  'POST /v1/webhooks/payments',
  // widget: config/session check the bot's verified domains; logo images are public by design;
  // everything else needs the signed visitor token (checked below)
  'GET /v1/widget/assets/:bot/:id',
  'GET /v1/widget/config',
  'POST /v1/widget/session',
  'POST /v1/widget/context',
  'GET /v1/widget/conversations/:id/events',
  'GET /v1/widget/conversations/:id/messages',
  'GET /v1/widget/dealers',
  'POST /v1/widget/handoff',
  'POST /v1/widget/lead',
  'POST /v1/widget/messages',
  'POST /v1/widget/typing',
].sort();

/** Public widget routes that must still refuse a caller without a visitor token. */
const WIDGET_TOKEN_ROUTES = PUBLIC_ROUTES.filter(
  (r) => r.includes('/widget/') && !/(assets|config|session)/.test(r),
);

let ctx: TestCtx;
let routes: Route[];

function discover(): Route[] {
  const discovery = new DiscoveryService(ctx.app.get(ModulesContainer));
  const scanner = new MetadataScanner();
  const out: Route[] = [];
  for (const wrapper of discovery.getControllers()) {
    const { instance, metatype } = wrapper;
    if (!instance || !metatype) continue;
    const base = String(Reflect.getMetadata(PATH_METADATA, metatype) ?? '');
    const proto = Object.getPrototypeOf(instance) as Record<string, unknown>;
    for (const name of scanner.getAllMethodNames(proto)) {
      const handler = proto[name] as object;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (method === undefined) continue;
      const sub = Reflect.getMetadata(PATH_METADATA, handler) as string | string[];
      for (const p of Array.isArray(sub) ? sub : [sub]) {
        const path = ('/v1/' + [base, p].filter((x) => x && x !== '/').join('/')).replace(/\/+/g, '/');
        const meta =
          (Reflect.getMetadata(AUTH_KEY, handler) as { platform?: unknown } | undefined) ??
          (Reflect.getMetadata(AUTH_KEY, metatype) as { platform?: unknown } | undefined);
        out.push({ method: RequestMethod[method]!, path, isPublic: !meta, platform: !!meta?.platform });
      }
    }
  }
  return out.sort((a, b) => (a.path + a.method).localeCompare(b.path + b.method));
}

const ZERO = '00000000-0000-4000-8000-000000000000';
const concrete = (path: string, id = ZERO) => path.replace(/:[A-Za-z]+/g, id);
const call = (
  agent: ReturnType<typeof request.agent> | ReturnType<typeof request>,
  r: Route,
  id?: string,
) => {
  const url = concrete(r.path, id);
  switch (r.method) {
    case 'GET':
      return agent.get(url);
    case 'POST':
      return agent.post(url).send({});
    case 'PATCH':
      return agent.patch(url).send({});
    case 'PUT':
      return agent.put(url).send({});
    case 'DELETE':
      return agent.delete(url);
    default:
      throw new Error(`unhandled method ${r.method}`);
  }
};

beforeAll(async () => {
  ctx = await setup({ payments: null });
  routes = discover();
});
afterAll(() => ctx?.close());

const key = (r: Route) => `${r.method} ${r.path}`;

describe('route security sweep', () => {
  it('only reviewed routes are public', () => {
    expect(routes.length).toBeGreaterThan(50);
    expect(
      routes
        .filter((r) => r.isPublic)
        .map(key)
        .sort(),
    ).toEqual(PUBLIC_ROUTES);
  });

  it('every other route refuses anonymous callers', async () => {
    await resetRateLimits();
    const server = ctx.app.getHttpServer();
    const failures: string[] = [];
    for (const r of routes.filter((x) => !x.isPublic)) {
      const res = await call(request(server), r);
      if (res.status !== 401) failures.push(`${key(r)} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  it('widget routes refuse callers without a visitor token', async () => {
    const server = ctx.app.getHttpServer();
    const failures: string[] = [];
    for (const k of WIDGET_TOKEN_ROUTES) {
      const [method, path] = k.split(' ') as [string, string];
      const res = await call(request(server), { method, path, isPublic: true, platform: false });
      if (res.status !== 401) failures.push(`${k} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  it('state-changing routes refuse a missing CSRF token and a foreign origin', async () => {
    await resetRateLimits();
    const { agent, csrf } = await signedInOwner(ctx);
    const failures: string[] = [];
    for (const r of routes.filter((x) => !x.isPublic && x.method !== 'GET')) {
      const noToken = await call(agent, r);
      if (noToken.status !== 403 || noToken.body?.error?.code !== 'csrf_failed')
        failures.push(`${key(r)} without token -> ${noToken.status} ${noToken.body?.error?.code}`);
      const foreign = await call(agent, r).set('x-csrf-token', csrf).set('origin', 'https://evil.example');
      if (foreign.status !== 403 || foreign.body?.error?.code !== 'csrf_failed')
        failures.push(`${key(r)} foreign origin -> ${foreign.status} ${foreign.body?.error?.code}`);
    }
    expect(failures).toEqual([]);
  });

  it('platform routes refuse workspace users', async () => {
    await resetRateLimits();
    const { agent, csrf } = await signedInOwner(ctx);
    const failures: string[] = [];
    const platform = routes.filter((x) => x.platform);
    expect(platform.length).toBeGreaterThan(3);
    for (const r of platform) {
      const res = await call(agent, r).set('x-csrf-token', csrf);
      if (res.status !== 403) failures.push(`${key(r)} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  it("a second workspace cannot reach the first workspace's records by id", async () => {
    await resetRateLimits();
    const a = await signedInOwner(ctx);
    await activateTenant(ctx, a.me.activeTenant.id);
    const bot = await a.agent.post('/v1/bots').set('x-csrf-token', a.csrf).send({ name: 'Tenant A bot' });
    expect(bot.status).toBe(201);
    const botId = bot.body.id as string;
    const canned = await a.agent
      .post('/v1/canned-replies')
      .set('x-csrf-token', a.csrf)
      .send({ shortcut: 'hello', body: 'Hello from A' });
    expect(canned.status).toBe(201);
    const ids = [botId, canned.body.id as string];

    const b = await signedInOwner(ctx);
    await activateTenant(ctx, b.me.activeTenant.id);
    const failures: string[] = [];
    // Every tenant-scoped route with an id in its path, called by B with each of A's ids in every id slot.
    for (const r of routes.filter((x) => !x.isPublic && !x.platform && x.path.includes('/:')))
      for (const id of ids) {
        const res = await call(b.agent, r, id).set('x-csrf-token', b.csrf);
        if (res.status < 400) failures.push(`${key(r)} with ${id} -> ${res.status}`);
      }
    expect(failures).toEqual([]);
    // A still sees its bot, unchanged.
    const still = await a.agent.get('/v1/bots').expect(200);
    expect(JSON.stringify(still.body)).toContain('Tenant A bot');
    const replies = await a.agent.get('/v1/canned-replies').expect(200);
    expect(JSON.stringify(replies.body)).toContain('Hello from A');
  });

  it('sends hardening headers and never leaks internals in errors', async () => {
    const server = ctx.app.getHttpServer();
    const res = await request(server).get('/v1/health/live').expect(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['strict-transport-security']).toBeDefined();

    const bad = await request(server)
      .post('/v1/auth/login')
      .set('content-type', 'application/json')
      .send('{"email": "x@example.test", "password": ')
      .expect(400);
    expect(JSON.stringify(bad.body)).not.toMatch(/at \w+ \(|node_modules|SyntaxError|stack/i);

    const missing = await request(server).get('/v1/does-not-exist').expect(404);
    expect(JSON.stringify(missing.body)).not.toMatch(/node_modules|stack/i);

    const big = await request(server)
      .post('/v1/auth/login')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ email: 'x@example.test', password: 'a'.repeat(300 * 1024) }));
    expect(big.status).toBe(413);
  });
});
