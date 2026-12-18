import { Module } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { DomainsController } from '../domains/domains.controller.js';
import { DomainsService } from '../domains/domains.service.js';
import { NetworkDomainProbe } from '../domains/verifier.js';
import { DOMAIN_PROBE, ENV } from '../infra/tokens.js';
import { TriggersController } from './triggers.controller.js';
import { TriggersService } from './triggers.service.js';
import { WidgetController } from './widget.controller.js';
import { WidgetService } from './widget.service.js';

@Module({
  controllers: [DomainsController, TriggersController, WidgetController],
  providers: [
    DomainsService,
    TriggersService,
    WidgetService,
    {
      provide: DOMAIN_PROBE,
      inject: [ENV],
      useFactory: (env: ApiEnv) => new NetworkDomainProbe(env.CRAWL_USER_AGENT, env.CRAWL_ALLOW_PRIVATE),
    },
  ],
  exports: [WidgetService],
})
export class WidgetModule {}
