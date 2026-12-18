import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from './auth.types.js';

export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<Request>();
  if (!req.auth) throw new Error('CurrentAuth used on a route without RequireAuth');
  return req.auth;
});

/** Narrow helper: tenant-scoped handlers always have a tenant after the guard. */
export function tenantOf(auth: AuthContext) {
  if (!auth.tenant) throw new Error('tenant context missing');
  return auth.tenant;
}
