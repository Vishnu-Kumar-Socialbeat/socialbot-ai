import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ConsentChangeRequest,
  EditSummaryRequest,
  ExportLeadsRequest,
  ListLeadsQuery,
  SummaryKind,
  UpdateLeadRequest,
  WidgetLeadRequest,
} from '@socialbot/contracts';
import type { Request, Response } from 'express';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { parse } from '../common/zod.js';
import { WidgetService } from '../widget/widget.service.js';
import { LeadsService } from './leads.service.js';

const Id = new ParseUUIDPipe();

@Controller()
export class LeadsController {
  constructor(
    private readonly leads: LeadsService,
    private readonly widget: WidgetService,
    private readonly rl: RateLimitService,
  ) {}

  /** Widget contact / callback form. Widget token auth; CORS restricted to the widget origin. */
  @Post('widget/lead')
  async capture(@Body() body: unknown, @Req() req: Request) {
    const c = this.widget.claims(req.header('authorization'));
    await this.rl.hit(`wlead:s:${c.s}`, 10, 3600);
    await this.rl.hit(`wlead:ip:${req.ip}`, 20, 3600);
    return this.leads.capture(c, parse(WidgetLeadRequest, body), req.requestId);
  }

  @Get('leads')
  @RequireAuth({ permission: 'leads.read' })
  list(@CurrentAuth() a: AuthContext, @Query() q: unknown) {
    return this.leads.list(a, parse(ListLeadsQuery, q));
  }

  @Get('leads/:id')
  @RequireAuth({ permission: 'leads.read' })
  detail(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string) {
    return this.leads.detail(a, id);
  }

  @Patch('leads/:id')
  @RequireAuth({ permission: 'leads.update' })
  update(
    @CurrentAuth() a: AuthContext,
    @Param('id', Id) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.leads.update(a, id, parse(UpdateLeadRequest, body), req.requestId);
  }

  @Put('leads/:id/summaries/:kind')
  @RequireAuth({ permission: 'leads.update' })
  editSummary(
    @CurrentAuth() a: AuthContext,
    @Param('id', Id) id: string,
    @Param('kind') kind: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.leads.editSummary(
      a,
      id,
      parse(SummaryKind, kind),
      parse(EditSummaryRequest, body).content,
      req.requestId,
    );
  }

  @Post('leads/:id/summaries/regenerate')
  @HttpCode(202)
  @RequireAuth({ permission: 'leads.update', active: true })
  async regenerate(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string) {
    await this.rl.hit(`leadregen:${a.tenant!.id}`, 30, 3600);
    return this.leads.regenerate(a, id);
  }

  @Post('leads/:id/consent')
  @HttpCode(200)
  @RequireAuth({ permission: 'leads.update' })
  consent(
    @CurrentAuth() a: AuthContext,
    @Param('id', Id) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const c = parse(ConsentChangeRequest, body);
    return this.leads.changeConsent(a, id, c.purpose, c.granted, req.requestId);
  }

  @Post('leads/export')
  @HttpCode(201)
  @RequireAuth({ permission: 'leads.export' })
  async export(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    await this.rl.hit(`leadexport:${a.user.id}`, 10, 3600);
    return this.leads.createExport(a, parse(ExportLeadsRequest, body), req.requestId);
  }

  @Get('leads/exports/:token')
  @RequireAuth({ permission: 'leads.export' })
  async download(
    @CurrentAuth() a: AuthContext,
    @Param('token') token: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { csv } = await this.leads.download(a, token, req.requestId);
    const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    res.set({
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="leads-${day}.csv"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    return csv;
  }
}
