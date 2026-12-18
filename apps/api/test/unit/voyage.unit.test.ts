import { describe, expect, it } from 'vitest';
import { VoyageEmbedder } from '../../src/ai/providers/voyage.js';

const vec = (seed: number) => Array.from({ length: 4 }, (_, i) => seed + i / 10);

describe('Voyage embeddings adapter', () => {
  it('sends the documented request shape and returns vectors in input order', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const e = new VoyageEmbedder('vk-test', 'voyage-4', 4, 5000, async (url, init) => {
      calls.push({ url, init });
      return new Response(
        JSON.stringify({
          object: 'list',
          data: [
            { object: 'embedding', embedding: vec(2), index: 1 },
            { object: 'embedding', embedding: vec(1), index: 0 },
          ],
          model: 'voyage-4',
          usage: { total_tokens: 8 },
        }),
        { status: 200 },
      );
    });
    expect(await e.embed(['a', 'b'], 'query')).toEqual([vec(1), vec(2)]);
    expect(calls[0]!.url).toBe('https://api.voyageai.com/v1/embeddings');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer vk-test');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      model: 'voyage-4',
      input: ['a', 'b'],
      input_type: 'query',
      output_dimension: 4,
      truncation: true,
    });
  });

  it('retries rate limits, fails fast on bad requests and on wrong dimensions', async () => {
    let n = 0;
    const flaky = new VoyageEmbedder('k', 'voyage-4', 4, 5000, async () =>
      ++n === 1
        ? new Response('slow down', { status: 429 })
        : new Response(JSON.stringify({ data: [{ embedding: vec(1), index: 0 }] }), { status: 200 }),
    );
    expect(await flaky.embed(['a'], 'document')).toEqual([vec(1)]);
    expect(n).toBe(2);

    let m = 0;
    const bad = new VoyageEmbedder('k', 'voyage-4', 4, 5000, async () => {
      m++;
      return new Response('{}', { status: 400 });
    });
    await expect(bad.embed(['a'], 'document')).rejects.toThrow(/HTTP 400/);
    expect(m).toBe(1);

    const wrong = new VoyageEmbedder(
      'k',
      'voyage-4',
      4,
      5000,
      async () => new Response(JSON.stringify({ data: [{ embedding: [1, 2], index: 0 }] }), { status: 200 }),
    );
    await expect(wrong.embed(['a'], 'document')).rejects.toThrow(/unexpected shape/);
  });
});
