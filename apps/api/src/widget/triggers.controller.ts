import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { TriggerRuleRequest } from '@socialbot/contracts';
import type { Request } from 'express';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { parse } from '../common/zod.js';
import { TriggersService } from './triggers.service.js';

@Controller('bots/:botId/triggers')
export class TriggersController {
  constructor(private readonly triggers: TriggersService) {}

  @Get()
  @RequireAuth({ permission: 'bots.read' })
  list(@CurrentAuth() a: AuthContext, @Param('botId', ParseUUIDPipe) botId: string) {
    return this.triggers.list(a, botId);
  }

  @Post()
  @RequireAuth({ permission: 'bots.manage', active: true })
  create(
    @CurrentAuth() a: AuthContext,
    @Param('botId', ParseUUIDPipe) botId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.triggers.create(a, botId, parse(TriggerRuleRequest, body), req.requestId);
  }

  @Put(':id')
  @RequireAuth({ permission: 'bots.manage', active: true })
  update(
    @CurrentAuth() a: AuthContext,
    @Param('botId', ParseUUIDPipe) botId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.triggers.update(a, botId, id, parse(TriggerRuleRequest, body), req.requestId);
  }

  @Delete(':id')
  @RequireAuth({ permission: 'bots.manage' })
  remove(
    @CurrentAuth() a: AuthContext,
    @Param('botId', ParseUUIDPipe) botId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.triggers.remove(a, botId, id, req.requestId);
  }
}
