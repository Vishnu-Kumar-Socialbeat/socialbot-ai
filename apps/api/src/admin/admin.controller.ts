import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  AdminFlagRequest,
  AdminTenantsQuery,
  AdminTenantStatusRequest,
  SupportGrantRequest,
} from '@socialbot/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { parse } from '../common/zod.js';
import { AdminService } from './admin.service.js';
import { SupportAccessService } from './support-access.service.js';

const Id = new ParseUUIDPipe();
const AuditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(100),
  before: z.iso.datetime({ offset: true }).optional(),
});

/** Platform console. The guard also requires a TOTP check in this session for every route here (D-033). */
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('summary')
  @RequireAuth({ platform: ['platform_admin', 'finance'] })
  summary() {
    return this.admin.summary();
  }

  @Get('tenants')
  @RequireAuth({ platform: ['platform_admin', 'finance', 'support'] })
  tenants(@CurrentAuth() a: AuthContext, @Query() q: unknown) {
    return this.admin.tenants(parse(AdminTenantsQuery, q), a);
  }

  @Get('tenants/:id')
  @RequireAuth({ platform: ['platform_admin', 'finance', 'support'] })
  tenant(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Req() req: Request) {
    return this.admin.tenant(id, a, req.requestId);
  }

  @Post('tenants/:id/status')
  @HttpCode(200)
  @RequireAuth({ platform: ['platform_admin'] })
  setStatus(
    @CurrentAuth() a: AuthContext,
    @Param('id', Id) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.admin.setStatus(id, parse(AdminTenantStatusRequest, body), a, req.requestId);
  }

  @Get('flags')
  @RequireAuth({ platform: ['platform_admin'] })
  flags() {
    return this.admin.flags();
  }

  @Put('flags')
  @RequireAuth({ platform: ['platform_admin'] })
  setFlag(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    return this.admin.setFlag(parse(AdminFlagRequest, body), a, req.requestId);
  }

  @Get('audit')
  @RequireAuth({ platform: ['platform_admin'] })
  audit(@Query() q: unknown) {
    const { limit, before } = parse(AuditQuery, q);
    return this.admin.audit(limit, before ?? null);
  }
}

/** Workspace side: owners and admins grant or withdraw support access. */
@Controller('support-access')
export class SupportAccessController {
  constructor(private readonly access: SupportAccessService) {}

  @Get()
  @RequireAuth({ permission: 'tenant.update' })
  list(@CurrentAuth() a: AuthContext) {
    return this.access.list(a);
  }

  @Post()
  @RequireAuth({ permission: 'tenant.update' })
  grant(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    return this.access.grant(a, parse(SupportGrantRequest, body), req.requestId);
  }

  @Delete(':id')
  @RequireAuth({ permission: 'tenant.update' })
  revoke(@CurrentAuth() a: AuthContext, @Param('id', Id) id: string, @Req() req: Request) {
    return this.access.revoke(a, id, req.requestId);
  }
}
