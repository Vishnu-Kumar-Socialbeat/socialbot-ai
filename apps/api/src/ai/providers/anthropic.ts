import Anthropic from '@anthropic-ai/sdk';
import type { ChatEvent, ChatProvider, ChatRequest } from '../chat.js';

/** Models where the API supports the server-side refusal fallback (`fallbacks: "default"`). */
const FALLBACK_MODELS = /^claude-(fable-5|opus-5|sonnet-5-5)/;

export class AnthropicChat implements ChatProvider {
  readonly name = 'anthropic';
  private readonly client: Anthropic;
  constructor(
    apiKey: string,
    readonly model: string,
    private readonly effort: 'low' | 'medium' | 'high',
    timeoutMs: number,
    fetchImpl?: typeof fetch,
  ) {
    // maxRetries 1: the gateway has its own provider fallback and circuit breaker.
    this.client = new Anthropic({
      apiKey,
      timeout: timeoutMs,
      maxRetries: 1,
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
  }

  async *stream(req: ChatRequest): AsyncIterable<ChatEvent> {
    const useFallback = FALLBACK_MODELS.test(this.model);
    const stream = this.client.beta.messages.stream(
      {
        model: this.model,
        max_tokens: req.maxTokens,
        system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
        messages: req.messages,
        output_config: { effort: this.effort },
        ...(useFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      },
      { signal: req.signal },
    );
    for await (const ev of stream) {
      if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta')
        yield { type: 'text', text: ev.delta.text };
    }
    const final = await stream.finalMessage();
    yield {
      type: 'done',
      stopReason:
        final.stop_reason === 'refusal'
          ? 'refusal'
          : final.stop_reason === 'max_tokens'
            ? 'max_tokens'
            : 'end',
      inputTokens:
        final.usage.input_tokens +
        (final.usage.cache_read_input_tokens ?? 0) +
        (final.usage.cache_creation_input_tokens ?? 0),
      outputTokens: final.usage.output_tokens,
      model: final.model,
    };
  }
}
