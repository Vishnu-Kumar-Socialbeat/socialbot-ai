import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import {
  CreateBotRequest,
  RenameBotRequest,
  RollbackRequest,
  UpdateDraftRequest,
} from '@socialbot/contracts';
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

  @Get(':id/draft')
  @RequireAuth({ permission: 'bots.read' })
  draft(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.bots.getDraft(a, id);
  }

  @Patch(':id/draft')
  @RequireAuth({ permission: 'bots.manage', active: true })
  updateDraft(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.bots.updateDraft(a, id, parse(UpdateDraftRequest, body), req.requestId);
  }

  @Get(':id/versions')
  @RequireAuth({ permission: 'bots.read' })
  versions(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.bots.versions(a, id);
  }

  @Post(':id/publish')
  @RequireAuth({ permission: 'bots.manage', active: true })
  publish(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.bots.publish(a, id, req.requestId);
  }

  @Post(':id/rollback')
  @RequireAuth({ permission: 'bots.manage', active: true })
  rollback(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.bots.rollback(a, id, parse(RollbackRequest, body).versionId, req.requestId);
  }
}
