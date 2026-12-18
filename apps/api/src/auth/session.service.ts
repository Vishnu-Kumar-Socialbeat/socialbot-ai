import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { schema, withScope, type DbHandle } from '@socialbot/db';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Response } from 'express';
import { randomToken, sha256, hmac } from '../common/crypto.js';
import { DB, ENV } from '../infra/tokens.js';
import type { AuthContext } from './auth.types.js';

export const SESSION_COOKIE = 'sb_session';
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

/** A TOTP check counts for 12 hours of the session, then platform pages ask again. */
export const MFA_MAX_AGE_MS = 12 * 3600_000;

@Injectable()
export class SessionService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(ENV) private readonly env: ApiEnv,
  ) {}

  async create(userId: string, activeTenantId: string | null, meta: { ip?: string; userAgent?: string }) {
    const token = randomToken(32);
    await this.dbh.db.insert(schema.sessions).values({
      id: sha256(token),
      userId,
      activeTenantId,
      csrfSecret: randomToken(24),
      ipHash: meta.ip ? hmac(this.env.SESSION_SECRET, meta.ip) : null,
      userAgent: meta.userAgent?.slice(0, 300),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    });
    return token;
  }

  setCookie(res: Response, token: string) {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: this.env.COOKIE_SECURE,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_TTL_MS,
    });
  }

  clearCookie(res: Response) {
    res.clearCookie(SESSION_COOKIE, {
      path: '/',
      httpOnly: true,
      secure: this.env.COOKIE_SECURE,
      sameSite: 'lax',
    });
  }

  async revoke(sessionId: string) {
    await this.dbh.db
      .update(schema.sessions)
      .set({ revokedAt: new Date() })
      .where(eq(schema.sessions.id, sessionId));
  }

  async revokeAllForUser(userId: string, exceptSessionId?: string) {
    const rows = await this.dbh.db
      .update(schema.sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(schema.sessions.userId, userId), isNull(schema.sessions.revokedAt)))
      .returning({ id: schema.sessions.id });
    if (exceptSessionId && rows.some((r) => r.id === exceptSessionId)) {
      await this.dbh.db
        .update(schema.sessions)
        .set({ revokedAt: null })
        .where(eq(schema.sessions.id, exceptSessionId));
    }
  }

  async markMfaVerified(sessionId: string) {
    await this.dbh.db
      .update(schema.sessions)
      .set({ mfaVerifiedAt: new Date() })
      .where(eq(schema.sessions.id, sessionId));
  }

  async setActiveTenant(sessionId: string, tenantId: string | null) {
    await this.dbh.db
      .update(schema.sessions)
      .set({ activeTenantId: tenantId })
      .where(eq(schema.sessions.id, sessionId));
  }

  /** Resolve a cookie token into an auth context. Tenant role is re-read every request (role changes apply at once). */
  async resolve(token: string | undefined): Promise<AuthContext | null> {
    if (!token || token.length > 200) return null;
    const id = sha256(token);
    const [row] = await this.dbh.db
      .select({ s: schema.sessions, u: schema.users })
      .from(schema.sessions)
      .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
      .where(
        and(
          eq(schema.sessions.id, id),
          isNull(schema.sessions.revokedAt),
          gt(schema.sessions.expiresAt, new Date()),
        ),
      );
    if (!row || row.u.disabledAt) return null;

    let tenant: AuthContext['tenant'] = null;
    if (row.s.activeTenantId) {
      tenant = await withScope(
        this.dbh.db,
        { tenantId: row.s.activeTenantId, userId: row.u.id },
        async (tx) => {
          const [m] = await tx
            .select({ role: schema.memberships.role, t: schema.tenants })
            .from(schema.memberships)
            .innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId))
            .where(
              and(
                eq(schema.memberships.userId, row.u.id),
                eq(schema.memberships.tenantId, row.s.activeTenantId!),
                eq(schema.memberships.status, 'active'),
              ),
            );
          return m ? { id: m.t.id, name: m.t.name, slug: m.t.slug, status: m.t.status, role: m.role } : null;
        },
      );
    }
    return {
      sessionId: id,
      csrfToken: row.s.csrfSecret,
      user: {
        id: row.u.id,
        email: row.u.email,
        name: row.u.name,
        emailVerified: !!row.u.emailVerifiedAt,
        platformRole: row.u.platformRole,
        mfaEnabled: !!row.u.mfaEnabledAt,
        mfaVerified:
          !!row.u.mfaEnabledAt &&
          !!row.s.mfaVerifiedAt &&
          Date.now() - row.s.mfaVerifiedAt.getTime() < MFA_MAX_AGE_MS,
      },
      tenant,
    };
  }
}
