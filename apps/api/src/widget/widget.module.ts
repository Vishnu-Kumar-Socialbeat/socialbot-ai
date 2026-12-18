import { Module } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { DomainsController } from '../domains/domains.controller.js';
import { DomainsService } from '../domains/domains.service.js';
import { NetworkDomainProbe } from '../domains/verifier.js';
import { DOMAIN_PROBE, ENV } from '../infra/tokens.js';
import { WidgetController } from './widget.controller.js';
import { WidgetService } from './widget.service.js';

@Module({
  controllers: [DomainsController, WidgetController],
  providers: [
    DomainsService,
    WidgetService,
    {
      provide: DOMAIN_PROBE,
      inject: [ENV],
      useFactory: (env: ApiEnv) => new NetworkDomainProbe(env.CRAWL_USER_AGENT, env.CRAWL_ALLOW_PRIVATE),
    },
  ],
})
export class WidgetModule {}
