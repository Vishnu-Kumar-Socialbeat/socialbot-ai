import { Module } from '@nestjs/common';
import { AdminController, SupportAccessController } from './admin.controller.js';
import { AdminService } from './admin.service.js';
import { SupportAccessService } from './support-access.service.js';

@Module({
  controllers: [AdminController, SupportAccessController],
  providers: [AdminService, SupportAccessService],
})
export class AdminModule {}
