import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { CreateBotRequest, RenameBotRequest } from '@socialbot/contracts';
import type { Request } from 'express';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { parse } from '../common/zod.js';
import { BotsService } from './bots.service.js';

@Controller('bots')
export class BotsController {
  constructor(private readonly bots: BotsService) {}

  @Get()
  @RequireAuth({ permission: 'bots.read' })
  list(@CurrentAuth() a: AuthContext) {
    return this.bots.list(a);
  }

  @Post()
  @RequireAuth({ permission: 'bots.manage', active: true })
  create(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    return this.bots.create(a, parse(CreateBotRequest, body).name, req.requestId);
  }

  @Patch(':id')
  @RequireAuth({ permission: 'bots.manage', active: true })
  rename(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.bots.rename(a, id, parse(RenameBotRequest, body).name, req.requestId);
  }
}
