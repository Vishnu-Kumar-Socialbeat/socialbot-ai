import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  AcceptInviteRequest,
  BillingAddress,
  Gstin,
  InviteRequest,
  UpdateMemberRoleRequest,
} from '@socialbot/contracts';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { RateLimitService } from '../common/rate-limit.service.js';
import { sha256 } from '../common/crypto.js';
import { parse } from '../common/zod.js';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { SESSION_COOKIE, SessionService } from '../auth/session.service.js';
import { TenantsService } from './tenants.service.js';

const UpdateTenant = z
  .object({
    name: z.string().trim().min(2).max(120),
    website: z.url({ protocol: /^https?$/ }),
    industry: z.string().trim().min(2).max(80),
    billingAddress: BillingAddress.nullable(),
    gstin: Gstin.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

const publicTenant = (t: Awaited<ReturnType<TenantsService['get']>>) => ({
  id: t.id,
  name: t.name,
  slug: t.slug,
  website: t.website,
  industry: t.industry,
  status: t.status,
  billingAddress: t.billingAddress,
  gstin: t.gstin,
  createdAt: t.createdAt,
});

@Controller()
export class TenantsController {
  constructor(
    private readonly tenants: TenantsService,
    private readonly sessions: SessionService,
    private readonly rl: RateLimitService,
  ) {}

  @Get('tenant')
  @RequireAuth({ permission: 'tenant.read' })
  async get(@CurrentAuth() a: AuthContext) {
    return publicTenant(await this.tenants.get(a));
  }

  @Patch('tenant')
  @RequireAuth({ permission: 'tenant.update' })
  async update(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    return publicTenant(await this.tenants.update(a, parse(UpdateTenant, body), req.requestId));
  }

  @Get('members')
  @RequireAuth({ permission: 'members.read' })
  members(@CurrentAuth() a: AuthContext) {
    return this.tenants.listMembers(a);
  }

  @Post('invitations')
  @HttpCode(201)
  @RequireAuth({ permission: 'members.manage' })
  async invite(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    await this.rl.hit(`invite:tenant:${a.tenant!.id}`, 50, 3600);
    const { email, role } = parse(InviteRequest, body);
    await this.tenants.invite(a, email, role, req.requestId);
    return { status: 'ok' };
  }

  @Delete('invitations/:id')
  @RequireAuth({ permission: 'members.manage' })
  async revoke(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    await this.tenants.revokeInvitation(a, id, req.requestId);
    return { status: 'ok' };
  }

  @Post('invitations/accept')
  @HttpCode(200)
  async accept(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.rl.hit(`accept:ip:${sha256(req.ip ?? '')}`, 20, 3600);
    const input = parse(AcceptInviteRequest, body);
    const current = await this.sessions.resolve(req.cookies?.[SESSION_COOKIE]);
    const r = await this.tenants.acceptInvitation(input.token, input, current);
    if (current) {
      await this.sessions.setActiveTenant(current.sessionId, r.tenantId);
    } else {
      const token = await this.sessions.create(r.userId, r.tenantId, {
        ip: req.ip,
        userAgent: req.header('user-agent'),
      });
      this.sessions.setCookie(res, token);
    }
    return { status: 'ok', tenantId: r.tenantId };
  }

  @Patch('members/:id')
  @RequireAuth({ permission: 'members.manage' })
  async changeRole(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const { role } = parse(UpdateMemberRoleRequest, body);
    await this.tenants.changeRole(a, id, role, req.requestId);
    return { status: 'ok' };
  }

  @Delete('members/:id')
  @RequireAuth({ permission: 'members.manage' })
  async remove(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    await this.tenants.removeMember(a, id, req.requestId);
    return { status: 'ok' };
  }
}
