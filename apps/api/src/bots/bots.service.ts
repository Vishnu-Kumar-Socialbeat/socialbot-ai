import { Inject, Injectable } from '@nestjs/common';
import { BotAppearance, DEFAULT_APPEARANCE, type UpdateDraftRequest } from '@socialbot/contracts';
import { schema, withScope, type DbHandle, type Tx } from '@socialbot/db';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { z } from 'zod';
import { AppError } from '../common/app-error.js';
import { randomToken } from '../common/crypto.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { DB, REDIS } from '../infra/tokens.js';
import { EntitlementsService } from '../tenants/entitlements.service.js';
import { AssetsService } from './assets.service.js';

/** Defaults for a new assistant. Brand-specific wording is written by the customer in the studio (M3). */
export const DEFAULT_BOT_CONFIG = {
  ai: {
    answerStyle: 'concise' as 'concise' | 'detailed',
    instructions: '',
    abstainMessage: "I don't have that information yet. Would you like a member of our team to help?",
    citeSources: true,
  },
  appearance: DEFAULT_APPEARANCE,
};
export type BotConfig = typeof DEFAULT_BOT_CONFIG;

/** Merge a stored config over defaults so older versions always yield a complete, valid config. */
export function completeConfig(raw: Record<string, unknown> | null | undefined): BotConfig {
  const c = (raw ?? {}) as Partial<BotConfig>;
  const appearance = BotAppearance.safeParse({
    ...DEFAULT_APPEARANCE,
    ...(c.appearance ?? {}),
    colors: { ...DEFAULT_APPEARANCE.colors, ...(c.appearance?.colors ?? {}) },
  });
  return {
    ai: { ...DEFAULT_BOT_CONFIG.ai, ...(c.ai ?? {}) },
    appearance: appearance.success ? appearance.data : DEFAULT_APPEARANCE,
  };
}

export const widgetConfigCacheKey = (publicId: string) => `widget:cfg:${publicId}`;

@Injectable()
export class BotsService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly ents: EntitlementsService,
    private readonly assets: AssetsService,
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
          publishedVersionId: schema.bots.publishedVersionId,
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
      await tx.insert(schema.botVersions).values({
        tenantId: a.tenant!.id,
        botId: bot!.id,
        version: 1,
        config: {
          ...DEFAULT_BOT_CONFIG,
          appearance: { ...DEFAULT_APPEARANCE, displayName: name.slice(0, 40) },
        },
      });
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

  /** Latest draft config (the studio edits it; the test console answers with it). */
  async config(tx: Tx, tenantId: string, botId: string): Promise<BotConfig> {
    const [v] = await tx
      .select({ config: schema.botVersions.config })
      .from(schema.botVersions)
      .where(and(eq(schema.botVersions.tenantId, tenantId), eq(schema.botVersions.botId, botId)))
      .orderBy(sql`${schema.botVersions.version} desc`)
      .limit(1);
    return completeConfig(v?.config);
  }

  /** Config of a specific (published) version; used by the live widget. */
  async versionConfig(tx: Tx, tenantId: string, versionId: string): Promise<BotConfig> {
    const [v] = await tx
      .select({ config: schema.botVersions.config })
      .from(schema.botVersions)
      .where(and(eq(schema.botVersions.tenantId, tenantId), eq(schema.botVersions.id, versionId)));
    return completeConfig(v?.config);
  }

  /** Draft = the highest version that is still a draft. Created on demand after a publish. */
  private async draftRow(tx: Tx, tenantId: string, botId: string) {
    const [latest] = await tx
      .select()
      .from(schema.botVersions)
      .where(and(eq(schema.botVersions.tenantId, tenantId), eq(schema.botVersions.botId, botId)))
      .orderBy(desc(schema.botVersions.version))
      .limit(1);
    if (latest && latest.status === 'draft') return latest;
    const [created] = await tx
      .insert(schema.botVersions)
      .values({
        tenantId,
        botId,
        version: (latest?.version ?? 0) + 1,
        config: completeConfig(latest?.config) as unknown as Record<string, unknown>,
      })
      .returning();
    return created!;
  }

  getDraft(a: AuthContext, botId: string) {
    return this.scope(a, async (tx) => {
      const bot = await this.botRow(tx, a.tenant!.id, botId);
      const draft = await this.draftRow(tx, a.tenant!.id, botId);
      const published = bot.publishedVersionId
        ? await this.versionConfig(tx, a.tenant!.id, bot.publishedVersionId)
        : null;
      const config = completeConfig(draft.config);
      return {
        bot: { id: bot.id, publicId: bot.publicId, name: bot.name, status: bot.status },
        draft: { id: draft.id, version: draft.version, config },
        publishedVersionId: bot.publishedVersionId,
        hasUnpublishedChanges: !published || JSON.stringify(published) !== JSON.stringify(config),
      };
    });
  }

  updateDraft(a: AuthContext, botId: string, patch: z.infer<typeof UpdateDraftRequest>, requestId: string) {
    return this.scope(a, async (tx) => {
      await this.botRow(tx, a.tenant!.id, botId);
      const draft = await this.draftRow(tx, a.tenant!.id, botId);
      const cur = completeConfig(draft.config);
      if (patch.appearance?.logoAssetId)
        await this.assets.assertUsable(tx, a.tenant!.id, botId, patch.appearance.logoAssetId, 'logo');
      if (patch.appearance?.avatarAssetId)
        await this.assets.assertUsable(tx, a.tenant!.id, botId, patch.appearance.avatarAssetId, 'avatar');
      const next = completeConfig({
        ai: { ...cur.ai, ...(patch.ai ?? {}) },
        appearance: {
          ...cur.appearance,
          ...(patch.appearance ?? {}),
          colors: { ...cur.appearance.colors, ...(patch.appearance?.colors ?? {}) },
        },
      });
      await tx
        .update(schema.botVersions)
        .set({ config: next as unknown as Record<string, unknown> })
        .where(and(eq(schema.botVersions.id, draft.id), eq(schema.botVersions.tenantId, a.tenant!.id)));
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'bot.draft_updated',
        targetType: 'bot',
        targetId: botId,
        requestId,
      });
      return { id: draft.id, version: draft.version, config: next };
    });
  }

  /** Publish the draft: it becomes the live version; the previous live version is archived (kept for rollback). */
  async publish(a: AuthContext, botId: string, requestId: string) {
    const out = await this.scope(a, async (tx) => {
      const bot = await this.botRow(tx, a.tenant!.id, botId, true);
      const draft = await this.draftRow(tx, a.tenant!.id, botId);
      await this.makeLive(tx, a, bot, draft.id);
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'bot.published',
        targetType: 'bot_version',
        targetId: draft.id,
        requestId,
        metadata: { version: draft.version },
      });
      return { publicId: bot.publicId, versionId: draft.id, version: draft.version };
    });
    await this.redis.del(widgetConfigCacheKey(out.publicId));
    return out;
  }

  async rollback(a: AuthContext, botId: string, versionId: string, requestId: string) {
    const out = await this.scope(a, async (tx) => {
      const bot = await this.botRow(tx, a.tenant!.id, botId, true);
      const [v] = await tx
        .select()
        .from(schema.botVersions)
        .where(
          and(
            eq(schema.botVersions.id, versionId),
            eq(schema.botVersions.botId, botId),
            eq(schema.botVersions.tenantId, a.tenant!.id),
          ),
        );
      if (!v || v.status === 'draft' || !v.publishedAt)
        throw new AppError('not_found', 'That version was never published.');
      await this.makeLive(tx, a, bot, v.id);
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'bot.rolled_back',
        targetType: 'bot_version',
        targetId: v.id,
        requestId,
        metadata: { version: v.version },
      });
      return { publicId: bot.publicId, versionId: v.id, version: v.version };
    });
    await this.redis.del(widgetConfigCacheKey(out.publicId));
    return out;
  }

  private async makeLive(tx: Tx, a: AuthContext, bot: typeof schema.bots.$inferSelect, versionId: string) {
    const tenantId = a.tenant!.id;
    if (bot.publishedVersionId && bot.publishedVersionId !== versionId)
      await tx
        .update(schema.botVersions)
        .set({ status: 'archived' })
        .where(
          and(eq(schema.botVersions.id, bot.publishedVersionId), eq(schema.botVersions.tenantId, tenantId)),
        );
    await tx
      .update(schema.botVersions)
      .set({ status: 'published', publishedAt: new Date(), publishedBy: a.user.id })
      .where(and(eq(schema.botVersions.id, versionId), eq(schema.botVersions.tenantId, tenantId)));
    await tx
      .update(schema.bots)
      .set({ publishedVersionId: versionId, status: bot.status === 'paused' ? 'paused' : 'live' })
      .where(and(eq(schema.bots.id, bot.id), eq(schema.bots.tenantId, tenantId)));
  }

  versions(a: AuthContext, botId: string) {
    return this.scope(a, async (tx) => {
      const bot = await this.botRow(tx, a.tenant!.id, botId);
      const rows = await tx
        .select({
          id: schema.botVersions.id,
          version: schema.botVersions.version,
          status: schema.botVersions.status,
          publishedAt: schema.botVersions.publishedAt,
        })
        .from(schema.botVersions)
        .where(and(eq(schema.botVersions.tenantId, a.tenant!.id), eq(schema.botVersions.botId, botId)))
        .orderBy(desc(schema.botVersions.version))
        .limit(20);
      return rows.map((r) => ({ ...r, live: r.id === bot.publishedVersionId }));
    });
  }

  private async botRow(tx: Tx, tenantId: string, botId: string, lock = false) {
    const q = tx
      .select()
      .from(schema.bots)
      .where(
        and(
          eq(schema.bots.id, botId),
          eq(schema.bots.tenantId, tenantId),
          ne(schema.bots.status, 'archived'),
        ),
      );
    const [b] = lock ? await q.for('update') : await q;
    if (!b) throw new AppError('not_found', 'Assistant not found.');
    return b;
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
