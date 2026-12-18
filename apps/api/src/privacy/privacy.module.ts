import { Module } from '@nestjs/common';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { ExportQueue } from './export.queue.js';
import { ExportService } from './export.service.js';
import { PrivacyController } from './privacy.controller.js';
import { PrivacyService } from './privacy.service.js';

@Module({
  imports: [KnowledgeModule],
  controllers: [PrivacyController],
  providers: [ExportService, ExportQueue, PrivacyService],
  exports: [ExportService, PrivacyService],
})
export class PrivacyModule {}
