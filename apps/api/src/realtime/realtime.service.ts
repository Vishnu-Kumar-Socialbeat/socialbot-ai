import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { Logger } from '../common/logger.js';
import { LOGGER, REDIS } from '../infra/tokens.js';

/**
 * Change notifications over Redis pub/sub, fanned out in-process to open SSE streams.
 * Events carry ids and sequence numbers only; clients re-read through the normal authorised
 * endpoints, so a notification can never leak content to someone who may not read it.
 */
export type InboxEvent =
  { type: 'conversation'; id: string } | { type: 'typing'; id: string } | { type: 'presence' };
export type VisitorEvent =
  { type: 'message'; seq: number } | { type: 'state'; state: string } | { type: 'typing'; on: boolean };

export const inboxChannel = (tenantId: string) => `rt:t:${tenantId}`;
export const visitorChannel = (conversationId: string) => `rt:c:${conversationId}`;

type Listener = (data: unknown) => void;

@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private readonly sub: Redis;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(LOGGER) private readonly log: Logger,
  ) {
    this.sub = redis.duplicate();
    this.sub.on('message', (channel: string, raw: string) => {
      const set = this.listeners.get(channel);
      if (!set) return;
      let data: unknown;
      try {
        data = JSON.parse(raw);
      } catch {
        return;
      }
      for (const fn of set) {
        try {
          fn(data);
        } catch (e) {
          this.log.warn({ err: e }, 'realtime.listener_failed');
        }
      }
    });
  }

  async onModuleDestroy() {
    this.sub.disconnect();
  }

  async subscribe(channel: string, fn: Listener): Promise<() => void> {
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
      await this.sub.subscribe(channel);
    }
    set.add(fn);
    return () => {
      const s = this.listeners.get(channel);
      if (!s) return;
      s.delete(fn);
      if (s.size === 0) {
        this.listeners.delete(channel);
        void this.sub.unsubscribe(channel).catch(() => undefined);
      }
    };
  }

  inbox(tenantId: string, e: InboxEvent) {
    void this.redis.publish(inboxChannel(tenantId), JSON.stringify(e)).catch((err: unknown) => {
      this.log.warn({ err }, 'realtime.publish_failed');
    });
  }

  visitor(conversationId: string, e: VisitorEvent) {
    void this.redis.publish(visitorChannel(conversationId), JSON.stringify(e)).catch((err: unknown) => {
      this.log.warn({ err }, 'realtime.publish_failed');
    });
  }

  /** Agent presence: a key per open inbox stream, refreshed while the stream lives. */
  async heartbeat(tenantId: string, userId: string) {
    await this.redis.set(`presence:${tenantId}:${userId}`, '1', 'EX', 70);
  }
  async offline(tenantId: string, userId: string) {
    await this.redis.del(`presence:${tenantId}:${userId}`);
  }
  async online(tenantId: string, userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const vals = await this.redis.mget(userIds.map((u) => `presence:${tenantId}:${u}`));
    return new Set(userIds.filter((_, i) => vals[i] === '1'));
  }
}

/** Opens an SSE response with heartbeats; returns a writer and registers cleanup on close. */
export function openSse(
  res: import('express').Response,
  opts: { heartbeatMs?: number; maxMs?: number; onClose: () => void; onBeat?: () => void },
) {
  res.status(200).set({
    'content-type': 'text/event-stream; charset=utf-8',
    // no-transform: proxies (including the web app's /api rewrite) must not compress and buffer the stream.
    'cache-control': 'no-store, no-transform',
    'x-accel-buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  let open = true;
  const beat = setInterval(() => {
    if (!open) return;
    res.write(': ping\n\n');
    opts.onBeat?.();
  }, opts.heartbeatMs ?? 25_000);
  const stop = () => {
    if (!open) return;
    open = false;
    clearInterval(beat);
    clearTimeout(limit);
    opts.onClose();
    res.end();
  };
  const limit = setTimeout(stop, opts.maxMs ?? 15 * 60_000);
  res.on('close', stop);
  return {
    send: (event: string, data: unknown) => {
      if (open) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    stop,
  };
}
