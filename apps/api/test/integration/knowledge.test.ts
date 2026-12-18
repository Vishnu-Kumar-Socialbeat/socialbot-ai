import { readFileSync, existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SCANNER } from '../../src/infra/tokens.js';
import { IngestionQueue } from '../../src/knowledge/ingestion.queue.js';
import type { MalwareScanner } from '../../src/knowledge/scanner.js';
import { activateTenant, resetRateLimits, setup, signedInOwner, type TestCtx } from '../helpers.js';

const fixture = (f: string) => readFileSync(resolve(import.meta.dirname, '../fixtures', f));
const EICAR_MARK = 'SOCIALBOT-TEST-MALWARE';

/** Test scanner: flags any payload containing the marker, like clamd flags EICAR. */
const scanner: MalwareScanner = {
  name: 'test',
  async scan(d: Buffer) {
    return d.includes(EICAR_MARK) ? { clean: false, signature: 'Test.Malware' } : { clean: true };
  },
};

let ctx: TestCtx;
let site: Server;
let siteUrl: string;

async function owner() {
  const o = await signedInOwner(ctx);
  await activateTenant(ctx, o.me.activeTenant.id);
  const bot = await o.agent
    .post('/v1/bots')
    .set('x-csrf-token', o.csrf)
    .send({ name: 'Website assistant' })
    .expect(201);
  return { ...o, botId: bot.body.id as string, tenantId: o.me.activeTenant.id as string };
}
const drain = () => ctx.app.get(IngestionQueue).drain();

beforeAll(async () => {
  ctx = await setup({ overrides: [[SCANNER, scanner]] });
  site = createServer((req, res) => {
    const pages: Record<string, string> = {
      '/robots.txt': 'User-agent: *\nDisallow: /private',
      '/': '<html><head><title>Help centre</title></head><body><nav><a href="/shipping">Shipping</a><a href="/private/admin">Admin</a><a href="https://elsewhere.example/x">Other</a></nav><main><h1>Help</h1><p>Our customer care number works from 9am to 6pm Monday to Saturday.</p></main></body></html>',
      '/shipping':
        '<html><head><title>Shipping</title></head><body><main><h2>Shipping</h2><p>Orders above 499 rupees ship free across Tamil Nadu within two days.</p></main></body></html>',
      '/private/admin':
        '<html><body><main><p>Internal admin secret page should never be indexed.</p></main></body></html>',
    };
    const body = pages[req.url ?? ''];
    if (!body) return res.writeHead(404).end();
    res
      .writeHead(200, {
        'content-type': req.url === '/robots.txt' ? 'text/plain' : 'text/html; charset=utf-8',
      })
      .end(body);
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  siteUrl = `http://127.0.0.1:${(site.address() as { port: number }).port}/`;
});
afterAll(async () => {
  site.close();
  await ctx.close();
});
beforeEach(resetRateLimits);

describe('assistants', () => {
  it('requires an active plan and enforces the website limit', async () => {
    const o = await signedInOwner(ctx);
    await o.agent.post('/v1/bots').set('x-csrf-token', o.csrf).send({ name: 'First' }).expect(402);
    await activateTenant(ctx, o.me.activeTenant.id);
    await o.agent.post('/v1/bots').set('x-csrf-token', o.csrf).send({ name: 'First' }).expect(201);
    const r = await o.agent.post('/v1/bots').set('x-csrf-token', o.csrf).send({ name: 'Second' }).expect(402);
    expect(r.body.error.code).toBe('quota_exceeded');
    const list = await o.agent.get('/v1/bots').expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].publicId).toMatch(/^bot_/);
  });
});

describe('knowledge ingestion', () => {
  it('indexes a PDF per page and finds it by keyword with a page citation', async () => {
    const o = await owner();
    const up = await o.agent
      .post('/v1/knowledge/sources/upload')
      .set('x-csrf-token', o.csrf)
      .field('botId', o.botId)
      .attach('file', fixture('sample.pdf'), 'price-list.pdf')
      .expect(202);
    await drain();
    const list = await o.agent.get(`/v1/knowledge/sources?botId=${o.botId}`).expect(200);
    const src = list.body.find((s: { id: string }) => s.id === up.body.id);
    expect(src).toMatchObject({ kind: 'file', status: 'ready', pageCount: 2 });
    expect(src.chunks).toBeGreaterThanOrEqual(2);
    const s = await o.agent
      .post('/v1/knowledge/search')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, query: 'When are refunds for damaged pouches processed?' })
      .expect(200);
    expect(s.body.results[0].content).toContain('48 hours');
    expect(s.body.results[0].page).toBe(2);
    expect(s.body.results[0].via).toContain('keyword');
  });

  it('indexes DOCX and Markdown (including Tamil text)', async () => {
    const o = await owner();
    await o.agent
      .post('/v1/knowledge/sources/upload')
      .set('x-csrf-token', o.csrf)
      .field('botId', o.botId)
      .attach('file', fixture('sample.docx'), 'dealers.docx')
      .expect(202);
    await o.agent
      .post('/v1/knowledge/sources/upload')
      .set('x-csrf-token', o.csrf)
      .field('botId', o.botId)
      .attach(
        'file',
        Buffer.from('# டெலிவரி\n\nகாலை 6 மணி முதல் 9 மணி வரை பால் டெலிவரி செய்யப்படும்.'),
        'tamil.md',
      )
      .expect(202);
    await drain();
    const d = await o.agent
      .post('/v1/knowledge/search')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, query: 'wholesale pricing Coimbatore' })
      .expect(200);
    expect(d.body.results[0].content).toContain('Coimbatore');
    const t = await o.agent
      .post('/v1/knowledge/search')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, query: 'பால் டெலிவரி' })
      .expect(200);
    expect(t.body.results[0].content).toContain('டெலிவரி');
  });

  it('rejects unsupported files by content and quarantines malware', async () => {
    const o = await owner();
    const bad = await o.agent
      .post('/v1/knowledge/sources/upload')
      .set('x-csrf-token', o.csrf)
      .field('botId', o.botId)
      .attach('file', Buffer.from('MZ\x90\x00\x03\x00binary'), 'notes.md')
      .expect(422);
    expect(bad.body.error.message).toMatch(/Unsupported file/);
    const up = await o.agent
      .post('/v1/knowledge/sources/upload')
      .set('x-csrf-token', o.csrf)
      .field('botId', o.botId)
      .attach('file', Buffer.from(`hello ${EICAR_MARK}`), 'readme.txt')
      .expect(202);
    await drain();
    const det = await o.agent.get(`/v1/knowledge/sources/${up.body.id}`).expect(200);
    expect(det.body.source.status).toBe('failed');
    expect(det.body.versions[0].error).toMatch(/malware scanner/);
    expect(existsSync(`/tmp/socialbot-test-storage/quarantine/${o.tenantId}/${up.body.id}/v1`)).toBe(false);
    expect(existsSync(`/tmp/socialbot-test-storage/clean/${o.tenantId}/${up.body.id}/v1`)).toBe(false);
  });

  it('crawls a site within scope, respects robots.txt, ignores other hosts', async () => {
    const o = await owner();
    const r = await o.agent
      .post('/v1/knowledge/sources/url')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, url: siteUrl, maxPages: 10 })
      .expect(202);
    await drain();
    const det = await o.agent.get(`/v1/knowledge/sources/${r.body.id}`).expect(200);
    expect(det.body.source.status).toBe('ready');
    expect(det.body.extractedText).toContain('customer care number');
    expect(det.body.extractedText).toContain('ship free across Tamil Nadu');
    expect(det.body.extractedText).not.toContain('Internal admin secret');
    const s = await o.agent
      .post('/v1/knowledge/search')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, query: 'free shipping Tamil Nadu' })
      .expect(200);
    expect(s.body.results[0].url).toBe(`${siteUrl}shipping`);
  });

  it('edits extracted text, re-indexes, and stops answering from deleted sources', async () => {
    const o = await owner();
    const up = await o.agent
      .post('/v1/knowledge/sources/upload')
      .set('x-csrf-token', o.csrf)
      .field('botId', o.botId)
      .attach('file', Buffer.from('Store opens at 8am near Anna Nagar tower.'), 'store.txt')
      .expect(202);
    await drain();
    await o.agent
      .patch(`/v1/knowledge/sources/${up.body.id}/text`)
      .set('x-csrf-token', o.csrf)
      .send({ text: 'Store opens at 10am near Velachery station.' })
      .expect(202);
    await drain();
    const s1 = await o.agent
      .post('/v1/knowledge/search')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, query: 'store opens Velachery Anna Nagar' })
      .expect(200);
    expect(s1.body.results).toHaveLength(1);
    expect(s1.body.results[0].content).toContain('Velachery');
    expect(s1.body.results[0].content).not.toContain('Anna Nagar');
    await o.agent.delete(`/v1/knowledge/sources/${up.body.id}`).set('x-csrf-token', o.csrf).expect(200);
    const s2 = await o.agent
      .post('/v1/knowledge/search')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, query: 'store opens Velachery' })
      .expect(200);
    expect(s2.body.results).toHaveLength(0);
    expect(existsSync(`/tmp/socialbot-test-storage/clean/${o.tenantId}/${up.body.id}/v1`)).toBe(false);
    await o.agent.get(`/v1/knowledge/sources/${up.body.id}`).expect(404);
  });

  it('manages FAQs: create, update, delete re-index the assistant immediately', async () => {
    const o = await owner();
    const f = await o.agent
      .post('/v1/knowledge/faqs')
      .set('x-csrf-token', o.csrf)
      .send({
        botId: o.botId,
        question: 'Do you sell A2 milk?',
        answer: 'Yes, A2 milk is available in 500 ml pouches.',
      })
      .expect(201);
    await drain();
    let s = await o.agent
      .post('/v1/knowledge/search')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, query: 'A2 milk pouches' })
      .expect(200);
    expect(s.body.results[0].content).toContain('500 ml');
    await o.agent
      .patch(`/v1/knowledge/faqs/${f.body.id}`)
      .set('x-csrf-token', o.csrf)
      .send({
        botId: o.botId,
        question: 'Do you sell A2 milk?',
        answer: 'Yes, A2 milk comes in 1 litre bottles.',
      })
      .expect(200);
    await drain();
    s = await o.agent
      .post('/v1/knowledge/search')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, query: 'A2 milk' })
      .expect(200);
    expect(s.body.results[0].content).toContain('1 litre');
    expect(s.body.results.some((r: { content: string }) => r.content.includes('500 ml'))).toBe(false);
    await o.agent.delete(`/v1/knowledge/faqs/${f.body.id}`).set('x-csrf-token', o.csrf).expect(200);
    await drain();
    s = await o.agent
      .post('/v1/knowledge/search')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, query: 'A2 milk' })
      .expect(200);
    expect(s.body.results).toHaveLength(0);
  });
});

describe('knowledge isolation, limits and SSRF', () => {
  it('another tenant cannot list, read, search or delete', async () => {
    const a = await owner();
    const up = await a.agent
      .post('/v1/knowledge/sources/upload')
      .set('x-csrf-token', a.csrf)
      .field('botId', a.botId)
      .attach('file', Buffer.from('Tenant A confidential pricing for Kerala distributors.'), 'a.txt')
      .expect(202);
    await drain();
    const b = await owner();
    await b.agent.get(`/v1/knowledge/sources?botId=${a.botId}`).expect(404);
    await b.agent.get(`/v1/knowledge/sources/${up.body.id}`).expect(404);
    await b.agent
      .post('/v1/knowledge/search')
      .set('x-csrf-token', b.csrf)
      .send({ botId: a.botId, query: 'Kerala distributors' })
      .expect(404);
    await b.agent.delete(`/v1/knowledge/sources/${up.body.id}`).set('x-csrf-token', b.csrf).expect(404);
    const own = await b.agent
      .post('/v1/knowledge/search')
      .set('x-csrf-token', b.csrf)
      .send({ botId: b.botId, query: 'Kerala distributors' })
      .expect(200);
    expect(own.body.results).toHaveLength(0);
  });

  it('enforces storage quota and plan requirement', async () => {
    const o = await owner();
    await ctx.owner.pool.query(
      `update tenant_entitlements set limit_value = 100 where tenant_id = $1 and key = 'storage_bytes'`,
      [o.tenantId],
    );
    const r = await o.agent
      .post('/v1/knowledge/sources/upload')
      .set('x-csrf-token', o.csrf)
      .field('botId', o.botId)
      .attach('file', Buffer.from('x'.repeat(200)), 'big.txt')
      .expect(402);
    expect(r.body.error.code).toBe('quota_exceeded');
    await ctx.owner.pool.query(`update tenants set status = 'suspended' where id = $1`, [o.tenantId]);
    const s = await o.agent
      .post('/v1/knowledge/faqs')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, question: 'Open?', answer: 'Yes' })
      .expect(402);
    expect(s.body.error.message).toMatch(/read-only/);
  });

  it('refuses private and metadata addresses even when given as URLs', async () => {
    const o = await owner();
    // The test env allows private hosts for the local fixture site, so check the guard directly with it off.
    const { assertFetchableUrl } = await import('../../src/knowledge/ssrf.js');
    expect(() => assertFetchableUrl('http://169.254.169.254/latest/meta-data/')).toThrow();
    const r = await o.agent
      .post('/v1/knowledge/sources/url')
      .set('x-csrf-token', o.csrf)
      .send({ botId: o.botId, url: 'file:///etc/passwd' })
      .expect(422);
    expect(r.body.error.message).toMatch(/http and https/);
  });
});
