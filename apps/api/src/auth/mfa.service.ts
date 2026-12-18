import { Inject, Injectable } from '@nestjs/common';
import { schema, type DbHandle } from '@socialbot/db';
import { eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { DataCrypto } from '../common/data-crypto.js';
import { DB, REDIS } from '../infra/tokens.js';
import type { AuthContext } from './auth.types.js';
import { SessionService } from './session.service.js';
import { newTotpSecret, otpauthUri, STEP_SECONDS, verifyTotp } from './totp.js';

const WRONG = 'That code is not right. Check the time on your phone and try the newest code.';

@Injectable()
export class MfaService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly crypto: DataCrypto,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  private async user(id: string) {
    const [u] = await this.dbh.db
      .select({
        secret: schema.users.mfaSecretEnc,
        enabledAt: schema.users.mfaEnabledAt,
        email: schema.users.email,
      })
      .from(schema.users)
      .where(eq(schema.users.id, id));
    if (!u) throw new AppError('unauthenticated', 'Please sign in.');
    return u;
  }

  private secretOf(enc: string | null) {
    const s = enc ? this.crypto.decrypt(Buffer.from(enc, 'base64')) : null;
    if (!s) throw new AppError('conflict', 'Start authenticator setup first.');
    return s;
  }

  /** Each code works once: the accepted time step is remembered until it can no longer be valid. */
  private async check(userId: string, secret: string, code: string) {
    const step = verifyTotp(secret, code);
    if (step === null) throw new AppError('bad_request', WRONG);
    const fresh = await this.redis.set(`mfa:used:${userId}:${step}`, '1', 'EX', STEP_SECONDS * 3, 'NX');
    if (!fresh) throw new AppError('bad_request', 'That code was already used. Wait for the next one.');
  }

  async setup(a: AuthContext) {
    const u = await this.user(a.user.id);
    if (u.enabledAt) throw new AppError('conflict', 'An authenticator app is already set up.');
    const secret = newTotpSecret();
    await this.dbh.db
      .update(schema.users)
      .set({ mfaSecretEnc: this.crypto.encrypt(secret).toString('base64'), updatedAt: new Date() })
      .where(eq(schema.users.id, a.user.id));
    return { secret, otpauthUri: otpauthUri(secret, u.email) };
  }

  async enable(a: AuthContext, code: string, requestId: string) {
    const u = await this.user(a.user.id);
    if (u.enabledAt) throw new AppError('conflict', 'An authenticator app is already set up.');
    await this.check(a.user.id, this.secretOf(u.secret), code);
    await this.dbh.db
      .update(schema.users)
      .set({ mfaEnabledAt: new Date() })
      .where(eq(schema.users.id, a.user.id));
    await this.sessions.markMfaVerified(a.sessionId);
    await this.record(a, 'user.mfa_enabled', requestId);
    return { mfaEnabled: true };
  }

  async verify(a: AuthContext, code: string, requestId: string) {
    const u = await this.user(a.user.id);
    if (!u.enabledAt) throw new AppError('conflict', 'Set up an authenticator app first.');
    await this.check(a.user.id, this.secretOf(u.secret), code);
    await this.sessions.markMfaVerified(a.sessionId);
    await this.record(a, 'user.mfa_verified', requestId);
    return { mfaVerified: true };
  }

  private record(a: AuthContext, action: string, requestId: string) {
    return this.dbh.db.transaction((tx) =>
      this.audit.record(tx, {
        tenantId: null,
        actorUserId: a.user.id,
        actorType: 'user',
        action,
        targetType: 'user',
        targetId: a.user.id,
        requestId,
      }),
    );
  }
}
