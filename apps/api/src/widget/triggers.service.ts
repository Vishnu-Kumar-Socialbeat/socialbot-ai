import { Inject, Injectable } from '@nestjs/common';
import type { PublicTrigger, TriggerConditions, TriggerRuleRequest } from '@socialbot/contracts';
import { schema, withScope, type DbHandle, type Tx } from '@socialbot/db';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { BotsService, widgetConfigCacheKey } from '../bots/bots.service.js';
import { AppError } from '../common/app-error.js';
import { DB, REDIS } from '../infra/tokens.js';

const MAX_RULES_PER_BOT = 25;
type Input = z.infer<typeof TriggerRuleRequest>;
type Row = typeof schema.triggerRules.$inferSelect;

const view = (r: Row) => ({
  id: r.id,
  name: r.name,
  message: r.message,
  priority: r.priority,
  cooldownSeconds: r.cooldownSeconds,
  status: r.status,
  conditions: r.conditions as unknown as TriggerConditions,
  updatedAt: r.updatedAt,
});

@Injectable()
export class TriggersService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly bots: BotsService,
    private readonly audit: AuditService,
  ) {}

  private scope<T>(a: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }

  list(a: AuthContext, botId: string) {
    return this.scope(a, async (tx) => {
      await this.bots.assertBot(tx, a.tenant!.id, botId);
      const rows = await tx
        .select()
        .from(schema.triggerRules)
        .where(and(eq(schema.triggerRules.tenantId, a.tenant!.id), eq(schema.triggerRules.botId, botId)))
        .orderBy(desc(schema.triggerRules.priority), asc(schema.triggerRules.createdAt));
      return rows.map(view);
    });
  }

  async create(a: AuthContext, botId: string, input: Input, requestId: string) {
    const out = await this.scope(a, async (tx) => {
      await this.bots.assertBot(tx, a.tenant!.id, botId);
      const [{ n }] = (await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.triggerRules)
        .where(
          and(eq(schema.triggerRules.tenantId, a.tenant!.id), eq(schema.triggerRules.botId, botId)),
        )) as [{ n: number }];
      if (n >= MAX_RULES_PER_BOT)
        throw new AppError(
          'quota_exceeded',
          `An assistant can have up to ${MAX_RULES_PER_BOT} proactive rules.`,
        );
      const [row] = await tx
        .insert(schema.triggerRules)
        .values({
          tenantId: a.tenant!.id,
          botId,
          ...input,
          conditions: input.conditions as unknown as Record<string, unknown>,
        })
        .returning();
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'trigger.created',
        targetType: 'trigger_rule',
        targetId: row!.id,
        requestId,
      });
      return view(row!);
    });
    await this.invalidate(a, botId);
    return out;
  }

  async update(a: AuthContext, botId: string, id: string, input: Input, requestId: string) {
    const out = await this.scope(a, async (tx) => {
      const [row] = await tx
        .update(schema.triggerRules)
        .set({ ...input, conditions: input.conditions as unknown as Record<string, unknown> })
        .where(
          and(
            eq(schema.triggerRules.id, id),
            eq(schema.triggerRules.botId, botId),
            eq(schema.triggerRules.tenantId, a.tenant!.id),
          ),
        )
        .returning();
      if (!row) throw new AppError('not_found', 'Rule not found.');
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'trigger.updated',
        targetType: 'trigger_rule',
        targetId: id,
        requestId,
        metadata: { status: input.status },
      });
      return view(row);
    });
    await this.invalidate(a, botId);
    return out;
  }

  async remove(a: AuthContext, botId: string, id: string, requestId: string) {
    await this.scope(a, async (tx) => {
      const deleted = await tx
        .delete(schema.triggerRules)
        .where(
          and(
            eq(schema.triggerRules.id, id),
            eq(schema.triggerRules.botId, botId),
            eq(schema.triggerRules.tenantId, a.tenant!.id),
          ),
        )
        .returning({ id: schema.triggerRules.id });
      if (!deleted.length) throw new AppError('not_found', 'Rule not found.');
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'trigger.deleted',
        targetType: 'trigger_rule',
        targetId: id,
        requestId,
      });
    });
    await this.invalidate(a, botId);
    return { ok: true };
  }

  /** Published rules in the shape the widget evaluates (no names or internal fields). */
  async published(tx: Tx, tenantId: string, botId: string): Promise<PublicTrigger[]> {
    const rows = await tx
      .select()
      .from(schema.triggerRules)
      .where(
        and(
          eq(schema.triggerRules.tenantId, tenantId),
          eq(schema.triggerRules.botId, botId),
          eq(schema.triggerRules.status, 'published'),
        ),
      );
    return rows.map((r) => ({
      id: r.id,
      message: r.message,
      priority: r.priority,
      cooldownSeconds: r.cooldownSeconds,
      conditions: r.conditions as unknown as TriggerConditions,
    }));
  }

  private async invalidate(a: AuthContext, botId: string) {
    const [b] = await this.scope(a, (tx) =>
      tx
        .select({ publicId: schema.bots.publicId })
        .from(schema.bots)
        .where(and(eq(schema.bots.id, botId), eq(schema.bots.tenantId, a.tenant!.id))),
    );
    if (b) await this.redis.del(widgetConfigCacheKey(b.publicId));
  }
}
