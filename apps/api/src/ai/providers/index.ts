import type { ApiEnv } from '@socialbot/config';
import type { ChatProvider } from '../chat.js';
import type { Embedder } from '../embeddings.js';
import { AnthropicChat } from './anthropic.js';

/**
 * Provider factory. Implemented: Anthropic chat. OpenAI/Gemini chat and all embedding providers are
 * selectable in config but not built yet: startup fails loudly rather than silently degrading.
 */
function chat(env: ApiEnv, provider: string, model: string | undefined): ChatProvider | null {
  if (provider === 'disabled' || provider === 'none') return null;
  if (provider === 'anthropic')
    return new AnthropicChat(env.ANTHROPIC_API_KEY!, model!, env.AI_CHAT_EFFORT, env.AI_REQUEST_TIMEOUT_MS);
  throw new Error(`Chat provider "${provider}" is not implemented yet. Supported: anthropic.`);
}

export const createChat = (env: ApiEnv) => chat(env, env.AI_CHAT_PROVIDER, env.AI_CHAT_MODEL);
export const createFallbackChat = (env: ApiEnv) =>
  chat(env, env.AI_CHAT_FALLBACK_PROVIDER, env.AI_CHAT_FALLBACK_MODEL);

export function createEmbedder(env: ApiEnv): Embedder | null {
  if (env.AI_EMBEDDING_PROVIDER === 'disabled') return null;
  throw new Error(
    `Embedding provider "${env.AI_EMBEDDING_PROVIDER}" is not implemented yet. Keyword search works without it.`,
  );
}
