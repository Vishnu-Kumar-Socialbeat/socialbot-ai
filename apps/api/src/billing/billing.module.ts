import { Global, Module } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { ENV, PAYMENTS } from '../infra/tokens.js';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';
import type { PaymentGateway } from './gateway.js';
import { RazorpayGateway } from './razorpay.gateway.js';
import { QuotaAlertService } from './quota-alerts.service.js';
import { UsageService } from './usage.service.js';

@Global()
@Module({
  controllers: [BillingController],
  providers: [
    BillingService,
    UsageService,
    QuotaAlertService,
    {
      provide: PAYMENTS,
      inject: [ENV],
      useFactory: (env: ApiEnv): PaymentGateway | null =>
        env.PAYMENTS_PROVIDER === 'razorpay'
          ? new RazorpayGateway({
              keyId: env.RAZORPAY_KEY_ID!,
              keySecret: env.RAZORPAY_KEY_SECRET!,
              webhookSecret: env.RAZORPAY_WEBHOOK_SECRET!,
              mode: env.PAYMENTS_MODE,
              apiBase: env.RAZORPAY_API_BASE,
            })
          : null,
    },
  ],
  exports: [BillingService, UsageService, QuotaAlertService],
})
export class BillingModule {}
