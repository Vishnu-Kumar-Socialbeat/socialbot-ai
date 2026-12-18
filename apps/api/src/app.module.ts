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

@Module({
  imports: [InfraModule, AuthModule, TenantsModule, BillingModule, AiModule, KnowledgeModule, WidgetModule],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: ErrorFilter }],
})
export class AppModule {}
