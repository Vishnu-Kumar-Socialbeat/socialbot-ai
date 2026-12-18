import { Inject, Injectable } from '@nestjs/common';
import { schema, withScope, type DbHandle, type Tx } from '@socialbot/db';
import { and, eq, ne, sql } from 'drizzle-orm';
import { AppError } from '../common/app-error.js';
import { randomToken } from '../common/crypto.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { DB } from '../infra/tokens.js';
import { EntitlementsService } from '../tenants/entitlements.service.js';

/** Defaults for a new assistant. Brand-specific wording is written by the customer in the studio (M3). */
export const DEFAULT_BOT_CONFIG = {
  ai: {
    answerStyle: 'concise' as 'concise' | 'detailed',
    instructions: '',
    abstainMessage: "I don't have that information yet. Would you like a member of our team to help?",
    citeSources: true,
  },
};

@Injectable()
export class BotsService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    private readonly ents: EntitlementsService,
    private readonly audit: AuditService,
  ) {}

  private scope<T>(a: AuthContext, fn: Parameters<typeof withScope<T>>[2]) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }

  list(a: AuthContext) {
    return this.scope(a, (tx) =>
      tx
        .select({
          id: schema.bots.id,
          publicId: schema.bots.publicId,
          name: schema.bots.name,
          status: schema.bots.status,
          createdAt: schema.bots.createdAt,
        })
        .from(schema.bots)
        .where(and(eq(schema.bots.tenantId, a.tenant!.id), ne(schema.bots.status, 'archived')))
        .orderBy(schema.bots.createdAt),
    );
  }

  create(a: AuthContext, name: string, requestId: string) {
    return this.scope(a, async (tx) => {
      // Serialise concurrent creates per tenant so the website limit cannot be raced.
      await tx.execute(sql`select id from tenants where id = ${a.tenant!.id} for update`);
      const limit = await this.ents.limit(tx, a.tenant!.id, 'websites');
      if (limit === undefined)
        throw new AppError('payment_required', 'Activate a plan to create an assistant.');
      const [{ n }] = (await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.bots)
        .where(and(eq(schema.bots.tenantId, a.tenant!.id), ne(schema.bots.status, 'archived')))) as [
        { n: number },
      ];
      if (limit !== null && n >= limit)
        throw new AppError(
          'quota_exceeded',
          `Your plan includes ${limit} website assistant${limit === 1 ? '' : 's'}. Upgrade to add more.`,
        );
      const [bot] = await tx
        .insert(schema.bots)
        .values({ tenantId: a.tenant!.id, name, publicId: `bot_${randomToken(12)}` })
        .returning();
      await tx
        .insert(schema.botVersions)
        .values({ tenantId: a.tenant!.id, botId: bot!.id, version: 1, config: DEFAULT_BOT_CONFIG });
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'bot.created',
        targetType: 'bot',
        targetId: bot!.id,
        requestId,
      });
      return {
        id: bot!.id,
        publicId: bot!.publicId,
        name: bot!.name,
        status: bot!.status,
        createdAt: bot!.createdAt,
      };
    });
  }

  rename(a: AuthContext, id: string, name: string, requestId: string) {
    return this.scope(a, async (tx) => {
      const [bot] = await tx
        .update(schema.bots)
        .set({ name })
        .where(and(eq(schema.bots.id, id), eq(schema.bots.tenantId, a.tenant!.id)))
        .returning({
          id: schema.bots.id,
          publicId: schema.bots.publicId,
          name: schema.bots.name,
          status: schema.bots.status,
          createdAt: schema.bots.createdAt,
        });
      if (!bot) throw new AppError('not_found', 'Assistant not found.');
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'bot.renamed',
        targetType: 'bot',
        targetId: id,
        requestId,
      });
      return bot;
    });
  }

  /** Latest draft config (M3 studio edits this; M2 reads AI settings from it). */
  async config(tx: Tx, tenantId: string, botId: string) {
    const [v] = await tx
      .select({ config: schema.botVersions.config })
      .from(schema.botVersions)
      .where(and(eq(schema.botVersions.tenantId, tenantId), eq(schema.botVersions.botId, botId)))
      .orderBy(sql`${schema.botVersions.version} desc`)
      .limit(1);
    return { ...DEFAULT_BOT_CONFIG, ...(v?.config ?? {}) } as typeof DEFAULT_BOT_CONFIG;
  }

  async assertBot(tx: Tx, tenantId: string, botId: string) {
    const [b] = await tx
      .select({ id: schema.bots.id })
      .from(schema.bots)
      .where(
        and(
          eq(schema.bots.id, botId),
          eq(schema.bots.tenantId, tenantId),
          ne(schema.bots.status, 'archived'),
        ),
      );
    if (!b) throw new AppError('not_found', 'Assistant not found.');
  }
}
