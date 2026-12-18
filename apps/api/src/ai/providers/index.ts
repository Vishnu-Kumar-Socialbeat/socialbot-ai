import type { ApiEnv } from '@socialbot/config';
import type { Embedder } from '../embeddings.js';

/** Provider adapters are added with the AI gateway slice. Until then embeddings are disabled. */
export function createEmbedder(env: ApiEnv): Embedder | null {
  if (env.AI_EMBEDDING_PROVIDER === 'disabled') return null;
  throw new Error(`Embedding provider ${env.AI_EMBEDDING_PROVIDER} is not implemented yet`);
}
