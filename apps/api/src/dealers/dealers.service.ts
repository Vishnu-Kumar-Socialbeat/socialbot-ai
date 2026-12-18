import { Inject, Injectable } from '@nestjs/common';
import { parseDealerCsv, type DealerRequest } from '@socialbot/contracts';
import { schema, withScope, withTenant, type DbHandle, type Tx } from '@socialbot/db';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { widgetConfigCacheKey } from '../bots/bots.service.js';
import { AppError } from '../common/app-error.js';
import { DB, REDIS } from '../infra/tokens.js';

const D = schema.dealers;
const MAX_DEALERS = 5000;
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

const toRow = (input: DealerRequest) => ({
  name: input.name,
  address: input.address,
  city: input.city,
  pinCode: input.pinCode,
  phone: input.phone,
  productSkus: input.products,
  availability: Object.keys(input.availability).length ? input.availability : null,
  approved: input.approved,
  sourceUpdatedAt: input.sourceUpdatedAt ? new Date(`${input.sourceUpdatedAt}T00:00:00+05:30`) : null,
});

const view = (d: typeof D.$inferSelect) => ({
  id: d.id,
  name: d.name,
  address: d.address,
  city: d.city,
  pinCode: d.pinCode,
  phone: d.phone,
  products: d.productSkus,
  availability: d.availability ?? {},
  approved: d.approved,
  sourceUpdatedAt: d.sourceUpdatedAt,
  updatedAt: d.updatedAt,
});

/**
 * Approved dealer directory (PRD §6). Visitors only ever see approved rows; availability is shown only when
 * the client supplied it, with the date it was last confirmed. Nothing is inferred.
 */
@Injectable()
export class DealersService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly audit: AuditService,
  ) {}

  private scope<T>(a: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }

  /** The widget config carries the product list, so every bot of the workspace re-reads it. */
  private async invalidate(tx: Tx, tenantId: string) {
    const bots = await tx
      .select({ publicId: schema.bots.publicId })
      .from(schema.bots)
      .where(eq(schema.bots.tenantId, tenantId));
    if (bots.length) await this.redis.del(...bots.map((b) => widgetConfigCacheKey(b.publicId)));
  }

  async list(a: AuthContext, q?: string) {
    const t = a.tenant!.id;
    const term = q?.trim() ? `%${likeEscape(q.trim())}%` : null;
    return this.scope(a, async (tx) => {
      const rows = await tx
        .select()
        .from(D)
        .where(
          and(
            eq(D.tenantId, t),
            term ? or(ilike(D.name, term), ilike(D.city, term), ilike(D.pinCode, term)) : undefined,
          ),
        )
        .orderBy(asc(D.city), asc(D.name))
        .limit(500);
      const [count] = await tx
        .select({
          total: sql<number>`count(*)::int`,
          approved: sql<number>`count(*) filter (where ${D.approved})::int`,
        })
        .from(D)
        .where(eq(D.tenantId, t));
      return { items: rows.map(view), total: count?.total ?? 0, approved: count?.approved ?? 0 };
    });
  }

  async create(a: AuthContext, input: DealerRequest, requestId: string) {
    const t = a.tenant!.id;
    return this.scope(a, async (tx) => {
      const [{ n } = { n: 0 }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(D)
        .where(eq(D.tenantId, t));
      if (n >= MAX_DEALERS) throw new AppError('conflict', `You can keep up to ${MAX_DEALERS} dealers.`);
      const [row] = await tx
        .insert(D)
        .values({ tenantId: t, ...toRow(input) })
        .returning();
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'dealer.created',
        targetType: 'dealer',
        targetId: row!.id,
        requestId,
        metadata: { approved: input.approved },
      });
      await this.invalidate(tx, t);
      return view(row!);
    });
  }

  async update(a: AuthContext, id: string, input: DealerRequest, requestId: string) {
    const t = a.tenant!.id;
    return this.scope(a, async (tx) => {
      const [row] = await tx
        .update(D)
        .set({ ...toRow(input), updatedAt: new Date() })
        .where(and(eq(D.id, id), eq(D.tenantId, t)))
        .returning();
      if (!row) throw new AppError('not_found', 'Dealer not found.');
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'dealer.updated',
        targetType: 'dealer',
        targetId: id,
        requestId,
        metadata: { approved: input.approved },
      });
      await this.invalidate(tx, t);
      return view(row);
    });
  }

  async remove(a: AuthContext, id: string, requestId: string) {
    const t = a.tenant!.id;
    return this.scope(a, async (tx) => {
      const [row] = await tx
        .delete(D)
        .where(and(eq(D.id, id), eq(D.tenantId, t)))
        .returning({ id: D.id });
      if (!row) throw new AppError('not_found', 'Dealer not found.');
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'dealer.deleted',
        targetType: 'dealer',
        targetId: id,
        requestId,
      });
      await this.invalidate(tx, t);
      return { ok: true };
    });
  }

  /** CSV import: rows matching an existing dealer (same name, city and PIN) are updated, others added. */
  async import(a: AuthContext, csv: string, requestId: string) {
    const t = a.tenant!.id;
    const { dealers, errors } = parseDealerCsv(csv);
    if (dealers.length > 2000) throw new AppError('bad_request', 'Import up to 2,000 rows at a time.');
    return this.scope(a, async (tx) => {
      let added = 0;
      let updated = 0;
      for (const d of dealers) {
        const [existing] = await tx
          .select({ id: D.id })
          .from(D)
          .where(
            and(
              eq(D.tenantId, t),
              sql`lower(${D.name}) = lower(${d.name})`,
              sql`lower(${D.city}) = lower(${d.city})`,
              sql`coalesce(${D.pinCode}, '') = ${d.pinCode ?? ''}`,
            ),
          )
          .limit(1);
        if (existing) {
          await tx
            .update(D)
            .set({ ...toRow(d), updatedAt: new Date() })
            .where(eq(D.id, existing.id));
          updated++;
        } else {
          await tx.insert(D).values({ tenantId: t, ...toRow(d) });
          added++;
        }
      }
      const [{ n } = { n: 0 }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(D)
        .where(eq(D.tenantId, t));
      // Checked after the writes; throwing rolls the whole import back.
      if (n > MAX_DEALERS) throw new AppError('conflict', `You can keep up to ${MAX_DEALERS} dealers.`);
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'dealer.imported',
        targetType: 'tenant',
        targetId: t,
        requestId,
        metadata: { added, updated, rejected: errors.length },
      });
      await this.invalidate(tx, t);
      return { added, updated, errors: errors.slice(0, 50), rejected: errors.length };
    });
  }

  /** Visitor lookup: approved dealers only, matched on the typed PIN or city, optionally carrying a product. */
  async lookup(tenantId: string, q: { city?: string; pin?: string; product?: string }) {
    return withTenant(this.dbh.db, tenantId, async (tx) => {
      const where = [eq(D.tenantId, tenantId), eq(D.approved, true)];
      if (q.pin) where.push(eq(D.pinCode, q.pin));
      else if (q.city) where.push(sql`lower(${D.city}) = lower(${q.city})`);
      if (q.product)
        where.push(
          sql`exists (select 1 from unnest(${D.productSkus}) p where lower(p) = lower(${q.product}))`,
        );
      const rows = await tx
        .select()
        .from(D)
        .where(and(...where))
        .orderBy(asc(D.name))
        .limit(10);
      return {
        dealers: rows.map((d) => ({
          name: d.name,
          address: d.address,
          city: d.city,
          pinCode: d.pinCode,
          phone: d.phone,
          availability:
            q.product && d.availability
              ? (Object.entries(d.availability).find(
                  ([k]) => k.toLowerCase() === q.product!.toLowerCase(),
                )?.[1] ?? null)
              : null,
          lastConfirmed: (d.sourceUpdatedAt ?? d.updatedAt).toISOString().slice(0, 10),
        })),
      };
    });
  }
}
