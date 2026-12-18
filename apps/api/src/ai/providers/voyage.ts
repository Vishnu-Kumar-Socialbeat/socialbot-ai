import type { Embedder } from '../embeddings.js';

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const ENDPOINT = 'https://api.voyageai.com/v1/embeddings';
/** Voyage accepts up to 1,000 inputs per request (docs.voyageai.com/reference/embeddings-api). */
const MAX_INPUTS = 1000;

/**
 * Voyage AI embeddings over HTTPS (no official Node SDK dependency needed).
 * `input_type` is `document` for indexing and `query` for search, as Voyage recommends for retrieval.
 */
export class VoyageEmbedder implements Embedder {
  readonly provider = 'voyage';
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    readonly dimensions: number,
    private readonly timeoutMs = 30_000,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async embed(texts: string[], kind: 'document' | 'query'): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += MAX_INPUTS)
      out.push(...(await this.call(texts.slice(i, i + MAX_INPUTS), kind)));
    return out;
  }

  private async call(input: string[], kind: 'document' | 'query'): Promise<number[][]> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      let res: Response;
      try {
        res = await this.fetchImpl(ENDPOINT, {
          method: 'POST',
          headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: this.model,
            input,
            input_type: kind,
            output_dimension: this.dimensions,
            truncation: true,
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (e) {
        lastError = e;
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`Voyage embeddings HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) throw new Error(`Voyage embeddings rejected the request (HTTP ${res.status})`);
      const body = (await res.json()) as { data?: { embedding: number[]; index: number }[] };
      const data = [...(body.data ?? [])].sort((a, b) => a.index - b.index);
      if (data.length !== input.length || data.some((d) => d.embedding.length !== this.dimensions))
        throw new Error('Voyage embeddings returned an unexpected shape');
      return data.map((d) => d.embedding);
    }
    throw lastError instanceof Error ? lastError : new Error('Voyage embeddings failed');
  }
}
