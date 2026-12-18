import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Logger } from '../common/logger.js';
import { CHAT, CHAT_FALLBACK, LOGGER } from '../infra/tokens.js';
import type { ChatEvent, ChatProvider, ChatRequest } from './chat.js';

export class AiUnavailableError extends Error {}

interface Breaker {
  failures: number;
  openUntil: number;
}
const FAIL_THRESHOLD = 3;
const OPEN_MS = 60_000;

/**
 * AI gateway: one place for provider selection, failover and circuit breaking.
 * Failover only happens before the first token is streamed, so a visitor never sees two answers merged.
 */
@Injectable()
export class AiGatewayService {
  private readonly breakers = new Map<string, Breaker>();

  constructor(
    @Optional() @Inject(CHAT) private readonly primary: ChatProvider | null,
    @Optional() @Inject(CHAT_FALLBACK) private readonly fallback: ChatProvider | null,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  get enabled() {
    return !!this.primary;
  }

  private open(p: ChatProvider) {
    const b = this.breakers.get(p.name + p.model);
    return !!b && b.openUntil > Date.now();
  }
  private record(p: ChatProvider, ok: boolean) {
    const key = p.name + p.model;
    const b = this.breakers.get(key) ?? { failures: 0, openUntil: 0 };
    if (ok) b.failures = 0;
    else if (++b.failures >= FAIL_THRESHOLD) {
      b.openUntil = Date.now() + OPEN_MS;
      b.failures = 0;
      this.log.warn({ provider: p.name, model: p.model }, 'ai.circuit_open');
    }
    this.breakers.set(key, b);
  }

  async *stream(req: ChatRequest): AsyncIterable<ChatEvent & { provider?: string }> {
    const chain = [this.primary, this.fallback].filter((p): p is ChatProvider => !!p && !this.open(p));
    if (!this.primary) throw new AiUnavailableError('AI answering is not configured.');
    if (!chain.length) throw new AiUnavailableError('The AI service is temporarily unavailable.');
    let lastErr: unknown;
    for (const p of chain) {
      let started = false;
      try {
        for await (const ev of p.stream(req)) {
          started = true;
          yield ev.type === 'done' ? { ...ev, provider: p.name } : ev;
        }
        this.record(p, true);
        return;
      } catch (e) {
        if (req.signal?.aborted) throw e;
        this.record(p, false);
        lastErr = e;
        this.log.warn(
          { provider: p.name, model: p.model, err: (e as Error).message, started },
          'ai.provider_error',
        );
        if (started) throw new AiUnavailableError('The answer was interrupted. Please try again.');
      }
    }
    throw new AiUnavailableError(
      lastErr ? 'The AI service is temporarily unavailable.' : 'AI answering is not configured.',
    );
  }

  /** Whole-response helper for background jobs (summaries). */
  async complete(req: ChatRequest) {
    let text = '';
    let done: Extract<ChatEvent, { type: 'done' }> | null = null;
    for await (const ev of this.stream(req)) {
      if (ev.type === 'text') text += ev.text;
      else done = ev;
    }
    return { text, done };
  }
}
