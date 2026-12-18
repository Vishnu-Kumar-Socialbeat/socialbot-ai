import { Controller, Get, Query, Res } from '@nestjs/common';
import { AnalyticsQuery, csvCell } from '@socialbot/contracts';
import type { Response } from 'express';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { parse } from '../common/zod.js';
import { AnalyticsService } from './analytics.service.js';

@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly rl: RateLimitService,
  ) {}

  @Get()
  @RequireAuth({ permission: 'analytics.read' })
  async summary(@CurrentAuth() a: AuthContext, @Query() q: unknown) {
    await this.rl.hit(`analytics:${a.user.id}`, 60, 60);
    return this.analytics.summary(a, parse(AnalyticsQuery, q));
  }

  /** Daily totals as CSV. Aggregates only, no personal data. */
  @Get('export')
  @RequireAuth({ permission: 'analytics.read' })
  async export(
    @CurrentAuth() a: AuthContext,
    @Query() q: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.rl.hit(`analytics:${a.user.id}`, 60, 60);
    const input = parse(AnalyticsQuery, q);
    const s = await this.analytics.summary(a, input);
    const lines = [
      ['date', 'sessions', 'conversations', 'leads'],
      ...s.daily.map((d) => [d.date, d.sessions, d.conversations, d.leads]),
    ].map((r) => r.map((v) => csvCell(String(v))).join(','));
    res.set({
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="analytics-${input.from}-to-${input.to}.csv"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    return lines.join('\r\n') + '\r\n';
  }
}
