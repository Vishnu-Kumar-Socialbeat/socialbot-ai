import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  AI_STATES,
  PublicBotId,
  WidgetHandoffRequest,
  WidgetTypingRequest,
  WidgetContextRequest,
  WidgetMessageRequest,
  WidgetSessionRequest,
} from '@socialbot/contracts';
import { schema, withTenant, type DbHandle } from '@socialbot/db';
import { and, eq } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AnswerService } from '../ai/answer.service.js';
import { AiGatewayService, AiUnavailableError } from '../ai/gateway.service.js';
import { UsageService } from '../billing/usage.service.js';
import { AppError } from '../common/app-error.js';
import type { Logger } from '../common/logger.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { parse } from '../common/zod.js';
import { DB, LOGGER } from '../infra/tokens.js';
import { BLOCKED, WidgetService } from './widget.service.js';
import { openSse, RealtimeService, visitorChannel } from '../realtime/realtime.service.js';
import { AssetsService } from '../bots/assets.service.js';
import { IMAGE_HEADERS } from '../bots/assets.controller.js';

const UNAVAILABLE_AI = 'The assistant cannot answer right now. Please try again in a little while.';
const LIMIT_REACHED = 'The assistant cannot take new questions right now. Please try again later.';

/**
 * Public endpoints used by the embeddable widget. No cookies: the loader proves the page origin
 * (browser-set Origin header against verified domains) and receives a short-lived scoped token.
 */
@Controller('widget')
export class WidgetController {
  constructor(
    private readonly widget: WidgetService,
    private readonly answers: AnswerService,
    private readonly gateway: AiGatewayService,
    private readonly usage: UsageService,
    private readonly rl: RateLimitService,
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(LOGGER) private readonly log: Logger,
    private readonly assets: AssetsService,
    private readonly rt: RealtimeService,
  ) {}

  /** Logo/avatar of a live assistant. Ids are random and content is immutable, so it caches for a year. */
  @Get('assets/:bot/:id')
  async asset(
    @Param('bot') bot: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.rl.hit(`wasset:ip:${req.ip}`, 300, 60);
    const resolved = await this.widget.resolve(parse(PublicBotId, bot));
    const f = await this.assets.file(resolved.tenantId, resolved.botId, id);
    res.set({
      ...IMAGE_HEADERS,
      'content-type': f.mime,
      'cache-control': 'public, max-age=31536000, immutable',
      'cross-origin-resource-policy': 'cross-origin',
    });
    return new StreamableFile(f.data);
  }

  @Get('config')
  async config(@Query('bot') bot: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const publicId = parse(PublicBotId, bot);
    await this.rl.hit(`wcfg:ip:${req.ip}`, 120, 60);
    const resolved = await this.widget.resolve(publicId);
    this.widget.assertOrigin(resolved, req.header('origin'));
    res.set({ 'cache-control': 'private, max-age=60', vary: 'Origin' });
    return this.widget.publicConfig(publicId, resolved);
  }

  @Post('session')
  @HttpCode(201)
  async session(@Body() body: unknown, @Req() req: Request) {
    const input = parse(WidgetSessionRequest, body);
    await this.rl.hit(`wsess:ip:${req.ip}`, 30, 60);
    await this.rl.hit(`wsess:bot:${input.bot}`, 1200, 60);
    return this.widget.startSession(input.bot, req.header('origin') ?? '', input, {
      ip: req.ip,
      userAgent: req.header('user-agent'),
    });
  }

  @Post('context')
  @HttpCode(200)
  async context(@Body() body: unknown, @Req() req: Request) {
    const c = this.widget.claims(req.header('authorization'));
    await this.rl.hit(`wctx:s:${c.s}`, 60, 60);
    return this.widget.updateContext(c, parse(WidgetContextRequest, body).page);
  }

  @Get('conversations/:id/messages')
  async messages(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('after') after: unknown,
    @Req() req: Request,
  ) {
    const c = this.widget.claims(req.header('authorization'));
    await this.rl.hit(`wread:s:${c.s}`, 120, 60);
    return this.widget.messagesAfter(c, id, parse(z.coerce.number().int().min(0).default(0), after));
  }

  /**
   * Visitor message → grounded AI answer streamed as Server-Sent Events:
   * `accepted` {conversationId, seq}, `sources`, `delta`, `done` {messageId, seq, citations, abstained} or `error`.
   * The answer is generated and stored even if the visitor disconnects, so a reconnect can replay it.
   */
  @Post('messages')
  async message(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    const c = this.widget.claims(req.header('authorization'));
    const input = parse(WidgetMessageRequest, body);
    await this.rl.hit(`wmsg:s:${c.s}`, 20, 60);
    await this.rl.hit(`wmsg:bot:${c.b}`, 600, 60);
    const bot = await this.widget.liveVersion(c);
    if (await this.widget.isVisitorBlocked(c)) throw new AppError('forbidden', BLOCKED);

    // 1. Persist the visitor message (idempotent on clientId) and decide whether AI may answer.
    const pre = await withTenant(this.dbh.db, c.t, async (tx) => {
      let conv = input.conversationId
        ? await this.widget.ownedConversation(tx, c, input.conversationId, true)
        : undefined;
      if (conv?.blocked) throw new AppError('forbidden', BLOCKED);
      if (!conv) {
        const [created] = await tx
          .insert(schema.conversations)
          .values({ tenantId: c.t, botId: c.b, visitorSessionId: c.s, state: 'ai_active' })
          .returning();
        conv = created!;
      } else if (conv.state === 'resolved') {
        // A new message reopens a closed chat; the AI answers again unless someone takes over.
        await tx
          .update(schema.conversations)
          .set({ state: 'reopened', resolvedAt: null })
          .where(and(eq(schema.conversations.id, conv.id), eq(schema.conversations.tenantId, c.t)));
        conv = { ...conv, state: 'reopened' };
      }
      const saved = await this.widget.append(tx, c.t, conv.id, {
        author: 'visitor',
        body: input.message,
        clientId: input.clientId,
      });
      if (!saved) return { conv, duplicate: true as const };
      const history = await this.widget.history(tx, c.t, conv.id, saved.seq);
      const aiAllowed = AI_STATES.includes(conv.state);
      const newSession = this.widget.needsNewAiSession(conv);
      const quotaOk = !newSession || (await this.usage.hasRemaining(tx, c.t, 'ai_sessions'));
      return { conv, saved, history, aiAllowed, quotaOk, newSession, duplicate: false as const };
    });

    res.status(200).set({
      'content-type': 'text/event-stream; charset=utf-8',
      // no-transform: proxies (including the web app's /api rewrite) must not compress and buffer the stream.
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
    });
    res.flushHeaders();
    let open = true;
    res.on('close', () => (open = false));
    const send = (event: string, data: unknown) => {
      if (open) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    if (pre.duplicate) {
      send('duplicate', { conversationId: pre.conv.id });
      return res.end();
    }
    send('accepted', { conversationId: pre.conv.id, seq: pre.saved.seq, clientId: input.clientId });
    this.rt.inbox(c.t, { type: 'conversation', id: pre.conv.id });

    if (!pre.aiAllowed) {
      // A team member owns this conversation: the AI stays silent until it is released (M4 inbox).
      send('done', { handledByTeam: true });
      return res.end();
    }

    const systemReply = async (text: string, reason: string) => {
      const msg = await withTenant(this.dbh.db, c.t, (tx) =>
        this.widget.append(tx, c.t, pre.conv.id, { author: 'system', body: text, metadata: { reason } }),
      );
      send('delta', { text });
      send('done', { messageId: msg!.id, seq: msg!.seq, abstained: true, citations: [], reason });
      this.rt.inbox(c.t, { type: 'conversation', id: pre.conv.id });
      res.end();
    };
    if (!this.gateway.enabled) return systemReply(UNAVAILABLE_AI, 'ai_not_configured');
    if (!pre.quotaOk) {
      this.log.warn({ tenantId: c.t, botId: c.b }, 'widget.ai_session_quota_reached');
      return systemReply(LIMIT_REACHED, 'quota_exceeded');
    }

    // 2. Generate. Not tied to the visitor connection, so the stored transcript is always complete.
    let text = '';
    let done: { abstained: boolean; reason?: string; citations: unknown[]; usage?: unknown } | null = null;
    try {
      for await (const ev of this.answers.answer(c.t, c.b, input.message, pre.history, undefined, {
        versionId: bot.versionId,
      })) {
        if (ev.type === 'delta') text += ev.text;
        if (ev.type === 'done') done = ev;
        else send(ev.type, ev);
      }
    } catch (e) {
      if (!(e instanceof AiUnavailableError) && !(e instanceof AppError))
        this.log.error({ err: e, requestId: req.requestId }, 'widget.answer_failed');
      if (!text) return systemReply(UNAVAILABLE_AI, 'ai_error');
      done = { abstained: false, citations: [], reason: 'interrupted' };
    }

    // 3. Store the answer and meter the billable AI session (first successful answer in a window).
    const stored = await withTenant(this.dbh.db, c.t, async (tx) => {
      const conv = await this.widget.ownedConversation(tx, c, pre.conv.id, true);
      // A person took over while the answer was being written: drop it, the AI must stay silent.
      if (!AI_STATES.includes(conv.state)) return null;
      const msg = await this.widget.append(tx, c.t, conv.id, {
        author: 'ai',
        body: text,
        citations: (done?.citations ?? []) as never,
        metadata: { abstained: done?.abstained ?? false, reason: done?.reason, usage: done?.usage },
      });
      if (!done?.abstained) {
        // Decided before this visitor message touched lastMessageAt; skip if a concurrent reply already
        // started the new window (the conversation row is locked here).
        const unchanged =
          (conv.aiSessionStartedAt?.getTime() ?? null) === (pre.conv.aiSessionStartedAt?.getTime() ?? null);
        if (pre.newSession && unchanged) {
          const startedAt = new Date();
          try {
            await this.usage.consume(
              tx,
              c.t,
              'ai_sessions',
              1,
              `aisession:${conv.id}:${startedAt.toISOString()}`,
              {
                type: 'conversation',
                id: conv.id,
              },
            );
          } catch (e) {
            // Quota was used up by a concurrent conversation after our pre-check; the answer is already sent.
            this.log.warn({ err: e, tenantId: c.t }, 'widget.ai_session_meter_failed');
          }
          await tx
            .update(schema.conversations)
            .set({ aiSessionStartedAt: startedAt, aiRepliesInSession: 1, state: 'ai_active' })
            .where(and(eq(schema.conversations.id, conv.id), eq(schema.conversations.tenantId, c.t)));
        } else {
          await tx
            .update(schema.conversations)
            .set({ aiRepliesInSession: conv.aiRepliesInSession + 1 })
            .where(and(eq(schema.conversations.id, conv.id), eq(schema.conversations.tenantId, c.t)));
        }
      }
      return msg!;
    });
    if (!stored) {
      send('done', { handledByTeam: true, discarded: true });
      return res.end();
    }
    send('done', { ...done, usage: undefined, messageId: stored.id, seq: stored.seq });
    this.rt.visitor(pre.conv.id, { type: 'message', seq: stored.seq });
    this.rt.inbox(c.t, { type: 'conversation', id: pre.conv.id });
    res.end();
  }

  /** Visitor asks for a person. `available: false` means nobody can reply now: offer a callback instead. */
  @Post('handoff')
  @HttpCode(200)
  async handoff(@Body() body: unknown, @Req() req: Request) {
    const c = this.widget.claims(req.header('authorization'));
    await this.rl.hit(`whandoff:s:${c.s}`, 10, 300);
    if (await this.widget.isVisitorBlocked(c)) throw new AppError('forbidden', BLOCKED);
    const r = await this.widget.requestHuman(c, parse(WidgetHandoffRequest, body).conversationId, (t, ids) =>
      this.rt.online(t, ids),
    );
    if (r.seq && r.conversationId) {
      this.rt.inbox(c.t, { type: 'conversation', id: r.conversationId });
      this.rt.visitor(r.conversationId, { type: 'message', seq: r.seq });
      this.rt.visitor(r.conversationId, { type: 'state', state: r.state });
    }
    return { conversationId: r.conversationId, available: r.available, state: r.state };
  }

  @Post('typing')
  @HttpCode(200)
  async typing(@Body() body: unknown, @Req() req: Request) {
    const c = this.widget.claims(req.header('authorization'));
    await this.rl.hit(`wtyping:s:${c.s}`, 30, 60);
    const input = parse(WidgetTypingRequest, body);
    await withTenant(this.dbh.db, c.t, (tx) => this.widget.ownedConversation(tx, c, input.conversationId));
    if (input.on) this.rt.inbox(c.t, { type: 'typing', id: input.conversationId });
    return { ok: true };
  }

  /**
   * Live updates for the visitor's chat (SSE over fetch, so the token stays in a header). Ends when the
   * token expires; the frame reconnects with a fresh token and catches up from its last sequence number.
   */
  @Get('conversations/:id/events')
  async events(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    const c = this.widget.claims(req.header('authorization'));
    await this.rl.hit(`wevents:s:${c.s}`, 30, 60);
    const conv = await withTenant(this.dbh.db, c.t, (tx) => this.widget.ownedConversation(tx, c, id));
    let unsubscribe: () => void = () => undefined;
    const sse = openSse(res, {
      maxMs: Math.max(1000, c.e * 1000 - Date.now()),
      onClose: () => unsubscribe(),
    });
    unsubscribe = await this.rt.subscribe(visitorChannel(id), (e) => {
      const ev = e as { type: string };
      sse.send(ev.type, e);
    });
    sse.send('state', { type: 'state', state: conv.state, lastSeq: conv.lastSeq });
  }
}
