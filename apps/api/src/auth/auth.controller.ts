import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  ForgotPasswordRequest,
  LoginRequest,
  MfaCodeRequest,
  RegisterRequest,
  ResendVerificationRequest,
  ResetPasswordRequest,
  SwitchTenantRequest,
  VerifyEmailRequest,
  type MeResponse,
} from '@socialbot/contracts';
import type { Request, Response } from 'express';
import { AppError } from '../common/app-error.js';
import { sha256 } from '../common/crypto.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { parse } from '../common/zod.js';
import { AuthService } from './auth.service.js';
import { RequireAuth } from './auth.guard.js';
import { CurrentAuth } from './current.js';
import type { AuthContext } from './auth.types.js';
import { MfaService } from './mfa.service.js';
import { SessionService } from './session.service.js';

const meta = (req: Request) => ({ ip: req.ip, userAgent: req.header('user-agent') });
const GENERIC_SENT = {
  status: 'ok',
  message: 'If the details are valid, we have sent an email with the next step.',
};

@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly rl: RateLimitService,
    private readonly mfa: MfaService,
  ) {}

  @Post('auth/register')
  @HttpCode(202)
  async register(@Body() body: unknown, @Req() req: Request) {
    await this.rl.hit(`register:ip:${sha256(req.ip ?? '')}`, 10, 3600);
    const input = parse(RegisterRequest, body);
    await this.rl.hit(`register:email:${sha256(input.email)}`, 3, 3600);
    await this.auth.register(input, req.requestId);
    return { status: 'ok', message: 'Check your inbox to confirm your email address.' };
  }

  @Post('auth/verify-email')
  async verify(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.rl.hit(`verify:ip:${sha256(req.ip ?? '')}`, 30, 3600);
    const { token } = parse(VerifyEmailRequest, body);
    const sessionToken = await this.auth.verifyEmail(token, meta(req));
    this.sessions.setCookie(res, sessionToken);
    return { status: 'verified' };
  }

  @Post('auth/resend-verification')
  @HttpCode(202)
  async resend(@Body() body: unknown, @Req() req: Request) {
    const { email } = parse(ResendVerificationRequest, body);
    await this.rl.hit(`resend:email:${sha256(email)}`, 3, 3600);
    await this.rl.hit(`resend:ip:${sha256(req.ip ?? '')}`, 10, 3600);
    await this.auth.resendVerification(email);
    return GENERIC_SENT;
  }

  @Post('auth/login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { email, password } = parse(LoginRequest, body);
    await this.rl.hit(`login:ip:${sha256(req.ip ?? '')}`, 30, 900);
    await this.rl.hit(`login:email:${sha256(email)}`, 10, 900);
    const token = await this.auth.login(email, password, meta(req));
    this.sessions.setCookie(res, token);
    return { status: 'ok' };
  }

  @Post('auth/logout')
  @HttpCode(200)
  @RequireAuth({ verified: false })
  async logout(@CurrentAuth() a: AuthContext, @Res({ passthrough: true }) res: Response) {
    await this.sessions.revoke(a.sessionId);
    this.sessions.clearCookie(res);
    return { status: 'ok' };
  }

  @Post('auth/forgot-password')
  @HttpCode(202)
  async forgot(@Body() body: unknown, @Req() req: Request) {
    const { email } = parse(ForgotPasswordRequest, body);
    await this.rl.hit(`forgot:email:${sha256(email)}`, 3, 3600);
    await this.rl.hit(`forgot:ip:${sha256(req.ip ?? '')}`, 10, 3600);
    await this.auth.forgotPassword(email);
    return GENERIC_SENT;
  }

  @Post('auth/reset-password')
  @HttpCode(200)
  async reset(@Body() body: unknown, @Req() req: Request) {
    await this.rl.hit(`reset:ip:${sha256(req.ip ?? '')}`, 20, 3600);
    const { token, password } = parse(ResetPasswordRequest, body);
    await this.auth.resetPassword(token, password);
    return { status: 'ok', message: 'Password updated. Sign in with your new password.' };
  }

  @Get('me')
  @RequireAuth({ verified: false })
  async me(@CurrentAuth() a: AuthContext): Promise<MeResponse> {
    return {
      user: a.user,
      activeTenant: a.tenant
        ? { ...a.tenant, status: a.tenant.status as NonNullable<MeResponse['activeTenant']>['status'] }
        : null,
      tenants: await this.auth.listTenants(a.user.id),
      csrfToken: a.csrfToken,
    };
  }

  /** Authenticator app (TOTP). Required for platform staff; available to every account. */
  @Post('me/mfa/setup')
  @HttpCode(200)
  @RequireAuth()
  async mfaSetup(@CurrentAuth() a: AuthContext) {
    await this.rl.hit(`mfa:setup:${a.user.id}`, 10, 3600);
    return this.mfa.setup(a);
  }

  @Post('me/mfa/enable')
  @HttpCode(200)
  @RequireAuth()
  async mfaEnable(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    await this.rl.hit(`mfa:try:${a.user.id}`, 10, 900);
    const { code } = parse(MfaCodeRequest, body);
    return this.mfa.enable(a, code, req.requestId);
  }

  @Post('auth/mfa/verify')
  @HttpCode(200)
  @RequireAuth()
  async mfaVerify(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    await this.rl.hit(`mfa:try:${a.user.id}`, 10, 900);
    const { code } = parse(MfaCodeRequest, body);
    return this.mfa.verify(a, code, req.requestId);
  }

  @Post('me/switch-tenant')
  @HttpCode(200)
  @RequireAuth({ verified: false })
  async switchTenant(@CurrentAuth() a: AuthContext, @Body() body: unknown) {
    const { tenantId } = parse(SwitchTenantRequest, body);
    const tenants = await this.auth.listTenants(a.user.id);
    if (!tenants.some((t) => t.id === tenantId))
      throw new AppError('forbidden', 'You are not a member of that workspace.');
    await this.sessions.setActiveTenant(a.sessionId, tenantId);
    return { status: 'ok' };
  }
}
