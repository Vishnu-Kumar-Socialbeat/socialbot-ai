import { Inject, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import type { ApiEnv } from '@socialbot/config';
import type { RegisterRequest } from '@socialbot/contracts';
import { schema, withScope, type DbHandle } from '@socialbot/db';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { AppError } from '../common/app-error.js';
import { randomToken, sha256 } from '../common/crypto.js';
import { AuditService } from '../audit/audit.service.js';
import { MailService } from '../mail/mail.service.js';
import { DB, ENV } from '../infra/tokens.js';
import { SessionService } from './session.service.js';

const VERIFY_TTL_MS = 24 * 3600 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
// Pre-computed at boot; used to equalise timing when the email does not exist.
const DUMMY_HASH_PROMISE = hash('timing-equaliser-not-a-real-password');

export function slugify(name: string) {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'workspace'}-${randomToken(3)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, 'x')}`;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(ENV) private readonly env: ApiEnv,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  private async findUserByEmail(email: string) {
    const [u] = await this.dbh.db
      .select()
      .from(schema.users)
      .where(sql`lower(${schema.users.email}) = ${email.toLowerCase()}`);
    return u ?? null;
  }

  /**
   * Creates user + pending tenant + owner membership atomically, then emails a verification link.
   * Enumeration-safe: an existing email gets a notice email and the caller sees the same response.
   */
  async register(input: RegisterRequest, requestId: string) {
    const existing = await this.findUserByEmail(input.email);
    if (existing) {
      const { text, html } = this.mail.render({
        heading: 'Someone tried to register with your email',
        intro:
          'An account with this email already exists on SocialBot AI. If this was you, sign in or reset your password. If not, you can ignore this message.',
        cta: { label: 'Sign in', url: `${this.env.WEB_ORIGIN}/login` },
      });
      await this.mail.send({ to: existing.email, subject: 'Your SocialBot AI account', text, html });
      return;
    }
    const passwordHash = await hash(input.password);
    const tenantId = randomUUID();
    const userId = randomUUID();
    const token = randomToken(32);
    try {
      await withScope(this.dbh.db, { tenantId, userId }, async (tx) => {
        await tx.insert(schema.users).values({
          id: userId,
          email: input.email,
          name: input.name,
          phone: input.phone,
          passwordHash,
        });
        await tx.insert(schema.tenants).values({
          id: tenantId,
          name: input.companyName,
          slug: slugify(input.companyName),
          website: input.website,
          industry: input.industry,
          billingAddress: input.billingAddress ?? null,
          gstin: input.gstin ?? null,
          status: 'pending',
        });
        await tx.insert(schema.memberships).values({ tenantId, userId, role: 'owner' });
        await tx.insert(schema.emailTokens).values({
          userId,
          purpose: 'verify_email',
          tokenHash: sha256(token),
          expiresAt: new Date(Date.now() + VERIFY_TTL_MS),
        });
        await this.audit.record(tx, {
          tenantId,
          actorUserId: userId,
          actorType: 'user',
          action: 'tenant.registered',
          targetType: 'tenant',
          targetId: tenantId,
          requestId,
        });
      });
    } catch (e) {
      // Concurrent registration with the same email: unique index wins, respond identically.
      if ((e as { cause?: { code?: string } }).cause?.code === '23505') return;
      throw e;
    }
    await this.sendVerification(input.email, input.name, token);
  }

  private async sendVerification(email: string, name: string, token: string) {
    const url = `${this.env.WEB_ORIGIN}/verify-email?token=${encodeURIComponent(token)}`;
    const { text, html } = this.mail.render({
      heading: `Confirm your email, ${name.split(' ')[0]}`,
      intro:
        'Confirm your email address to finish setting up your SocialBot AI workspace. This link expires in 24 hours.',
      cta: { label: 'Confirm email', url },
      footer: "If you didn't create an account, ignore this email.",
    });
    await this.mail.send({ to: email, subject: 'Confirm your email for SocialBot AI', text, html });
  }

  async resendVerification(email: string) {
    const user = await this.findUserByEmail(email);
    if (!user || user.emailVerifiedAt) return;
    const token = randomToken(32);
    await this.dbh.db.insert(schema.emailTokens).values({
      userId: user.id,
      purpose: 'verify_email',
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + VERIFY_TTL_MS),
    });
    await this.sendVerification(user.email, user.name, token);
  }

  /** Consumes a single-use token atomically. Returns the user id or throws. */
  private async consumeToken(token: string, purpose: 'verify_email' | 'reset_password') {
    const [row] = await this.dbh.db
      .update(schema.emailTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(schema.emailTokens.tokenHash, sha256(token)),
          eq(schema.emailTokens.purpose, purpose),
          isNull(schema.emailTokens.usedAt),
          gt(schema.emailTokens.expiresAt, new Date()),
        ),
      )
      .returning({ userId: schema.emailTokens.userId });
    if (!row) throw new AppError('bad_request', 'This link is invalid or has expired. Request a new one.');
    return row.userId;
  }

  async verifyEmail(token: string, meta: { ip?: string; userAgent?: string }) {
    const userId = await this.consumeToken(token, 'verify_email');
    await this.dbh.db
      .update(schema.users)
      .set({ emailVerifiedAt: sql`coalesce(${schema.users.emailVerifiedAt}, now())` })
      .where(eq(schema.users.id, userId));
    const tenantId = await this.firstTenantId(userId);
    return this.sessions.create(userId, tenantId, meta);
  }

  private async firstTenantId(userId: string) {
    return withScope(this.dbh.db, { userId }, async (tx) => {
      const [m] = await tx
        .select({ tenantId: schema.memberships.tenantId })
        .from(schema.memberships)
        .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.status, 'active')))
        .orderBy(schema.memberships.createdAt)
        .limit(1);
      return m?.tenantId ?? null;
    });
  }

  async login(email: string, password: string, meta: { ip?: string; userAgent?: string }) {
    const user = await this.findUserByEmail(email);
    const ok = user?.passwordHash
      ? await verify(user.passwordHash, password)
      : (await verify(await DUMMY_HASH_PROMISE, password), false);
    if (!user || !ok || user.disabledAt)
      throw new AppError('unauthenticated', 'Email or password is incorrect.');
    await this.dbh.db
      .update(schema.users)
      .set({ lastLoginAt: new Date() })
      .where(eq(schema.users.id, user.id));
    return this.sessions.create(user.id, await this.firstTenantId(user.id), meta);
  }

  async forgotPassword(email: string) {
    const user = await this.findUserByEmail(email);
    if (!user || user.disabledAt) return;
    const token = randomToken(32);
    await this.dbh.db.insert(schema.emailTokens).values({
      userId: user.id,
      purpose: 'reset_password',
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + RESET_TTL_MS),
    });
    const { text, html } = this.mail.render({
      heading: 'Reset your password',
      intro: 'Use the link below to choose a new password. It expires in 60 minutes and can be used once.',
      cta: {
        label: 'Reset password',
        url: `${this.env.WEB_ORIGIN}/reset-password?token=${encodeURIComponent(token)}`,
      },
      footer: "If you didn't ask for this, you can ignore this email. Your password stays the same.",
    });
    await this.mail.send({ to: user.email, subject: 'Reset your SocialBot AI password', text, html });
  }

  /** Resets the password and revokes every existing session. Reset also proves email ownership. */
  async resetPassword(token: string, password: string) {
    const userId = await this.consumeToken(token, 'reset_password');
    await this.dbh.db
      .update(schema.users)
      .set({
        passwordHash: await hash(password),
        emailVerifiedAt: sql`coalesce(${schema.users.emailVerifiedAt}, now())`,
      })
      .where(eq(schema.users.id, userId));
    await this.sessions.revokeAllForUser(userId);
  }

  async listTenants(userId: string) {
    return withScope(this.dbh.db, { userId }, (tx) =>
      tx
        .select({ id: schema.tenants.id, name: schema.tenants.name, role: schema.memberships.role })
        .from(schema.memberships)
        .innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId))
        .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.status, 'active')))
        .orderBy(schema.tenants.name),
    );
  }
}
