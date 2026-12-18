import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import {
  PERMISSIONS,
  stripSensitiveUrl,
  VISITOR_NOTICES,
  type BotAppearance,
  type PublicTrigger,
} from '@socialbot/contracts';
import { schema, withTenant, type DbHandle, type Tx } from '@socialbot/db';
import { and, asc, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { ChatTurn } from '../ai/chat.js';
import { BotsService, widgetConfigCacheKey } from '../bots/bots.service.js';
import { AppError } from '../common/app-error.js';
import { hmac, randomToken } from '../common/crypto.js';
import { DB, ENV, REDIS } from '../infra/tokens.js';
import { TriggersService } from './triggers.service.js';
import { ACTIVE_STATUSES } from '../tenants/entitlements.service.js';
import {
  signWidgetToken,
  verifyWidgetToken,
  WIDGET_TOKEN_TTL_SECONDS,
  type WidgetClaims,
} from './widget-token.js';

/** Cached per public bot id; invalidated on publish, rollback and domain changes. */
interface ResolvedBot {
  tenantId: string;
  botId: string;
  versionId: string;
  appearance: BotAppearance;
  hosts: string[];
  triggers: PublicTrigger[];
  /** Products offered in the "Find a dealer" form; null when the workspace has no approved dealers. */
  dealerProducts?: string[] | null;
}

const CACHE_SECONDS = 60;
const SESSION_REUSE_MS = 30 * 60 * 1000;
/** BRD §4 billable AI session: 30-minute inactivity, 24-hour cap, 30 AI replies. */
const AI_SESSION_IDLE_MS = 30 * 60 * 1000;
const AI_SESSION_MAX_MS = 24 * 60 * 60 * 1000;
const AI_SESSION_MAX_REPLIES = 30;

export const UNAVAILABLE = 'This assistant is not available on this website.';
export const BLOCKED = 'This chat is no longer available.';

@Injectable()
export class WidgetService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(ENV) private readonly env: ApiEnv,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly bots: BotsService,
    private readonly triggers: TriggersService,
  ) {}

  /** Live, paid-up bot with a published version, plus its verified hostnames. */
  async resolve(publicId: string): Promise<ResolvedBot> {
    const cached = await this.redis.get(widgetConfigCacheKey(publicId));
    if (cached) {
      const v = JSON.parse(cached) as ResolvedBot | { missing: true };
      if ('missing' in v) throw new AppError('not_found', UNAVAILABLE);
      return v;
    }
    const { rows } = await this.dbh.db.execute<{
      tenant_id: string;
      bot_id: string;
      bot_status: string;
      tenant_status: string;
      published_version_id: string | null;
    }>(sql`select * from resolve_widget_bot(${publicId})`);
    const r = rows[0];
    if (!r || r.bot_status !== 'live' || !r.published_version_id || !ACTIVE_STATUSES.has(r.tenant_status)) {
      await this.redis.set(
        widgetConfigCacheKey(publicId),
        JSON.stringify({ missing: true }),
        'EX',
        CACHE_SECONDS,
      );
      throw new AppError('not_found', UNAVAILABLE);
    }
    const resolved = await withTenant(this.dbh.db, r.tenant_id, async (tx) => {
      const config = await this.bots.versionConfig(tx, r.tenant_id, r.published_version_id!);
      const hosts = await tx
        .select({ hostname: schema.domains.hostname })
        .from(schema.domains)
        .where(
          and(
            eq(schema.domains.tenantId, r.tenant_id),
            eq(schema.domains.botId, r.bot_id),
            eq(schema.domains.status, 'verified'),
          ),
        );
      return {
        tenantId: r.tenant_id,
        botId: r.bot_id,
        versionId: r.published_version_id!,
        appearance: config.appearance,
        hosts: hosts.map((h) => h.hostname),
        triggers: await this.triggers.published(tx, r.tenant_id, r.bot_id),
        dealerProducts: await this.dealerProducts(tx, r.tenant_id),
      };
    });
    await this.redis.set(widgetConfigCacheKey(publicId), JSON.stringify(resolved), 'EX', CACHE_SECONDS);
    return resolved;
  }

  /**
   * The page origin must be an exact verified hostname for this bot. HTTPS is required outside local/test.
   * The Origin header is set by the browser; it stops other websites embedding the bot, but it is not
   * authentication (scripts outside a browser can send any value), so rate limits still apply.
   */
  assertOrigin(bot: ResolvedBot, origin: string | undefined): string {
    if (!origin) throw new AppError('forbidden', UNAVAILABLE);
    let u: URL;
    try {
      u = new URL(origin);
    } catch {
      throw new AppError('forbidden', UNAVAILABLE);
    }
    const local = this.env.APP_ENV === 'local' || this.env.APP_ENV === 'ci';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:'))
      throw new AppError('forbidden', UNAVAILABLE);
    if (!local && u.port) throw new AppError('forbidden', UNAVAILABLE);
    if (!bot.hosts.includes(u.hostname.toLowerCase())) throw new AppError('forbidden', UNAVAILABLE);
    return u.origin;
  }

  /** Distinct product labels across approved dealers, or null when there are none. */
  private async dealerProducts(tx: Tx, tenantId: string): Promise<string[] | null> {
    const { rows } = await tx.execute<{ any: boolean; products: string[] | null }>(sql`
      select exists (select 1 from dealers where tenant_id = ${tenantId} and approved) as any,
        (select array_agg(distinct p order by p) from dealers d, unnest(d.product_skus) p
          where d.tenant_id = ${tenantId} and d.approved) as products`);
    return rows[0]?.any ? (rows[0].products ?? []).slice(0, 100) : null;
  }

  publicConfig(publicId: string, bot: ResolvedBot) {
    return {
      bot: publicId,
      appearance: bot.appearance,
      triggers: bot.triggers ?? [],
      dealerLookup: bot.dealerProducts ? { products: bot.dealerProducts } : null,
      frameOrigin: this.env.WIDGET_ORIGIN,
    };
  }

  async startSession(
    publicId: string,
    origin: string,
    input: { visitorId?: string; page?: { url?: string; title?: string }; language?: string },
    client: { ip?: string; userAgent?: string },
  ) {
    const bot = await this.resolve(publicId);
    const pageOrigin = this.assertOrigin(bot, origin);
    const visitorId = input.visitorId ?? `v_${randomToken(18)}`;
    const pageUrl = stripSensitiveUrl(input.page?.url);
    // Only keep a page URL that belongs to the verified origin.
    const safeUrl = pageUrl && new URL(pageUrl).origin === pageOrigin ? pageUrl : undefined;
    const utm: Record<string, string> = {};
    if (safeUrl) for (const [k, v] of new URL(safeUrl).searchParams) utm[k] = v;

    const sessionId = await withTenant(this.dbh.db, bot.tenantId, async (tx) => {
      const [recent] = await tx
        .select({ id: schema.visitorSessions.id, lastSeenAt: schema.visitorSessions.lastSeenAt })
        .from(schema.visitorSessions)
        .where(
          and(
            eq(schema.visitorSessions.tenantId, bot.tenantId),
            eq(schema.visitorSessions.botId, bot.botId),
            eq(schema.visitorSessions.visitorId, visitorId),
            eq(schema.visitorSessions.origin, pageOrigin),
          ),
        )
        .orderBy(desc(schema.visitorSessions.lastSeenAt))
        .limit(1);
      let id: string;
      if (recent && Date.now() - recent.lastSeenAt.getTime() < SESSION_REUSE_MS) {
        id = recent.id;
        await tx
          .update(schema.visitorSessions)
          .set({
            lastSeenAt: new Date(),
            ...(safeUrl ? { pageUrl: safeUrl, pageTitle: input.page?.title } : {}),
          })
          .where(and(eq(schema.visitorSessions.id, id), eq(schema.visitorSessions.tenantId, bot.tenantId)));
      } else {
        const [row] = await tx
          .insert(schema.visitorSessions)
          .values({
            tenantId: bot.tenantId,
            botId: bot.botId,
            visitorId,
            origin: pageOrigin,
            pageUrl: safeUrl,
            pageTitle: input.page?.title,
            utm,
            language: input.language,
            ipHash: client.ip ? hmac(this.env.SESSION_SECRET, `ip:${client.ip}`) : null,
            userAgentHash: client.userAgent ? hmac(this.env.SESSION_SECRET, `ua:${client.userAgent}`) : null,
          })
          .returning({ id: schema.visitorSessions.id });
        id = row!.id;
      }
      // A successful handshake proves the snippet is installed on this host.
      await tx
        .update(schema.domains)
        .set({ lastHandshakeAt: new Date() })
        .where(
          and(
            eq(schema.domains.tenantId, bot.tenantId),
            eq(schema.domains.botId, bot.botId),
            eq(schema.domains.hostname, new URL(pageOrigin).hostname),
          ),
        );
      return id;
    });

    const exp = Math.floor(Date.now() / 1000) + WIDGET_TOKEN_TTL_SECONDS;
    const token = signWidgetToken(this.env.SESSION_SECRET, {
      t: bot.tenantId,
      b: bot.botId,
      s: sessionId,
      v: visitorId,
      o: pageOrigin,
      e: exp,
    });
    return {
      token,
      expiresAt: new Date(exp * 1000).toISOString(),
      visitorId,
      ...this.publicConfig(publicId, bot),
    };
  }

  claims(authorization: string | undefined): WidgetClaims {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    const c = token ? verifyWidgetToken(this.env.SESSION_SECRET, token) : null;
    if (!c) throw new AppError('unauthenticated', 'Your chat session expired. Reconnecting…');
    return c;
  }

  /** Re-checks that the bot is still live and the tenant paid up (cached), returning the live version. */
  async liveVersion(c: WidgetClaims, publicId?: string) {
    const [b] = await withTenant(this.dbh.db, c.t, (tx) =>
      tx
        .select({ publicId: schema.bots.publicId })
        .from(schema.bots)
        .where(and(eq(schema.bots.id, c.b), eq(schema.bots.tenantId, c.t))),
    );
    if (!b || (publicId && publicId !== b.publicId)) throw new AppError('not_found', UNAVAILABLE);
    const bot = await this.resolve(b.publicId);
    if (!bot.hosts.includes(new URL(c.o).hostname)) throw new AppError('forbidden', UNAVAILABLE);
    return bot;
  }

  /** Conversation owned by this visitor (same visitor id) on this bot; never another visitor's. */
  async ownedConversation(tx: Tx, c: WidgetClaims, conversationId: string, lock = false) {
    const q = tx
      .select({ conv: schema.conversations })
      .from(schema.conversations)
      .innerJoin(schema.visitorSessions, eq(schema.visitorSessions.id, schema.conversations.visitorSessionId))
      .where(
        and(
          eq(schema.conversations.id, conversationId),
          eq(schema.conversations.tenantId, c.t),
          eq(schema.conversations.botId, c.b),
          eq(schema.visitorSessions.visitorId, c.v),
        ),
      );
    const [row] = lock ? await q.for('update', { of: schema.conversations }) : await q;
    if (!row) throw new AppError('not_found', 'Conversation not found.');
    return row.conv;
  }

  /** Appends a message with the next sequence number. Returns null if this client id was already stored. */
  async append(
    tx: Tx,
    tenantId: string,
    conversationId: string,
    m: {
      author: 'visitor' | 'ai' | 'agent' | 'system';
      body: string;
      clientId?: string;
      authorUserId?: string;
      citations?: (typeof schema.messages.$inferInsert)['citations'];
      metadata?: Record<string, unknown>;
    },
  ) {
    if (m.clientId) {
      const [dup] = await tx
        .select({ id: schema.messages.id, seq: schema.messages.seq })
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.tenantId, tenantId),
            eq(schema.messages.conversationId, conversationId),
            eq(schema.messages.clientId, m.clientId),
          ),
        );
      if (dup) return null;
    }
    const [conv] = await tx
      .update(schema.conversations)
      .set({
        lastSeq: sql`${schema.conversations.lastSeq} + 1`,
        lastMessageAt: new Date(),
        ...(m.author === 'visitor'
          ? { unreadForAgents: sql`${schema.conversations.unreadForAgents} + 1` }
          : {}),
      })
      .where(and(eq(schema.conversations.id, conversationId), eq(schema.conversations.tenantId, tenantId)))
      .returning({ seq: schema.conversations.lastSeq });
    const [row] = await tx
      .insert(schema.messages)
      .values({
        tenantId,
        conversationId,
        seq: conv!.seq,
        clientId: m.clientId,
        author: m.author,
        authorUserId: m.authorUserId,
        body: m.body,
        citations: m.citations,
        metadata: m.metadata ?? {},
      })
      .returning();
    return row!;
  }

  async history(tx: Tx, tenantId: string, conversationId: string, beforeSeq: number): Promise<ChatTurn[]> {
    const rows = await tx
      .select({ author: schema.messages.author, body: schema.messages.body })
      .from(schema.messages)
      .where(
        and(
          eq(schema.messages.tenantId, tenantId),
          eq(schema.messages.conversationId, conversationId),
          sql`${schema.messages.seq} < ${beforeSeq}`,
        ),
      )
      .orderBy(desc(schema.messages.seq))
      .limit(12);
    return rows
      .reverse()
      .filter((r) => r.author === 'visitor' || r.author === 'ai' || r.author === 'agent')
      .map((r) => ({ role: r.author === 'visitor' ? 'user' : 'assistant', content: r.body }) as ChatTurn);
  }

  /**
   * Visitor asks for a person. Only queues the chat when someone who can reply is online right now;
   * otherwise the widget offers a callback form instead of promising a reply.
   */
  async requestHuman(
    c: WidgetClaims,
    conversationId: string | undefined,
    online: (tenantId: string, ids: string[]) => Promise<Set<string>>,
  ) {
    return withTenant(this.dbh.db, c.t, async (tx) => {
      let conv = conversationId ? await this.ownedConversation(tx, c, conversationId, true) : undefined;
      if (conv?.blocked) throw new AppError('forbidden', BLOCKED);
      if (conv && (conv.state === 'waiting_human' || conv.state === 'human_active'))
        return { conversationId: conv.id, available: true, state: conv.state, seq: null as number | null };
      const team = await tx
        .select({ userId: schema.memberships.userId })
        .from(schema.memberships)
        .where(
          and(
            eq(schema.memberships.tenantId, c.t),
            eq(schema.memberships.status, 'active'),
            inArray(schema.memberships.role, PERMISSIONS['inbox.reply'] as never),
          ),
        );
      const available =
        (
          await online(
            c.t,
            team.map((m) => m.userId),
          )
        ).size > 0;
      if (!available)
        return { conversationId: conv?.id ?? null, available: false, state: conv?.state ?? 'new', seq: null };
      if (!conv) {
        const [created] = await tx
          .insert(schema.conversations)
          .values({ tenantId: c.t, botId: c.b, visitorSessionId: c.s, state: 'ai_active' })
          .returning();
        conv = created!;
      }
      await tx
        .update(schema.conversations)
        .set({ state: 'waiting_human', waitingSince: new Date(), assignedUserId: null })
        .where(and(eq(schema.conversations.id, conv.id), eq(schema.conversations.tenantId, c.t)));
      const msg = await this.append(tx, c.t, conv.id, {
        author: 'system',
        body: VISITOR_NOTICES.waiting,
        metadata: { reason: 'handoff_requested' },
      });
      return { conversationId: conv.id, available: true, state: 'waiting_human' as const, seq: msg!.seq };
    });
  }

  /** Blocked visitors can still load the page, but cannot send chat messages for 30 days. */
  async setVisitorBlocked(botId: string, visitorId: string, blocked: boolean) {
    const key = `widget:blocked:${botId}:${visitorId}`;
    if (blocked) await this.redis.set(key, '1', 'EX', 30 * 24 * 3600);
    else await this.redis.del(key);
  }
  async isVisitorBlocked(c: WidgetClaims) {
    return (await this.redis.exists(`widget:blocked:${c.b}:${c.v}`)) === 1;
  }

  /** Whether the next successful AI answer starts a new billable AI session (BRD §4). */
  needsNewAiSession(conv: typeof schema.conversations.$inferSelect, now = Date.now()) {
    if (!conv.aiSessionStartedAt) return true;
    if (now - conv.aiSessionStartedAt.getTime() >= AI_SESSION_MAX_MS) return true;
    if (conv.aiRepliesInSession >= AI_SESSION_MAX_REPLIES) return true;
    const last = conv.lastMessageAt?.getTime() ?? conv.aiSessionStartedAt.getTime();
    return now - last >= AI_SESSION_IDLE_MS;
  }

  async messagesAfter(c: WidgetClaims, conversationId: string, after: number) {
    return withTenant(this.dbh.db, c.t, async (tx) => {
      const conv = await this.ownedConversation(tx, c, conversationId);
      const rows = await tx
        .select({
          id: schema.messages.id,
          seq: schema.messages.seq,
          clientId: schema.messages.clientId,
          author: schema.messages.author,
          body: schema.messages.body,
          citations: schema.messages.citations,
          createdAt: schema.messages.createdAt,
        })
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.tenantId, c.t),
            eq(schema.messages.conversationId, conversationId),
            gt(schema.messages.seq, after),
          ),
        )
        .orderBy(asc(schema.messages.seq))
        .limit(200);
      return { conversationId, state: conv.state, messages: rows };
    });
  }

  async updateContext(c: WidgetClaims, page: { url?: string; title?: string }) {
    const url = stripSensitiveUrl(page.url);
    const safeUrl = url && new URL(url).origin === c.o ? url : undefined;
    await withTenant(this.dbh.db, c.t, (tx) =>
      tx
        .update(schema.visitorSessions)
        .set({ lastSeenAt: new Date(), pageUrl: safeUrl ?? null, pageTitle: page.title ?? null })
        .where(and(eq(schema.visitorSessions.id, c.s), eq(schema.visitorSessions.tenantId, c.t))),
    );
    return { ok: true };
  }
}
