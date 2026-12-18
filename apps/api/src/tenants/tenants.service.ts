import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import type { TenantRole } from '@socialbot/contracts';
import { schema, withScope, type DbHandle } from '@socialbot/db';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { hash } from '@node-rs/argon2';
import { AppError } from '../common/app-error.js';
import { randomToken, sha256 } from '../common/crypto.js';
import { AuditService } from '../audit/audit.service.js';
import { MailService } from '../mail/mail.service.js';
import { SessionService } from '../auth/session.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { DB, ENV } from '../infra/tokens.js';
import { ACTIVE_STATUSES, EntitlementsService } from './entitlements.service.js';

const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;

@Injectable()
export class TenantsService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(ENV) private readonly env: ApiEnv,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly sessions: SessionService,
    private readonly ents: EntitlementsService,
  ) {}

  private scope<T>(a: AuthContext, fn: Parameters<typeof withScope<T>>[2]) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }

  get(a: AuthContext) {
    return this.scope(a, async (tx) => {
      const [t] = await tx.select().from(schema.tenants).where(eq(schema.tenants.id, a.tenant!.id));
      return t!;
    });
  }

  update(a: AuthContext, patch: Partial<typeof schema.tenants.$inferInsert>, requestId: string) {
    return this.scope(a, async (tx) => {
      const [t] = await tx
        .update(schema.tenants)
        .set(patch)
        .where(eq(schema.tenants.id, a.tenant!.id))
        .returning();
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'tenant.updated',
        metadata: { fields: Object.keys(patch) },
        requestId,
      });
      return t!;
    });
  }

  listMembers(a: AuthContext) {
    return this.scope(a, async (tx) => {
      const members = await tx
        .select({
          id: schema.memberships.id,
          userId: schema.users.id,
          name: schema.users.name,
          email: schema.users.email,
          role: schema.memberships.role,
          status: schema.memberships.status,
          createdAt: schema.memberships.createdAt,
        })
        .from(schema.memberships)
        .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
        // Explicit tenant filter: the membership_self_read policy also exposes the caller's other memberships.
        .where(eq(schema.memberships.tenantId, a.tenant!.id))
        .orderBy(schema.memberships.createdAt);
      const invitations = await tx
        .select({
          id: schema.invitations.id,
          email: schema.invitations.email,
          role: schema.invitations.role,
          expiresAt: schema.invitations.expiresAt,
          createdAt: schema.invitations.createdAt,
        })
        .from(schema.invitations)
        .where(
          and(
            eq(schema.invitations.tenantId, a.tenant!.id),
            isNull(schema.invitations.acceptedAt),
            isNull(schema.invitations.revokedAt),
            gt(schema.invitations.expiresAt, new Date()),
          ),
        );
      return { members, invitations };
    });
  }

  async invite(a: AuthContext, email: string, role: Exclude<TenantRole, 'owner'>, requestId: string) {
    const token = randomToken(32);
    await this.scope(a, async (tx) => {
      const tenantId = a.tenant!.id;
      // Serialise seat checks per tenant to avoid concurrent invites exceeding seats.
      await tx.execute(sql`select id from tenants where id = ${tenantId} for update`);
      const [t] = await tx
        .select({ status: schema.tenants.status })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId));
      if (!ACTIVE_STATUSES.has(t!.status)) {
        throw new AppError('payment_required', 'Activate a plan before inviting teammates.');
      }
      const seats = await this.ents.limit(tx, tenantId, 'seats');
      const [{ used }] = (
        await tx.execute<{ used: number }>(sql`
        select (select count(*) from memberships where tenant_id = ${tenantId} and status = 'active')::int
             + (select count(*) from invitations where accepted_at is null and revoked_at is null and expires_at > now())::int as used`)
      ).rows as [{ used: number }];
      if (seats === undefined || (seats !== null && used >= seats)) {
        throw new AppError(
          'quota_exceeded',
          `Your plan includes ${seats ?? 0} seats. Upgrade to add more teammates.`,
        );
      }
      const [dupe] = await tx
        .execute<{ n: number }>(
          sql`
        select 1 as n from memberships m join users u on u.id = m.user_id where m.tenant_id = ${tenantId} and lower(u.email) = ${email}
        union all select 1 from invitations where lower(email) = ${email} and accepted_at is null and revoked_at is null and expires_at > now()`,
        )
        .then((r) => r.rows);
      if (dupe)
        throw new AppError('conflict', 'This person is already a member or has a pending invitation.');
      const [inv] = await tx
        .insert(schema.invitations)
        .values({
          tenantId,
          email,
          role,
          tokenHash: sha256(token),
          invitedBy: a.user.id,
          expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        })
        .returning({ id: schema.invitations.id });
      await this.audit.record(tx, {
        tenantId,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'member.invited',
        targetType: 'invitation',
        targetId: inv!.id,
        metadata: { role },
        requestId,
      });
    });
    const { text, html } = this.mail.render({
      heading: `Join ${a.tenant!.name} on SocialBot AI`,
      intro: `${a.user.name} invited you to join as ${role}. This invitation expires in 7 days.`,
      cta: {
        label: 'Accept invitation',
        url: `${this.env.WEB_ORIGIN}/accept-invite?token=${encodeURIComponent(token)}`,
      },
    });
    await this.mail.send({ to: email, subject: `Invitation to ${a.tenant!.name}`, text, html });
  }

  revokeInvitation(a: AuthContext, id: string, requestId: string) {
    return this.scope(a, async (tx) => {
      const [r] = await tx
        .update(schema.invitations)
        .set({ revokedAt: new Date() })
        .where(and(eq(schema.invitations.id, id), isNull(schema.invitations.acceptedAt)))
        .returning({ id: schema.invitations.id });
      if (!r) throw new AppError('not_found', 'Invitation not found.');
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'member.invitation_revoked',
        targetId: id,
        requestId,
      });
    });
  }

  /**
   * Accept an invitation. New email → creates a verified user (the link proves inbox ownership).
   * Existing account → caller must be signed in as that email.
   */
  async acceptInvitation(
    token: string,
    input: { name?: string; password?: string },
    current: AuthContext | null,
  ) {
    const res = await this.dbh.db.execute<{
      invitation_id: string;
      tenant_id: string;
      email: string;
      role: TenantRole;
      expires_at: Date;
      accepted_at: Date | null;
      revoked_at: Date | null;
    }>(sql`select * from resolve_invitation(${sha256(token)})`);
    const inv = res.rows[0];
    if (!inv || inv.accepted_at || inv.revoked_at || new Date(inv.expires_at) < new Date()) {
      throw new AppError('bad_request', 'This invitation is invalid or has expired. Ask for a new one.');
    }
    const [existing] = await this.dbh.db
      .select()
      .from(schema.users)
      .where(sql`lower(${schema.users.email}) = ${inv.email.toLowerCase()}`);
    let userId: string;
    let createdUser = false;
    if (existing) {
      if (!current || current.user.id !== existing.id) {
        throw new AppError(
          'unauthenticated',
          'Sign in with the invited email address to accept this invitation.',
        );
      }
      userId = existing.id;
    } else {
      if (!input.name || !input.password)
        throw new AppError('validation_failed', 'Enter your name and a password.', [
          ...(input.name ? [] : [{ path: 'name', message: 'Required' }]),
          ...(input.password ? [] : [{ path: 'password', message: 'Required' }]),
        ]);
      const [u] = await this.dbh.db
        .insert(schema.users)
        .values({
          email: inv.email,
          name: input.name,
          passwordHash: await hash(input.password),
          emailVerifiedAt: new Date(),
        })
        .returning({ id: schema.users.id });
      userId = u!.id;
      createdUser = true;
    }
    await withScope(this.dbh.db, { tenantId: inv.tenant_id, userId }, async (tx) => {
      const [claimed] = await tx
        .update(schema.invitations)
        .set({ acceptedAt: new Date() })
        .where(and(eq(schema.invitations.id, inv.invitation_id), isNull(schema.invitations.acceptedAt)))
        .returning({ id: schema.invitations.id });
      if (!claimed) throw new AppError('conflict', 'This invitation was already used.');
      await tx
        .insert(schema.memberships)
        .values({ tenantId: inv.tenant_id, userId, role: inv.role })
        .onConflictDoUpdate({
          target: [schema.memberships.tenantId, schema.memberships.userId],
          set: { role: inv.role, status: 'active' },
        });
      await this.audit.record(tx, {
        tenantId: inv.tenant_id,
        actorUserId: userId,
        actorType: 'user',
        action: 'member.joined',
        metadata: { role: inv.role },
      });
    });
    return { userId, tenantId: inv.tenant_id, createdUser };
  }

  async changeRole(
    a: AuthContext,
    membershipId: string,
    role: Exclude<TenantRole, 'owner'>,
    requestId: string,
  ) {
    const userId = await this.scope(a, async (tx) => {
      const [m] = await tx
        .select()
        .from(schema.memberships)
        .where(and(eq(schema.memberships.id, membershipId), eq(schema.memberships.tenantId, a.tenant!.id)));
      if (!m) throw new AppError('not_found', 'Member not found.');
      if (m.role === 'owner') throw new AppError('forbidden', 'The owner role cannot be changed here.');
      if (m.userId === a.user.id) throw new AppError('forbidden', 'You cannot change your own role.');
      await tx.update(schema.memberships).set({ role }).where(eq(schema.memberships.id, membershipId));
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'member.role_changed',
        targetId: m.userId,
        metadata: { from: m.role, to: role },
        requestId,
      });
      return m.userId;
    });
    await this.sessions.revokeAllForUser(userId); // PRD §2: revoke sessions on role change
  }

  async removeMember(a: AuthContext, membershipId: string, requestId: string) {
    const userId = await this.scope(a, async (tx) => {
      const [m] = await tx
        .select()
        .from(schema.memberships)
        .where(and(eq(schema.memberships.id, membershipId), eq(schema.memberships.tenantId, a.tenant!.id)));
      if (!m) throw new AppError('not_found', 'Member not found.');
      if (m.role === 'owner') throw new AppError('forbidden', 'The owner cannot be removed.');
      if (m.userId === a.user.id) throw new AppError('forbidden', 'You cannot remove yourself.');
      await tx.delete(schema.memberships).where(eq(schema.memberships.id, membershipId));
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'member.removed',
        targetId: m.userId,
        requestId,
      });
      return m.userId;
    });
    await this.sessions.revokeAllForUser(userId);
  }
}
