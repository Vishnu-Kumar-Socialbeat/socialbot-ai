import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { AddDomainRequest, VerifyDomainRequest } from '@socialbot/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { parse } from '../common/zod.js';
import { DomainsService } from './domains.service.js';

@Controller('domains')
export class DomainsController {
  constructor(private readonly domains: DomainsService) {}

  @Get()
  @RequireAuth({ permission: 'bots.read' })
  list(@CurrentAuth() a: AuthContext, @Query('botId') botId: unknown) {
    return this.domains.list(a, parse(z.uuid(), botId));
  }

  @Post()
  @RequireAuth({ permission: 'domains.manage', active: true })
  add(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    const input = parse(AddDomainRequest, body);
    return this.domains.add(a, input.botId, input.hostname, req.requestId);
  }

  @Post(':id/verify')
  @HttpCode(200)
  @RequireAuth({ permission: 'domains.manage', active: true })
  verify(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.domains.verify(a, id, parse(VerifyDomainRequest, body).method, req.requestId);
  }

  @Delete(':id')
  @RequireAuth({ permission: 'domains.manage' })
  remove(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.domains.remove(a, id, req.requestId);
  }
}
