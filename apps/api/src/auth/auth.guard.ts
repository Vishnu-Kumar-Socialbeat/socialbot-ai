import { CanActivate, ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiEnv } from '@socialbot/config';
import { can, type Permission } from '@socialbot/contracts';
import type { Request } from 'express';
import { AppError } from '../common/app-error.js';
import { safeEqual } from '../common/crypto.js';
import { ENV } from '../infra/tokens.js';
import { ACTIVE_STATUSES } from '../tenants/entitlements.service.js';
import { SESSION_COOKIE, SessionService } from './session.service.js';

export interface AuthRequirement {
  permission?: Permission;
  /** Require a verified email (default true). */
  verified?: boolean;
  /** Require an active tenant context (implied by permission). */
  tenant?: boolean;
  /** Require a paid-up workspace (active, past_due or grace). Suspended/cancelled/pending are read-only. */
  active?: boolean;
  /** Platform roles allowed (admin routes). */
  platform?: ('platform_admin' | 'finance' | 'support')[];
}

export const AUTH_KEY = 'sb:auth';
export const RequireAuth = (req: AuthRequirement = {}) => SetMetadata(AUTH_KEY, req);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    @Inject(ENV) private readonly env: ApiEnv,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const reqMeta = this.reflector.getAllAndOverride<AuthRequirement | undefined>(AUTH_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!reqMeta) return true; // public route
    const req = ctx.switchToHttp().getRequest<Request>();
    const auth = await this.sessions.resolve(req.cookies?.[SESSION_COOKIE]);
    if (!auth) throw new AppError('unauthenticated', 'Please sign in.');
    req.auth = auth;

    if (!SAFE_METHODS.has(req.method)) {
      const origin = req.header('origin');
      if (origin && origin !== this.env.WEB_ORIGIN)
        throw new AppError('csrf_failed', 'Request origin not allowed.');
      const header = req.header('x-csrf-token') ?? '';
      if (!safeEqual(header, auth.csrfToken))
        throw new AppError('csrf_failed', 'Your session token is missing or expired. Refresh and try again.');
    }
    if (reqMeta.platform) {
      if (!reqMeta.platform.includes(auth.user.platformRole as never))
        throw new AppError('forbidden', 'Not allowed.');
      // Platform staff must pass an authenticator check in this session (D-033).
      if (!auth.user.mfaVerified)
        throw new AppError(
          'mfa_required',
          auth.user.mfaEnabled
            ? 'Enter the code from your authenticator app to continue.'
            : 'Set up an authenticator app to use the admin console.',
        );
      return true;
    }
    if ((reqMeta.verified ?? true) && !auth.user.emailVerified) {
      throw new AppError('forbidden', 'Verify your email address to continue.');
    }
    if (reqMeta.permission || reqMeta.tenant) {
      if (!auth.tenant) throw new AppError('forbidden', 'Select a workspace first.');
      if (reqMeta.permission && !can(auth.tenant.role, reqMeta.permission)) {
        throw new AppError('forbidden', 'Your role does not allow this action.');
      }
      if (reqMeta.active && !ACTIVE_STATUSES.has(auth.tenant.status)) {
        throw new AppError(
          'payment_required',
          auth.tenant.status === 'pending'
            ? 'Activate a plan to use this feature.'
            : 'This workspace is read-only until billing is resolved.',
        );
      }
    }
    return true;
  }
}
