import { Inject, Injectable } from '@nestjs/common';
import type { SupportGrantRequest } from '@socialbot/contracts';
import { schema, withScope, type DbHandle, type Tx } from '@socialbot/db';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { DB } from '../infra/tokens.js';

const G = schema.supportAccessGrants;

/**
 * The client decides whether SocialBot support may open their workspace's metadata, and for how long
 * (1 to 72 hours). Grants can be withdrawn at any time; both steps land in the workspace audit log.
 */
@Injectable()
export class SupportAccessService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    private readonly audit: AuditService,
  ) {}

  private scope<T>(a: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }

  list(a: AuthContext) {
    return this.scope(a, async (tx) => {
      const rows = await tx
        .select({
          id: G.id,
          reason: G.reason,
          scope: G.scope,
          expiresAt: G.expiresAt,
          revokedAt: G.revokedAt,
          createdAt: G.createdAt,
          approvedBy: schema.users.name,
        })
        .from(G)
        .leftJoin(schema.users, eq(schema.users.id, G.approvedBy))
        .where(eq(G.tenantId, a.tenant!.id))
        .orderBy(desc(G.createdAt))
        .limit(20);
      const now = Date.now();
      return rows.map((r) => ({ ...r, active: !r.revokedAt && r.expiresAt.getTime() > now }));
    });
  }

  async grant(a: AuthContext, input: z.infer<typeof SupportGrantRequest>, requestId: string) {
    const t = a.tenant!.id;
    await this.scope(a, async (tx) => {
      const [row] = await tx
        .insert(G)
        .values({
          tenantId: t,
          supportUserId: null,
          approvedBy: a.user.id,
          reason: input.reason,
          scope: 'metadata',
          expiresAt: new Date(Date.now() + input.hours * 3600_000),
        })
        .returning({ id: G.id });
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'support_access.granted',
        targetType: 'support_access_grant',
        targetId: row!.id,
        metadata: { hours: input.hours },
        requestId,
      });
    });
    return this.list(a);
  }

  async revoke(a: AuthContext, id: string, requestId: string) {
    const t = a.tenant!.id;
    await this.scope(a, async (tx) => {
      const [row] = await tx
        .update(G)
        .set({ revokedAt: new Date() })
        .where(and(eq(G.id, id), eq(G.tenantId, t), isNull(G.revokedAt)))
        .returning({ id: G.id });
      if (!row) throw new AppError('not_found', 'That grant is not active.');
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'support_access.revoked',
        targetType: 'support_access_grant',
        targetId: id,
        requestId,
      });
    });
    return this.list(a);
  }
}
