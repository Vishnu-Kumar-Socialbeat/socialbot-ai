import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { conversionRate, daysBetween, type AnalyticsQuery } from '@socialbot/contracts';
import { withScope, type DbHandle } from '@socialbot/db';
import { sql } from 'drizzle-orm';
import type { AuthContext } from '../auth/auth.types.js';
import { DB, ENV } from '../infra/tokens.js';

const TZ = 'Asia/Kolkata';
type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);

/**
 * Tenant analytics (PRD §9). Aggregates only: no names, contact details or message text leave this service.
 * Every query filters tenant_id explicitly on top of RLS.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(ENV) private readonly env: ApiEnv,
  ) {}

  async summary(a: AuthContext, q: AnalyticsQuery) {
    const t = a.tenant!.id;
    const from = sql`(${q.from}::date)::timestamp at time zone ${TZ}`;
    const to = sql`((${q.to}::date + 1))::timestamp at time zone ${TZ}`;
    const bot = (col: string) => (q.botId ? sql`and ${sql.raw(col)} = ${q.botId}` : sql``);
    const day = (col: string) => sql`to_char(${sql.raw(col)} at time zone ${TZ}, 'YYYY-MM-DD')`;

    return withScope(this.dbh.db, { tenantId: t, userId: a.user.id }, async (tx) => {
      const one = async (q: ReturnType<typeof sql>) => ((await tx.execute(q)).rows[0] ?? {}) as Row;
      const many = async (q: ReturnType<typeof sql>) => (await tx.execute(q)).rows as Row[];

      const sessions = await one(sql`
        select count(*) as total,
          count(*) filter (where exists (
            select 1 from conversations c join messages m on m.conversation_id = c.id and m.tenant_id = c.tenant_id
            where c.visitor_session_id = vs.id and c.tenant_id = vs.tenant_id and m.author = 'visitor'
          )) as eligible
        from visitor_sessions vs
        where vs.tenant_id = ${t} and vs.created_at >= ${from} and vs.created_at < ${to} ${bot('vs.bot_id')}`);

      const convs = await one(sql`
        select count(*) as total,
          count(*) filter (where exists (select 1 from messages m where m.conversation_id = c.id and m.tenant_id = c.tenant_id and m.author = 'agent')) as human,
          count(*) filter (where exists (select 1 from messages m where m.conversation_id = c.id and m.tenant_id = c.tenant_id and m.author = 'system' and m.metadata->>'reason' = 'handoff_requested')) as handoffs,
          count(*) filter (where c.state = 'resolved') as resolved
        from conversations c
        where c.tenant_id = ${t} and c.created_at >= ${from} and c.created_at < ${to} ${bot('c.bot_id')}`);

      const ai = await one(sql`
        select count(*) as answers,
          count(*) filter (where m.metadata->>'abstained' = 'true') as abstained,
          coalesce(sum((m.metadata->'usage'->>'inputTokens')::bigint), 0) as input_tokens,
          coalesce(sum((m.metadata->'usage'->>'outputTokens')::bigint), 0) as output_tokens
        from messages m join conversations c on c.id = m.conversation_id and c.tenant_id = m.tenant_id
        where m.tenant_id = ${t} and m.author = 'ai' and m.created_at >= ${from} and m.created_at < ${to} ${bot('c.bot_id')}`);

      // Reply time = time from a visitor message to the next AI or agent message in the same chat.
      const replies = await many(sql`
        select author::text as author, count(*) as n,
          percentile_cont(0.5) within group (order by secs) as p50,
          percentile_cont(0.9) within group (order by secs) as p90
        from (
          select m.author, m.created_at,
            extract(epoch from m.created_at - lag(m.created_at) over w) as secs,
            lag(m.author) over w as prev
          from messages m join conversations c on c.id = m.conversation_id and c.tenant_id = m.tenant_id
          where m.tenant_id = ${t} and m.author <> 'system'
            and c.created_at < ${to} and coalesce(c.last_message_at, c.created_at) >= ${from} ${bot('c.bot_id')}
          window w as (partition by m.conversation_id order by m.seq)
        ) x
        where prev = 'visitor' and author in ('ai', 'agent') and created_at >= ${from} and created_at < ${to}
        group by author`);

      const leads = await one(sql`
        select count(*) as total,
          count(*) filter (where l.callback_requested) as callbacks,
          count(*) filter (where l.status in ('qualified', 'converted')) as qualified,
          count(*) filter (where l.status = 'converted') as converted,
          round(avg(l.intent_score)::numeric, 1) as avg_score
        from leads l
        where l.tenant_id = ${t} and l.created_at >= ${from} and l.created_at < ${to} ${bot('l.bot_id')}`);
      const byStatus = await many(sql`
        select l.status::text as key, count(*) as n from leads l
        where l.tenant_id = ${t} and l.created_at >= ${from} and l.created_at < ${to} ${bot('l.bot_id')}
        group by 1 order by 2 desc`);
      const byProduct = await many(sql`
        select coalesce(nullif(trim(l.product_interest), ''), 'Not stated') as key, count(*) as n from leads l
        where l.tenant_id = ${t} and l.created_at >= ${from} and l.created_at < ${to} ${bot('l.bot_id')}
        group by 1 order by 2 desc, 1 limit 10`);
      // Source = utm_source when present, else the host of the page the lead came from (never the full URL).
      const bySource = await many(sql`
        select coalesce(nullif(l.utm->>'utm_source', ''), substring(l.source_url from '^https?://([^/:?#]+)'), 'Unknown') as key,
          count(*) as n from leads l
        where l.tenant_id = ${t} and l.created_at >= ${from} and l.created_at < ${to} ${bot('l.bot_id')}
        group by 1 order by 2 desc, 1 limit 10`);

      const daily = await many(sql`
        select d, sum(s) as sessions, sum(cv) as conversations, sum(ld) as leads from (
          select ${day('vs.created_at')} as d, 1 as s, 0 as cv, 0 as ld from visitor_sessions vs
            where vs.tenant_id = ${t} and vs.created_at >= ${from} and vs.created_at < ${to} ${bot('vs.bot_id')}
          union all
          select ${day('c.created_at')}, 0, 1, 0 from conversations c
            where c.tenant_id = ${t} and c.created_at >= ${from} and c.created_at < ${to} ${bot('c.bot_id')}
          union all
          select ${day('l.created_at')}, 0, 0, 1 from leads l
            where l.tenant_id = ${t} and l.created_at >= ${from} and l.created_at < ${to} ${bot('l.bot_id')}
        ) u group by d`);

      // Plan usage is metered per workspace, not per bot.
      const usage = await many(sql`
        select metric::text as metric, coalesce(sum(quantity), 0) as quantity from usage_ledger
        where tenant_id = ${t} and created_at >= ${from} and created_at < ${to}
        group by 1 order by 1`);

      const byDay = new Map(daily.map((r) => [String(r.d), r]));
      const inTok = num(ai.input_tokens);
      const outTok = num(ai.output_tokens);
      const inRate = this.env.AI_COST_INR_PER_MTOK_INPUT;
      const outRate = this.env.AI_COST_INR_PER_MTOK_OUTPUT;
      const reply = (author: string) => {
        const r = replies.find((x) => x.author === author);
        return { count: num(r?.n), p50Seconds: numOrNull(r?.p50), p90Seconds: numOrNull(r?.p90) };
      };
      const total = num(convs.total);
      const human = num(convs.human);
      const leadCount = num(leads.total);
      const eligible = num(sessions.eligible);
      const pairs = (rows: Row[]) => rows.map((r) => ({ key: String(r.key), count: num(r.n) }));

      return {
        range: { from: q.from, to: q.to, timeZone: TZ, botId: q.botId ?? null },
        sessions: { total: num(sessions.total), eligible },
        conversations: {
          total,
          aiOnly: total - human,
          withHuman: human,
          handoffRequests: num(convs.handoffs),
          resolved: num(convs.resolved),
        },
        ai: {
          answers: num(ai.answers),
          abstained: num(ai.abstained),
          inputTokens: inTok,
          outputTokens: outTok,
        },
        replyTimes: { ai: reply('ai'), agent: reply('agent') },
        leads: {
          total: leadCount,
          callbacks: num(leads.callbacks),
          qualified: num(leads.qualified),
          converted: num(leads.converted),
          averageScore: numOrNull(leads.avg_score),
          conversionRate: conversionRate(leadCount, eligible),
          byStatus: pairs(byStatus),
          byProduct: pairs(byProduct),
          bySource: pairs(bySource),
        },
        usage: usage.map((r) => ({ metric: String(r.metric), quantity: num(r.quantity) })),
        estimatedAiCostInr:
          inRate === undefined || outRate === undefined
            ? null
            : Math.round(((inTok / 1e6) * inRate + (outTok / 1e6) * outRate) * 100) / 100,
        daily: daysBetween(q.from, q.to).map((d) => {
          const r = byDay.get(d);
          return {
            date: d,
            sessions: num(r?.sessions),
            conversations: num(r?.conversations),
            leads: num(r?.leads),
          };
        }),
      };
    });
  }
}
