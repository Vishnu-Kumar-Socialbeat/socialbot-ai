import { Module } from '@nestjs/common';
import { DataCrypto } from '../common/data-crypto.js';
import { WidgetModule } from '../widget/widget.module.js';
import { LeadsController } from './leads.controller.js';
import { LeadsService } from './leads.service.js';
import { SummaryQueue } from './summary.queue.js';
import { SummaryService } from './summary.service.js';

@Module({
  imports: [WidgetModule],
  controllers: [LeadsController],
  providers: [DataCrypto, LeadsService, SummaryService, SummaryQueue],
  exports: [LeadsService, SummaryService, SummaryQueue],
})
export class LeadsModule {}
