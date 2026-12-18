import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { Embedder } from '../../src/ai/embeddings.js';
import { EMBEDDER } from '../../src/infra/tokens.js';
import { IngestionQueue } from '../../src/knowledge/ingestion.queue.js';
import { activateTenant, resetRateLimits, setup, signedInOwner, type TestCtx } from '../helpers.js';

/**
 * Test double for an embedding provider: maps words to "concepts" so that paraphrases share a
 * direction (as a real embedding model would) while keyword search cannot match them.
 */
const CONCEPTS: Record<string, number> = {
  delivery: 1,
  deliver: 1,
  arrive: 1,
  arrives: 1,
  doorstep: 1,
  morning: 2,
  '6am': 2,
  early: 2,
  refund: 3,
  money: 3,
  back: 3,
  damaged: 4,
  broken: 4,
  leaking: 4,
};
const embedder: Embedder & { calls: { kind: string; n: number }[] } = {
  provider: 'test',
  model: 'test-embed-1',
  dimensions: 1024,
  calls: [],
  async embed(texts, kind) {
    embedder.calls.push({ kind, n: texts.length });
    return texts.map((t) => {
      const v = new Array<number>(1024).fill(0);
      v[0] = 0.05; // shared small component so every vector is non-zero
      for (const w of t.toLowerCase().match(/[a-z0-9]+/g) ?? []) if (CONCEPTS[w]) v[CONCEPTS[w]!]! += 1;
      return v;
    });
  },
};

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setup({ overrides: [[EMBEDDER, embedder]] });
});
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits());

describe('hybrid retrieval with embeddings', () => {
  it('stores document vectors, finds paraphrases semantically, and ignores unrelated questions', async () => {
    const o = await signedInOwner(ctx);
    await activateTenant(ctx, o.me.activeTenant.id);
    const bot = (
      await o.agent.post('/v1/bots').set('x-csrf-token', o.csrf).send({ name: 'Site' }).expect(201)
    ).body;
    for (const [question, answer] of [
      ['What are your delivery hours?', 'Milk delivery reaches your doorstep between 6am and 9am.'],
      ['Refund policy', 'Damaged pouches are refunded within 48 hours.'],
    ])
      await o.agent
        .post('/v1/knowledge/faqs')
        .set('x-csrf-token', o.csrf)
        .send({ botId: bot.id, question, answer })
        .expect(201);
    await ctx.app.get(IngestionQueue).drain();
    expect(embedder.calls.some((c) => c.kind === 'document')).toBe(true);
    const [stored] = (
      await ctx.owner.db.execute<{ n: number }>(
        sql`select count(*)::int as n from chunks where bot_id = ${bot.id} and embedding is not null and embedding_model = 'test-embed-1'`,
      )
    ).rows;
    expect(stored!.n).toBeGreaterThanOrEqual(1);

    const search = (query: string) =>
      o.agent
        .post('/v1/knowledge/search')
        .set('x-csrf-token', o.csrf)
        .send({ botId: bot.id, query })
        .expect(200);

    // No shared keywords with the FAQ text: only the semantic side can find it.
    const para = await search('When will it arrive early?');
    expect(para.body.results[0].content).toContain('6am');
    expect(para.body.results[0].via).toEqual(['semantic']);

    const both = await search('delivery hours');
    expect(both.body.results[0].via.sort()).toEqual(['keyword', 'semantic']);

    const unrelated = await search('Do you sell bicycles?');
    expect(unrelated.body.results).toHaveLength(0);

    const status = await o.agent.get('/v1/ai/status').expect(200);
    expect(status.body.semanticSearch).toBe(true);
  });
});
