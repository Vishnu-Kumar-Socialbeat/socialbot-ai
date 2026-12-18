import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { DealerImportRequest, DealerLookupQuery, DealerRequest } from '@socialbot/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { parse } from '../common/zod.js';
import { WidgetService } from '../widget/widget.service.js';
import { DealersService } from './dealers.service.js';

const Id = new ParseUUIDPipe();

@Controller()
export class DealersController {
  constructor(
    private readonly dealers: DealersService,
    private readonly widget: WidgetService,
    private readonly rl: RateLimitService,
  ) {}

  @Get('dealers')
  @RequireAuth({ permission: 'knowledge.read' })
  list(@CurrentAuth() a: AuthContext, @Query('q') q: unknown) {
    return this.dealers.list(a, parse(z.string().max(100).optional(), q));
  }

  @Post('dealers')
  @RequireAuth({ permission: 'knowledge.manage', active: true })
  create(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    return this.dealers.create(a, parse(DealerRequest, body), req.requestId);
  }

  @Post('dealers/import')
  @RequireAuth({ permission: 'knowledge.manage', active: true })
  async import(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    await this.rl.hit(`dealerimport:${a.tenant!.id}`, 20, 3600);
    return this.dealers.import(a, parse(DealerImportRequest, body).csv, req.requestId);
  }

  @Put('dealers/:id')
  @RequireAuth({ permission: 'knowledge.manage' })
  update(
    @CurrentAuth() a: AuthContext,
    @Param('id', Id) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.dealers.update(a, id, parse(DealerRequest, body), req.requestId);
  }

  @Delete('dealers/:id')
  @RequireAuth({ permission: 'knowledge.manage' })
  remove(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Req() req: Request) {
    return this.dealers.remove(a, id, req.requestId);
  }

  /** Public widget lookup (visitor token). The visitor types a city or PIN; no location is collected. */
  @Get('widget/dealers')
  async lookup(@Query() q: unknown, @Req() req: Request) {
    const c = this.widget.claims(req.header('authorization'));
    await this.rl.hit(`wdealers:s:${c.s}`, 30, 60);
    await this.widget.liveVersion(c);
    return this.dealers.lookup(c.t, parse(DealerLookupQuery, q));
  }
}
