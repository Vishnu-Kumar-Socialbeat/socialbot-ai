import { Controller, Get, Inject, Res } from '@nestjs/common';
import { integrationStatus, type ApiEnv } from '@socialbot/config';
import type { DbHandle } from '@socialbot/db';
import type { Response } from 'express';
import type { Redis } from 'ioredis';
import { DB, ENV, REDIS } from '../infra/tokens.js';

@Controller({ path: 'health' })
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: ApiEnv,
  ) {}

  /** Liveness: process is up. */
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: dependencies reachable. Reports integration configuration, never values. */
  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    const check = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return 'ok' as const;
      } catch {
        return 'down' as const;
      }
    };
    const [database, redis] = await Promise.all([
      check(() => this.db.pool.query('select 1')),
      check(() => this.redis.ping()),
    ]);
    const ok = database === 'ok' && redis === 'ok';
    res.status(ok ? 200 : 503);
    return {
      status: ok ? 'ok' : 'degraded',
      checks: { database, redis },
      integrations: integrationStatus(this.env),
    };
  }
}
