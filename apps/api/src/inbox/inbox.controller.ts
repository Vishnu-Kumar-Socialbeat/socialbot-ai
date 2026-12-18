import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  AgentMessageRequest,
  AssignRequest,
  BlockRequest,
  CannedReplyRequest,
  ListConversationsQuery,
  NoteRequest,
  SetTagsRequest,
  TypingRequest,
} from '@socialbot/contracts';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { parse } from '../common/zod.js';
import { inboxChannel, openSse, RealtimeService } from '../realtime/realtime.service.js';
import { InboxService } from './inbox.service.js';

const Id = new ParseUUIDPipe();

@Controller()
export class InboxController {
  constructor(
    private readonly inbox: InboxService,
    private readonly rt: RealtimeService,
    private readonly rl: RateLimitService,
  ) {}

  /**
   * Live inbox updates (SSE). Events carry ids only; the client re-reads through the endpoints below,
   * which apply the visibility rules. Keeping the stream open marks the member as online.
   */
  @Get('inbox/stream')
  @RequireAuth({ permission: 'inbox.read_assigned' })
  async stream(@CurrentAuth() a: AuthContext, @Res() res: Response) {
    const t = a.tenant!.id;
    await this.rt.heartbeat(t, a.user.id);
    this.rt.inbox(t, { type: 'presence' });
    let unsubscribe: () => void = () => undefined;
    const sse = openSse(res, {
      onBeat: () => void this.rt.heartbeat(t, a.user.id),
      onClose: () => unsubscribe(),
    });
    unsubscribe = await this.rt.subscribe(inboxChannel(t), (e) => sse.send('inbox', e));
    sse.send('ready', { at: new Date().toISOString() });
  }

  @Get('inbox/counts')
  @RequireAuth({ permission: 'inbox.read_assigned' })
  counts(@CurrentAuth() a: AuthContext) {
    return this.inbox.counts(a);
  }

  @Get('inbox/team')
  @RequireAuth({ permission: 'inbox.read_assigned' })
  team(@CurrentAuth() a: AuthContext) {
    return this.inbox.team(a);
  }

  @Get('conversations')
  @RequireAuth({ permission: 'inbox.read_assigned' })
  list(@CurrentAuth() a: AuthContext, @Query() q: unknown) {
    return this.inbox.list(a, parse(ListConversationsQuery, q));
  }

  @Get('conversations/:id')
  @RequireAuth({ permission: 'inbox.read_assigned' })
  detail(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string) {
    return this.inbox.detail(a, id);
  }

  @Get('conversations/:id/messages')
  @RequireAuth({ permission: 'inbox.read_assigned' })
  messages(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Query('after') after: unknown) {
    return this.inbox.messagesAfter(a, id, parse(z.coerce.number().int().min(0).default(0), after));
  }

  @Post('conversations/:id/takeover')
  @HttpCode(200)
  @RequireAuth({ permission: 'inbox.reply' })
  takeOver(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Req() req: Request) {
    return this.inbox.takeOver(a, id, req.requestId);
  }

  @Post('conversations/:id/assign')
  @HttpCode(200)
  @RequireAuth({ permission: 'inbox.assign' })
  assign(
    @CurrentAuth() a: AuthContext,
    @Param('id', Id) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.inbox.assign(a, id, parse(AssignRequest, body).userId, req.requestId);
  }

  @Post('conversations/:id/release')
  @HttpCode(200)
  @RequireAuth({ permission: 'inbox.reply' })
  release(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Req() req: Request) {
    return this.inbox.release(a, id, req.requestId);
  }

  @Post('conversations/:id/resolve')
  @HttpCode(200)
  @RequireAuth({ permission: 'inbox.reply' })
  resolve(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Req() req: Request) {
    return this.inbox.resolve(a, id, req.requestId);
  }

  @Post('conversations/:id/messages')
  @RequireAuth({ permission: 'inbox.reply' })
  async reply(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Body() body: unknown) {
    await this.rl.hit(`agentmsg:${a.user.id}`, 120, 60);
    const input = parse(AgentMessageRequest, body);
    return this.inbox.reply(a, id, input.body, input.clientId);
  }

  @Post('conversations/:id/read')
  @HttpCode(200)
  @RequireAuth({ permission: 'inbox.read_assigned' })
  async read(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string) {
    await this.inbox.markRead(a, id);
    return { ok: true };
  }

  @Post('conversations/:id/typing')
  @HttpCode(200)
  @RequireAuth({ permission: 'inbox.reply' })
  async typing(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Body() body: unknown) {
    await this.rl.hit(`agenttyping:${a.user.id}`, 60, 60);
    await this.inbox.typing(a, id, parse(TypingRequest, body).on);
    return { ok: true };
  }

  @Post('conversations/:id/notes')
  @RequireAuth({ permission: 'inbox.reply' })
  note(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Body() body: unknown) {
    return this.inbox.addNote(a, id, parse(NoteRequest, body).body);
  }

  @Put('conversations/:id/tags')
  @RequireAuth({ permission: 'inbox.reply' })
  tags(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Body() body: unknown) {
    return this.inbox.setTags(a, id, parse(SetTagsRequest, body).tags);
  }

  @Post('conversations/:id/block')
  @HttpCode(200)
  @RequireAuth({ permission: 'inbox.assign' })
  block(
    @CurrentAuth() a: AuthContext,
    @Param('id', Id) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.inbox.block(a, id, parse(BlockRequest, body).blocked, req.requestId);
  }

  @Get('tags')
  @RequireAuth({ permission: 'inbox.read_assigned' })
  listTags(@CurrentAuth() a: AuthContext) {
    return this.inbox.listTags(a);
  }

  @Get('canned-replies')
  @RequireAuth({ permission: 'inbox.read_assigned' })
  canned(@CurrentAuth() a: AuthContext) {
    return this.inbox.listCanned(a);
  }

  @Post('canned-replies')
  @RequireAuth({ permission: 'inbox.assign', active: true })
  createCanned(@CurrentAuth() a: AuthContext, @Body() body: unknown) {
    return this.inbox.saveCanned(a, parse(CannedReplyRequest, body));
  }

  @Put('canned-replies/:id')
  @RequireAuth({ permission: 'inbox.assign', active: true })
  updateCanned(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Body() body: unknown) {
    return this.inbox.saveCanned(a, parse(CannedReplyRequest, body), id);
  }

  @Delete('canned-replies/:id')
  @RequireAuth({ permission: 'inbox.assign' })
  deleteCanned(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string) {
    return this.inbox.deleteCanned(a, id);
  }
}
