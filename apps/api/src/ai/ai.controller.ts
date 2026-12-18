import { Body, Controller, Get, Inject, Post, Req, Res } from '@nestjs/common';
import { TestChatRequest } from '@socialbot/contracts';
import { withTenant, type DbHandle } from '@socialbot/db';
import type { Request, Response } from 'express';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { UsageService } from '../billing/usage.service.js';
import { AppError } from '../common/app-error.js';
import type { Logger } from '../common/logger.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { parse } from '../common/zod.js';
import { DB, LOGGER } from '../infra/tokens.js';
import { RetrievalService } from '../knowledge/retrieval.service.js';
import { AnswerService } from './answer.service.js';
import { BotsService } from '../bots/bots.service.js';
import { AiGatewayService, AiUnavailableError } from './gateway.service.js';

@Controller('ai')
export class AiController {
  constructor(
    private readonly answers: AnswerService,
    private readonly bots: BotsService,
    private readonly gateway: AiGatewayService,
    private readonly retrieval: RetrievalService,
    private readonly usage: UsageService,
    private readonly rl: RateLimitService,
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  @Get('status')
  @RequireAuth({ permission: 'knowledge.read' })
  status() {
    return { answering: this.gateway.enabled, semanticSearch: this.retrieval.semanticEnabled };
  }

  /** Test console: streams a grounded answer as Server-Sent Events. Metered as one AI session per console session. */
  @Post('test-chat')
  @RequireAuth({ permission: 'knowledge.read', active: true })
  async testChat(
    @CurrentAuth() a: AuthContext,
    @Body() body: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const input = parse(TestChatRequest, body);
    await this.rl.hit(`testchat:tenant:${a.tenant!.id}`, 60, 60);
    if (!this.gateway.enabled)
      throw new AppError(
        'integration_not_configured',
        'AI answering is not configured on this environment yet. You can still test which passages would be used.',
      );
    const tenantId = a.tenant!.id;
    await withTenant(this.dbh.db, tenantId, async (tx) => {
      await this.bots.assertBot(tx, tenantId, input.botId);
      return this.usage.consume(tx, tenantId, 'ai_sessions', 1, `console:${input.sessionId}`, {
        type: 'console',
        id: input.sessionId,
      });
    });

    const ac = new AbortController();
    res.on('close', () => ac.abort());
    res.status(200).set({
      'content-type': 'text/event-stream; charset=utf-8',
      // no-transform: proxies (including the web app's /api rewrite) must not compress and buffer the stream.
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
    });
    res.flushHeaders();
    const send = (event: string, data: unknown) =>
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    try {
      for await (const ev of this.answers.answer(
        tenantId,
        input.botId,
        input.message,
        input.history,
        ac.signal,
      ))
        send(ev.type, ev);
    } catch (e) {
      if (!ac.signal.aborted) {
        if (!(e instanceof AiUnavailableError) && !(e instanceof AppError))
          this.log.error({ err: e, requestId: req.requestId }, 'ai.test_chat_failed');
        send('error', {
          message:
            e instanceof AiUnavailableError || e instanceof AppError
              ? e.message
              : 'Something went wrong. Please try again.',
          requestId: req.requestId,
        });
      }
    } finally {
      res.end();
    }
  }
}
