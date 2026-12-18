import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ErrorFilter } from './common/error.filter.js';
import { HealthController } from './health/health.controller.js';
import { InfraModule } from './infra/infra.module.js';
import { AuthModule } from './auth/auth.module.js';
import { TenantsModule } from './tenants/tenants.module.js';
import { BillingModule } from './billing/billing.module.js';
import { AiModule } from './ai/ai.module.js';
import { KnowledgeModule } from './knowledge/knowledge.module.js';
import { WidgetModule } from './widget/widget.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { InboxModule } from './inbox/inbox.module.js';
import { LeadsModule } from './leads/leads.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { DealersModule } from './dealers/dealers.module.js';
import { AdminModule } from './admin/admin.module.js';
import { PrivacyModule } from './privacy/privacy.module.js';

@Module({
  imports: [
    InfraModule,
    AuthModule,
    TenantsModule,
    BillingModule,
    AiModule,
    KnowledgeModule,
    WidgetModule,
    RealtimeModule,
    InboxModule,
    LeadsModule,
    AnalyticsModule,
    DealersModule,
    AdminModule,
    PrivacyModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: ErrorFilter }],
})
export class AppModule {}
