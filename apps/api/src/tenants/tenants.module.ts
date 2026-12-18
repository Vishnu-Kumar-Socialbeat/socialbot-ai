import { Global, Module } from '@nestjs/common';
import { EntitlementsService } from './entitlements.service.js';
import { TenantsController } from './tenants.controller.js';
import { TenantsService } from './tenants.service.js';

@Global()
@Module({
  controllers: [TenantsController],
  providers: [TenantsService, EntitlementsService],
  exports: [EntitlementsService],
})
export class TenantsModule {}
