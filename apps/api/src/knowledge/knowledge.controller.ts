import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  AddUrlSourceRequest,
  EditTextRequest,
  FaqRequest,
  KnowledgeSearchRequest,
} from '@socialbot/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { parse } from '../common/zod.js';
import { KnowledgeService } from './knowledge.service.js';

const BotQuery = z.object({ botId: z.uuid() });
// Multer hard cap; the service re-checks against UPLOAD_MAX_BYTES with a friendly message.
const MULTER_CAP = 100 * 1024 * 1024;

@Controller('knowledge')
export class KnowledgeController {
  constructor(
    private readonly k: KnowledgeService,
    private readonly rl: RateLimitService,
  ) {}

  @Get('sources')
  @RequireAuth({ permission: 'knowledge.read' })
  list(@CurrentAuth() a: AuthContext, @Query() q: unknown) {
    return this.k.list(a, parse(BotQuery, q).botId);
  }

  @Get('sources/:id')
  @RequireAuth({ permission: 'knowledge.read' })
  detail(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.k.detail(a, id);
  }

  @Post('sources/upload')
  @HttpCode(202)
  @RequireAuth({ permission: 'knowledge.manage', active: true })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MULTER_CAP, files: 1, fields: 5 } }))
  async upload(
    @CurrentAuth() a: AuthContext,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    await this.rl.hit(`upload:tenant:${a.tenant!.id}`, 60, 3600);
    return this.k.upload(a, parse(BotQuery, body).botId, file as Express.Multer.File, req.requestId);
  }

  @Post('sources/url')
  @HttpCode(202)
  @RequireAuth({ permission: 'knowledge.manage', active: true })
  async addUrl(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    await this.rl.hit(`crawl:tenant:${a.tenant!.id}`, 20, 3600);
    const { botId, ...rest } = parse(AddUrlSourceRequest, body);
    return this.k.addUrl(a, botId, rest, req.requestId);
  }

  @Post('sources/:id/reindex')
  @HttpCode(202)
  @RequireAuth({ permission: 'knowledge.manage', active: true })
  async reindex(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    await this.rl.hit(`reindex:tenant:${a.tenant!.id}`, 30, 3600);
    return this.k.reindex(a, id, req.requestId);
  }

  @Patch('sources/:id/text')
  @HttpCode(202)
  @RequireAuth({ permission: 'knowledge.manage', active: true })
  editText(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.k.editText(a, id, parse(EditTextRequest, body).text, req.requestId);
  }

  @Delete('sources/:id')
  @RequireAuth({ permission: 'knowledge.manage' })
  remove(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.k.remove(a, id, req.requestId);
  }

  @Post('faqs')
  @HttpCode(201)
  @RequireAuth({ permission: 'knowledge.manage', active: true })
  createFaq(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    return this.k.upsertFaq(a, parse(FaqRequest, body).botId, parse(FaqRequest, body), req.requestId);
  }

  @Patch('faqs/:id')
  @RequireAuth({ permission: 'knowledge.manage', active: true })
  updateFaq(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const input = parse(FaqRequest, body);
    return this.k.upsertFaq(a, input.botId, { ...input, id }, req.requestId);
  }

  @Delete('faqs/:id')
  @RequireAuth({ permission: 'knowledge.manage' })
  deleteFaq(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.k.deleteFaq(a, id, req.requestId);
  }

  @Post('search')
  @HttpCode(200)
  @RequireAuth({ permission: 'knowledge.read' })
  async search(@CurrentAuth() a: AuthContext, @Body() body: unknown) {
    await this.rl.hit(`ksearch:tenant:${a.tenant!.id}`, 120, 60);
    const { botId, query } = parse(KnowledgeSearchRequest, body);
    return this.k.search(a, botId, query);
  }
}
