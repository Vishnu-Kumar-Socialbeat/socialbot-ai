import { Body, Controller, Get, Headers, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { CheckoutRequest } from '@socialbot/contracts';
import { withTenant, type DbHandle } from '@socialbot/db';
import type { Request } from 'express';
import { RateLimitService } from '../common/rate-limit.service.js';
import { parse } from '../common/zod.js';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { DB } from '../infra/tokens.js';
import { BillingService } from './billing.service.js';
import { UsageService } from './usage.service.js';

@Controller()
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly usage: UsageService,
    private readonly rl: RateLimitService,
    @Inject(DB) private readonly dbh: DbHandle,
  ) {}

  @Get('plans')
  plans() {
    return this.billing.listPlans();
  }

  @Get('billing/status')
  @RequireAuth({ permission: 'billing.read' })
  status(@CurrentAuth() a: AuthContext) {
    return this.billing.status(a);
  }

  @Get('billing/usage')
  @RequireAuth({ permission: 'billing.read' })
  usageSummary(@CurrentAuth() a: AuthContext) {
    return withTenant(this.dbh.db, a.tenant!.id, (tx) => this.usage.summary(tx, a.tenant!.id));
  }

  @Get('billing/invoices')
  @RequireAuth({ permission: 'billing.read' })
  invoices(@CurrentAuth() a: AuthContext) {
    return this.billing.listInvoices(a);
  }

  @Post('billing/checkout')
  @HttpCode(200)
  @RequireAuth({ permission: 'billing.manage' })
  async checkout(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    await this.rl.hit(`checkout:tenant:${a.tenant!.id}`, 10, 3600);
    const { planId, interval } = parse(CheckoutRequest, body);
    return this.billing.checkout(a, planId, interval, req.requestId);
  }

  /** Called by the portal after the checkout modal closes: asks the gateway (never the browser) for state. */
  @Post('billing/sync')
  @HttpCode(200)
  @RequireAuth({ permission: 'billing.read' })
  async sync(@CurrentAuth() a: AuthContext) {
    await this.rl.hit(`sync:tenant:${a.tenant!.id}`, 30, 600);
    await this.billing.sync(a.tenant!.id);
    return this.billing.status(a);
  }

  @Post('billing/cancel')
  @HttpCode(200)
  @RequireAuth({ permission: 'billing.manage' })
  async cancel(@CurrentAuth() a: AuthContext, @Req() req: Request) {
    await this.billing.cancel(a, req.requestId);
    return { status: 'ok', message: 'Your plan will end at the close of the current billing period.' };
  }

  @Post('webhooks/payments')
  @HttpCode(200)
  async webhook(
    @Req() req: Request,
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Headers('x-razorpay-event-id') eventId: string | undefined,
  ) {
    return this.billing.handleWebhook(req.rawBody, signature, eventId);
  }
}
