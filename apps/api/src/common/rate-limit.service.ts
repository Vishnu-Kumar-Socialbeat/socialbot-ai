import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../infra/tokens.js';
import { AppError } from './app-error.js';

/** Fixed-window limiter in Redis. Keys should never contain raw PII (hash emails/IPs first). */
@Injectable()
export class RateLimitService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async hit(key: string, limit: number, windowSeconds: number): Promise<void> {
    const k = `rl:${key}`;
    const [[, count], [, ttl]] = (await this.redis.multi().incr(k).ttl(k).exec()) as [
      [null, number],
      [null, number],
    ];
    if (ttl < 0) await this.redis.expire(k, windowSeconds);
    if (count > limit) {
      throw new AppError('rate_limited', 'Too many attempts. Please wait and try again.', undefined, {
        'retry-after': String(ttl > 0 ? ttl : windowSeconds),
      });
    }
  }
}
