import { Global, Module } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { BotsController } from '../bots/bots.controller.js';
import { BotsService } from '../bots/bots.service.js';
import { AssetsController } from '../bots/assets.controller.js';
import { AssetsService } from '../bots/assets.service.js';
import { ENV, SCANNER } from '../infra/tokens.js';
import { StorageService } from '../storage/storage.service.js';
import { IngestionQueue } from './ingestion.queue.js';
import { IngestionService } from './ingestion.service.js';
import { KnowledgeController } from './knowledge.controller.js';
import { KnowledgeService } from './knowledge.service.js';
import { RetrievalService } from './retrieval.service.js';
import { ClamAvScanner, NoScanner, type MalwareScanner } from './scanner.js';

@Global()
@Module({
  controllers: [BotsController, AssetsController, KnowledgeController],
  providers: [
    BotsService,
    AssetsService,
    StorageService,
    IngestionService,
    IngestionQueue,
    KnowledgeService,
    RetrievalService,
    {
      provide: SCANNER,
      inject: [ENV],
      useFactory: (env: ApiEnv): MalwareScanner =>
        env.MALWARE_SCANNER === 'clamav'
          ? new ClamAvScanner(env.CLAMAV_HOST, env.CLAMAV_PORT)
          : new NoScanner(),
    },
  ],
  exports: [BotsService, AssetsService, RetrievalService, IngestionService, StorageService],
})
export class KnowledgeModule {}
