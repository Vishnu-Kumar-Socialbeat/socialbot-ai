/** Embedding adapter. Provider implementations live in ai/providers/*. `null` when embeddings are disabled. */
export interface Embedder {
  readonly provider: string;
  readonly model: string;
  readonly dimensions: number;
  /** `document` for indexing, `query` for search; providers that distinguish the two use it. */
  embed(texts: string[], kind: 'document' | 'query'): Promise<number[][]>;
}
