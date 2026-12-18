import { Inject, Injectable } from '@nestjs/common';
import {
  AI_STATES,
  VISITOR_NOTICES,
  can,
  PERMISSIONS,
  type ConversationState,
  type InboxView,
  type ListConversationsQuery,
} from '@socialbot/contracts';
import { schema, withScope, type DbHandle, type Tx } from '@socialbot/db';
import { and, asc, desc, eq, gt, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { DB } from '../infra/tokens.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { WidgetService } from '../widget/widget.service.js';

type Conv = typeof schema.conversations.$inferSelect;
const c = schema.conversations;

const REPLY_ROLES = PERMISSIONS['inbox.reply'] as readonly string[];

function encodeCursor(at: Date, id: string) {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}
function decodeCursor(s: string): { at: Date; id: string } {
  const [iso, id] = Buffer.from(s, 'base64url').toString('utf8').split('|');
  const at = new Date(iso ?? '');
  if (!id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/.test(id))
    throw new AppError('bad_request', 'Invalid cursor.');
  return { at, id };
}
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

@Injectable()
export class InboxService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    private readonly widget: WidgetService,
    private readonly rt: RealtimeService,
    private readonly audit: AuditService,
  ) {}

  private scope<T>(a: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }

  private seesAll(a: AuthContext) {
    return can(a.tenant!.role, 'inbox.read_all');
  }

  /** Agents see their own conversations and the unassigned queue; supervisors and above see everything. */
  private visibility(a: AuthContext): SQL | undefined {
    if (this.seesAll(a)) return undefined;
    return or(eq(c.assignedUserId, a.user.id), and(isNull(c.assignedUserId), eq(c.state, 'waiting_human')));
  }

  canSee(a: AuthContext, conv: Pick<Conv, 'assignedUserId' | 'state'>) {
    return (
      this.seesAll(a) ||
      conv.assignedUserId === a.user.id ||
      (conv.assignedUserId === null && conv.state === 'waiting_human')
    );
  }

  private async row(tx: Tx, a: AuthContext, id: string, lock = false) {
    const q = tx
      .select()
      .from(c)
      .where(and(eq(c.id, id), eq(c.tenantId, a.tenant!.id)));
    const [conv] = lock ? await q.for('update') : await q;
    if (!conv || !this.canSee(a, conv)) {
      // Lost a take-over race for a chat that was in the queue: say so instead of "not found".
      if (conv && lock && conv.state === 'human_active' && conv.assignedUserId)
        throw new AppError('conflict', 'Another team member is already handling this chat.');
      throw new AppError('not_found', 'Conversation not found.');
    }
    return conv;
  }

  async list(a: AuthContext, q: z.infer<typeof ListConversationsQuery>) {
    const t = a.tenant!.id;
    const view: InboxView = q.view;
    if ((view === 'ai' || view === 'all') && !this.seesAll(a))
      throw new AppError('forbidden', 'You can see your own chats and the queue.');
    const at = sql<Date>`coalesce(${c.lastMessageAt}, ${c.createdAt})`;
    const where: (SQL | undefined)[] = [eq(c.tenantId, t), this.visibility(a)];
    if (view === 'mine')
      where.push(eq(c.assignedUserId, a.user.id), inArray(c.state, ['human_active', 'waiting_human']));
    if (view === 'queue') where.push(eq(c.state, 'waiting_human'), isNull(c.assignedUserId));
    if (view === 'ai') where.push(inArray(c.state, AI_STATES as ConversationState[]));
    if (view === 'resolved') where.push(eq(c.state, 'resolved'));
    if (q.tag)
      where.push(
        sql`exists (select 1 from conversation_tags ct where ct.conversation_id = ${c.id} and ct.tag_id = ${q.tag} and ct.tenant_id = ${t})`,
      );
    if (q.q)
      where.push(
        sql`exists (select 1 from messages m where m.conversation_id = ${c.id} and m.tenant_id = ${t} and m.body ilike ${`%${likeEscape(q.q)}%`})`,
      );
    if (q.cursor) {
      const cur = decodeCursor(q.cursor);
      where.push(sql`(${at}, ${c.id}) < (${cur.at.toISOString()}::timestamptz, ${cur.id}::uuid)`);
    }

    return this.scope(a, async (tx) => {
      const rows = await tx
        .select({
          conv: c,
          at,
          assigneeName: schema.users.name,
          pageUrl: schema.visitorSessions.pageUrl,
          pageTitle: schema.visitorSessions.pageTitle,
          preview: sql<
            string | null
          >`(select left(m.body, 160) from messages m where m.conversation_id = ${c.id} and m.tenant_id = ${t} order by m.seq desc limit 1)`,
          previewAuthor: sql<
            string | null
          >`(select m.author::text from messages m where m.conversation_id = ${c.id} and m.tenant_id = ${t} order by m.seq desc limit 1)`,
        })
        .from(c)
        .leftJoin(schema.users, eq(schema.users.id, c.assignedUserId))
        .leftJoin(schema.visitorSessions, eq(schema.visitorSessions.id, c.visitorSessionId))
        .where(and(...where))
        .orderBy(desc(at), desc(c.id))
        .limit(q.limit + 1);
      const page = rows.slice(0, q.limit);
      const tagRows = page.length
        ? await tx
            .select({
              conversationId: schema.conversationTags.conversationId,
              id: schema.tags.id,
              name: schema.tags.name,
            })
            .from(schema.conversationTags)
            .innerJoin(schema.tags, eq(schema.tags.id, schema.conversationTags.tagId))
            .where(
              and(
                eq(schema.conversationTags.tenantId, t),
                inArray(
                  schema.conversationTags.conversationId,
                  page.map((r) => r.conv.id),
                ),
              ),
            )
        : [];
      const last = page.at(-1);
      return {
        items: page.map((r) => ({
          id: r.conv.id,
          state: r.conv.state,
          assignee: r.conv.assignedUserId ? { id: r.conv.assignedUserId, name: r.assigneeName } : null,
          lastMessageAt: new Date(r.at).toISOString(),
          waitingSince: r.conv.waitingSince?.toISOString() ?? null,
          unread: r.conv.unreadForAgents,
          blocked: r.conv.blocked,
          preview: r.preview,
          previewAuthor: r.previewAuthor,
          page: { url: r.pageUrl, title: r.pageTitle },
          tags: tagRows.filter((x) => x.conversationId === r.conv.id).map(({ id, name }) => ({ id, name })),
        })),
        nextCursor: rows.length > q.limit && last ? encodeCursor(new Date(last.at), last.conv.id) : null,
      };
    });
  }

  /** Counts for the inbox tabs. */
  async counts(a: AuthContext) {
    const t = a.tenant!.id;
    return this.scope(a, async (tx) => {
      const [r] = await tx
        .select({
          mine: sql<number>`count(*) filter (where ${c.assignedUserId} = ${a.user.id} and ${c.state} in ('human_active','waiting_human'))::int`,
          queue: sql<number>`count(*) filter (where ${c.state} = 'waiting_human' and ${c.assignedUserId} is null)::int`,
          unread: sql<number>`coalesce(sum(${c.unreadForAgents}) filter (where ${c.assignedUserId} = ${a.user.id} and ${c.state} = 'human_active'), 0)::int`,
        })
        .from(c)
        .where(and(eq(c.tenantId, t), this.visibility(a)));
      return r ?? { mine: 0, queue: 0, unread: 0 };
    });
  }

  async detail(a: AuthContext, id: string) {
    const t = a.tenant!.id;
    return this.scope(a, async (tx) => {
      const conv = await this.row(tx, a, id);
      const [session] = conv.visitorSessionId
        ? await tx
            .select({
              origin: schema.visitorSessions.origin,
              pageUrl: schema.visitorSessions.pageUrl,
              pageTitle: schema.visitorSessions.pageTitle,
              utm: schema.visitorSessions.utm,
              language: schema.visitorSessions.language,
              startedAt: schema.visitorSessions.startedAt,
            })
            .from(schema.visitorSessions)
            .where(
              and(
                eq(schema.visitorSessions.id, conv.visitorSessionId),
                eq(schema.visitorSessions.tenantId, t),
              ),
            )
        : [];
      const [bot] = await tx
        .select({ id: schema.bots.id, name: schema.bots.name })
        .from(schema.bots)
        .where(and(eq(schema.bots.id, conv.botId), eq(schema.bots.tenantId, t)));
      const messages = await this.messages(tx, t, id, 0);
      const notes = await tx
        .select({
          id: schema.internalNotes.id,
          body: schema.internalNotes.body,
          createdAt: schema.internalNotes.createdAt,
          author: schema.users.name,
        })
        .from(schema.internalNotes)
        .leftJoin(schema.users, eq(schema.users.id, schema.internalNotes.authorUserId))
        .where(and(eq(schema.internalNotes.tenantId, t), eq(schema.internalNotes.conversationId, id)))
        .orderBy(asc(schema.internalNotes.createdAt));
      const tags = await tx
        .select({ id: schema.tags.id, name: schema.tags.name })
        .from(schema.conversationTags)
        .innerJoin(schema.tags, eq(schema.tags.id, schema.conversationTags.tagId))
        .where(and(eq(schema.conversationTags.tenantId, t), eq(schema.conversationTags.conversationId, id)));
      const [assignee] = conv.assignedUserId
        ? await tx
            .select({ id: schema.users.id, name: schema.users.name })
            .from(schema.users)
            .where(eq(schema.users.id, conv.assignedUserId))
        : [];
      const [lead] = await tx
        .select({ id: schema.leads.id, name: schema.leads.name, status: schema.leads.status })
        .from(schema.leads)
        .where(and(eq(schema.leads.tenantId, t), eq(schema.leads.conversationId, id)))
        .orderBy(desc(schema.leads.createdAt))
        .limit(1);
      return {
        id: conv.id,
        state: conv.state,
        bot: bot ?? null,
        assignee: assignee ?? null,
        blocked: conv.blocked,
        waitingSince: conv.waitingSince,
        createdAt: conv.createdAt,
        lastSeq: conv.lastSeq,
        visitor: session ?? null,
        messages,
        notes,
        tags,
        lead: lead ?? null,
        canReply: conv.state === 'human_active' && conv.assignedUserId === a.user.id,
      };
    });
  }

  private messages(tx: Tx, tenantId: string, conversationId: string, after: number) {
    return tx
      .select({
        id: schema.messages.id,
        seq: schema.messages.seq,
        clientId: schema.messages.clientId,
        author: schema.messages.author,
        authorName: schema.users.name,
        body: schema.messages.body,
        citations: schema.messages.citations,
        createdAt: schema.messages.createdAt,
      })
      .from(schema.messages)
      .leftJoin(schema.users, eq(schema.users.id, schema.messages.authorUserId))
      .where(
        and(
          eq(schema.messages.tenantId, tenantId),
          eq(schema.messages.conversationId, conversationId),
          gt(schema.messages.seq, after),
        ),
      )
      .orderBy(asc(schema.messages.seq))
      .limit(500);
  }

  async messagesAfter(a: AuthContext, id: string, after: number) {
    return this.scope(a, async (tx) => {
      const conv = await this.row(tx, a, id);
      return { state: conv.state, messages: await this.messages(tx, a.tenant!.id, id, after) };
    });
  }

  /** Shared ownership change: row is locked; writes a visitor-visible notice and an assignment record. */
  private async transition(
    tx: Tx,
    a: AuthContext,
    conv: Conv,
    next: { state: ConversationState; assignedUserId: string | null },
    notice: string | null,
    action: string,
    requestId: string,
  ) {
    const t = a.tenant!.id;
    if (conv.assignedUserId !== next.assignedUserId) {
      await tx
        .update(schema.assignments)
        .set({ releasedAt: new Date() })
        .where(
          and(
            eq(schema.assignments.tenantId, t),
            eq(schema.assignments.conversationId, conv.id),
            isNull(schema.assignments.releasedAt),
          ),
        );
      if (next.assignedUserId)
        await tx.insert(schema.assignments).values({
          tenantId: t,
          conversationId: conv.id,
          userId: next.assignedUserId,
          assignedBy: a.user.id,
        });
    }
    await tx
      .update(c)
      .set({
        state: next.state,
        assignedUserId: next.assignedUserId,
        waitingSince: next.state === 'waiting_human' ? (conv.waitingSince ?? new Date()) : null,
        resolvedAt: next.state === 'resolved' ? new Date() : null,
        ...(next.assignedUserId === a.user.id ? { unreadForAgents: 0 } : {}),
      })
      .where(and(eq(c.id, conv.id), eq(c.tenantId, t)));
    const msg =
      notice && conv.state !== next.state
        ? await this.widget.append(tx, t, conv.id, {
            author: 'system',
            body: notice,
            metadata: { reason: action },
          })
        : null;
    await this.audit.record(tx, {
      tenantId: t,
      actorUserId: a.user.id,
      actorType: 'user',
      action,
      targetType: 'conversation',
      targetId: conv.id,
      requestId,
      metadata: { from: conv.state, to: next.state, assignee: next.assignedUserId },
    });
    return msg;
  }

  private notify(tenantId: string, id: string, state: string, seq?: number) {
    this.rt.inbox(tenantId, { type: 'conversation', id });
    this.rt.visitor(id, { type: 'state', state });
    if (seq) this.rt.visitor(id, { type: 'message', seq });
  }

  /** Take over: the AI stops answering immediately. Race-safe: the row lock serialises competing agents. */
  async takeOver(a: AuthContext, id: string, requestId: string) {
    const out = await this.scope(a, async (tx) => {
      const conv = await this.row(tx, a, id, true);
      if (conv.state === 'human_active' && conv.assignedUserId === a.user.id) return { conv, msg: null };
      if (conv.state === 'human_active' && conv.assignedUserId)
        throw new AppError('conflict', 'Another team member is already handling this chat.');
      if (conv.state === 'resolved') throw new AppError('conflict', 'This chat is closed.');
      const msg = await this.transition(
        tx,
        a,
        conv,
        { state: 'human_active', assignedUserId: a.user.id },
        VISITOR_NOTICES.joined,
        'conversation.taken_over',
        requestId,
      );
      return { conv, msg };
    });
    this.notify(a.tenant!.id, id, 'human_active', out.msg?.seq);
    return { state: 'human_active' as const };
  }

  /** Supervisor assignment. `null` puts the chat back in the queue. */
  async assign(a: AuthContext, id: string, userId: string | null, requestId: string) {
    const t = a.tenant!.id;
    const out = await this.scope(a, async (tx) => {
      const conv = await this.row(tx, a, id, true);
      if (conv.state === 'resolved') throw new AppError('conflict', 'This chat is closed.');
      if (userId) {
        const [m] = await tx
          .select({ role: schema.memberships.role, status: schema.memberships.status })
          .from(schema.memberships)
          .where(and(eq(schema.memberships.tenantId, t), eq(schema.memberships.userId, userId)));
        if (!m || m.status !== 'active' || !REPLY_ROLES.includes(m.role))
          throw new AppError('validation_failed', 'That person cannot reply to chats.');
      }
      const next = userId
        ? { state: 'human_active' as const, assignedUserId: userId }
        : { state: 'waiting_human' as const, assignedUserId: null };
      const msg = await this.transition(
        tx,
        a,
        conv,
        next,
        userId ? VISITOR_NOTICES.joined : VISITOR_NOTICES.waiting,
        userId ? 'conversation.assigned' : 'conversation.unassigned',
        requestId,
      );
      return { next, msg };
    });
    this.notify(t, id, out.next.state, out.msg?.seq);
    return { state: out.next.state, assignedUserId: out.next.assignedUserId };
  }

  /** Hand the chat back to the AI. Only the owner or a supervisor. */
  async release(a: AuthContext, id: string, requestId: string) {
    const out = await this.scope(a, async (tx) => {
      const conv = await this.row(tx, a, id, true);
      if (conv.assignedUserId !== a.user.id && !can(a.tenant!.role, 'inbox.assign'))
        throw new AppError('forbidden', 'Only the person handling this chat can hand it back.');
      if (conv.state === 'resolved') throw new AppError('conflict', 'This chat is closed.');
      return this.transition(
        tx,
        a,
        conv,
        { state: 'ai_active', assignedUserId: null },
        VISITOR_NOTICES.released,
        'conversation.released_to_ai',
        requestId,
      );
    });
    this.notify(a.tenant!.id, id, 'ai_active', out?.seq);
    return { state: 'ai_active' as const };
  }

  async resolve(a: AuthContext, id: string, requestId: string) {
    const out = await this.scope(a, async (tx) => {
      const conv = await this.row(tx, a, id, true);
      if (conv.assignedUserId && conv.assignedUserId !== a.user.id && !can(a.tenant!.role, 'inbox.assign'))
        throw new AppError('forbidden', 'Only the person handling this chat can close it.');
      if (conv.state === 'resolved') return null;
      return this.transition(
        tx,
        a,
        conv,
        { state: 'resolved', assignedUserId: conv.assignedUserId },
        VISITOR_NOTICES.resolved,
        'conversation.resolved',
        requestId,
      );
    });
    this.notify(a.tenant!.id, id, 'resolved', out?.seq);
    return { state: 'resolved' as const };
  }

  /** Agent reply: only the current owner of a human-handled chat. Idempotent on clientId. */
  async reply(a: AuthContext, id: string, body: string, clientId: string) {
    const t = a.tenant!.id;
    const out = await this.scope(a, async (tx) => {
      const conv = await this.row(tx, a, id, true);
      if (conv.state !== 'human_active' || conv.assignedUserId !== a.user.id)
        throw new AppError('conflict', 'Take over the chat before replying.');
      const msg = await this.widget.append(tx, t, id, {
        author: 'agent',
        body,
        clientId,
        authorUserId: a.user.id,
      });
      await tx
        .update(c)
        .set({ unreadForAgents: 0 })
        .where(and(eq(c.id, id), eq(c.tenantId, t)));
      return msg;
    });
    if (out) {
      this.rt.visitor(id, { type: 'message', seq: out.seq });
      this.rt.visitor(id, { type: 'typing', on: false });
      this.rt.inbox(t, { type: 'conversation', id });
    }
    return { duplicate: !out, seq: out?.seq ?? null, id: out?.id ?? null };
  }

  /** Clears the unread count. Publishes only when something changed, so open panes don't echo each other. */
  async markRead(a: AuthContext, id: string) {
    const changed = await this.scope(a, async (tx) => {
      const conv = await this.row(tx, a, id);
      if (conv.unreadForAgents === 0) return false;
      if (conv.assignedUserId !== a.user.id && !(this.seesAll(a) && !conv.assignedUserId)) return false;
      await tx
        .update(c)
        .set({ unreadForAgents: 0 })
        .where(and(eq(c.id, id), eq(c.tenantId, a.tenant!.id)));
      return true;
    });
    if (changed) this.rt.inbox(a.tenant!.id, { type: 'conversation', id });
  }

  async typing(a: AuthContext, id: string, on: boolean) {
    await this.scope(a, async (tx) => {
      const conv = await this.row(tx, a, id);
      if (conv.state !== 'human_active' || conv.assignedUserId !== a.user.id)
        throw new AppError('conflict', 'Take over the chat first.');
    });
    this.rt.visitor(id, { type: 'typing', on });
  }

  async addNote(a: AuthContext, id: string, body: string) {
    const note = await this.scope(a, async (tx) => {
      await this.row(tx, a, id);
      const [n] = await tx
        .insert(schema.internalNotes)
        .values({ tenantId: a.tenant!.id, conversationId: id, authorUserId: a.user.id, body })
        .returning({
          id: schema.internalNotes.id,
          body: schema.internalNotes.body,
          createdAt: schema.internalNotes.createdAt,
        });
      return { ...n!, author: a.user.name };
    });
    this.rt.inbox(a.tenant!.id, { type: 'conversation', id });
    return note;
  }

  /** Replace the chat's tags; unknown tag names are created for the tenant. */
  async setTags(a: AuthContext, id: string, names: string[]) {
    const t = a.tenant!.id;
    const byKey = new Map<string, string>();
    for (const n of names) if (!byKey.has(n.toLowerCase())) byKey.set(n.toLowerCase(), n);
    const unique = [...byKey.values()];
    const tags = await this.scope(a, async (tx) => {
      await this.row(tx, a, id);
      if (unique.length)
        await tx
          .insert(schema.tags)
          .values(unique.map((name) => ({ tenantId: t, name })))
          .onConflictDoNothing();
      const rows = unique.length
        ? await tx
            .select({ id: schema.tags.id, name: schema.tags.name })
            .from(schema.tags)
            .where(and(eq(schema.tags.tenantId, t), inArray(schema.tags.name, unique)))
        : [];
      await tx
        .delete(schema.conversationTags)
        .where(and(eq(schema.conversationTags.tenantId, t), eq(schema.conversationTags.conversationId, id)));
      if (rows.length)
        await tx
          .insert(schema.conversationTags)
          .values(rows.map((r) => ({ tenantId: t, conversationId: id, tagId: r.id })));
      return rows;
    });
    this.rt.inbox(t, { type: 'conversation', id });
    return tags;
  }

  listTags(a: AuthContext) {
    return this.scope(a, (tx) =>
      tx
        .select({ id: schema.tags.id, name: schema.tags.name })
        .from(schema.tags)
        .where(eq(schema.tags.tenantId, a.tenant!.id))
        .orderBy(asc(schema.tags.name)),
    );
  }

  /** Block stops the visitor from sending more messages in this chat (and new chats for 30 days). */
  async block(a: AuthContext, id: string, blocked: boolean, requestId: string) {
    const t = a.tenant!.id;
    const visitorId = await this.scope(a, async (tx) => {
      const conv = await this.row(tx, a, id, true);
      await tx
        .update(c)
        .set({ blocked })
        .where(and(eq(c.id, id), eq(c.tenantId, t)));
      await this.audit.record(tx, {
        tenantId: t,
        actorUserId: a.user.id,
        actorType: 'user',
        action: blocked ? 'conversation.blocked' : 'conversation.unblocked',
        targetType: 'conversation',
        targetId: id,
        requestId,
      });
      if (!conv.visitorSessionId) return null;
      const [s] = await tx
        .select({ visitorId: schema.visitorSessions.visitorId, botId: schema.visitorSessions.botId })
        .from(schema.visitorSessions)
        .where(
          and(eq(schema.visitorSessions.id, conv.visitorSessionId), eq(schema.visitorSessions.tenantId, t)),
        );
      return s ?? null;
    });
    if (visitorId) await this.widget.setVisitorBlocked(visitorId.botId, visitorId.visitorId, blocked);
    this.rt.inbox(t, { type: 'conversation', id });
    return { blocked };
  }

  /** Team members who can reply, with live presence. */
  async team(a: AuthContext) {
    const t = a.tenant!.id;
    const members = await this.scope(a, (tx) =>
      tx
        .select({ id: schema.users.id, name: schema.users.name, role: schema.memberships.role })
        .from(schema.memberships)
        .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
        .where(
          and(
            eq(schema.memberships.tenantId, t),
            eq(schema.memberships.status, 'active'),
            inArray(schema.memberships.role, REPLY_ROLES as never),
          ),
        )
        .orderBy(asc(schema.users.name)),
    );
    const online = await this.rt.online(
      t,
      members.map((m) => m.id),
    );
    return members.map((m) => ({ ...m, online: online.has(m.id) }));
  }

  /* ---------------- canned replies ---------------- */

  listCanned(a: AuthContext) {
    return this.scope(a, (tx) =>
      tx
        .select({
          id: schema.cannedReplies.id,
          shortcut: schema.cannedReplies.shortcut,
          body: schema.cannedReplies.body,
        })
        .from(schema.cannedReplies)
        .where(eq(schema.cannedReplies.tenantId, a.tenant!.id))
        .orderBy(asc(schema.cannedReplies.shortcut)),
    );
  }

  async saveCanned(a: AuthContext, input: { shortcut: string; body: string }, id?: string) {
    const t = a.tenant!.id;
    return this.scope(a, async (tx) => {
      try {
        if (id) {
          const [r] = await tx
            .update(schema.cannedReplies)
            .set(input)
            .where(and(eq(schema.cannedReplies.id, id), eq(schema.cannedReplies.tenantId, t)))
            .returning({
              id: schema.cannedReplies.id,
              shortcut: schema.cannedReplies.shortcut,
              body: schema.cannedReplies.body,
            });
          if (!r) throw new AppError('not_found', 'Reply not found.');
          return r;
        }
        const [{ n } = { n: 0 }] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(schema.cannedReplies)
          .where(eq(schema.cannedReplies.tenantId, t));
        if (n >= 200) throw new AppError('conflict', 'You can save up to 200 replies.');
        const [r] = await tx
          .insert(schema.cannedReplies)
          .values({ tenantId: t, ...input })
          .returning({
            id: schema.cannedReplies.id,
            shortcut: schema.cannedReplies.shortcut,
            body: schema.cannedReplies.body,
          });
        return r!;
      } catch (e) {
        if (
          (e as { code?: string }).code === '23505' ||
          (e as { cause?: { code?: string } }).cause?.code === '23505'
        )
          throw new AppError('conflict', `The shortcut /${input.shortcut} is already used.`);
        throw e;
      }
    });
  }

  async deleteCanned(a: AuthContext, id: string) {
    const gone = await this.scope(a, (tx) =>
      tx
        .delete(schema.cannedReplies)
        .where(and(eq(schema.cannedReplies.id, id), eq(schema.cannedReplies.tenantId, a.tenant!.id)))
        .returning({ id: schema.cannedReplies.id }),
    );
    if (!gone.length) throw new AppError('not_found', 'Reply not found.');
    return { ok: true };
  }
}
