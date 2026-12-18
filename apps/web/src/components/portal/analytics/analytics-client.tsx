'use client';
import { useCallback, useEffect, useState } from 'react';
import { Alert } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { METRIC_LABELS, quantity } from '@/lib/format';

interface Pair {
  key: string;
  count: number;
}
interface Reply {
  count: number;
  p50Seconds: number | null;
  p90Seconds: number | null;
}
interface Summary {
  range: { from: string; to: string };
  sessions: { total: number; eligible: number };
  conversations: {
    total: number;
    aiOnly: number;
    withHuman: number;
    handoffRequests: number;
    resolved: number;
  };
  ai: { answers: number; abstained: number; inputTokens: number; outputTokens: number };
  replyTimes: { ai: Reply; agent: Reply };
  leads: {
    total: number;
    callbacks: number;
    qualified: number;
    converted: number;
    averageScore: number | null;
    conversionRate: number | null;
    byStatus: Pair[];
    byProduct: Pair[];
    bySource: Pair[];
  };
  usage: { metric: string; quantity: number }[];
  estimatedAiCostInr: number | null;
  daily: { date: string; sessions: number; conversations: number; leads: number }[];
}

const istDay = (offsetDays = 0) =>
  new Date(Date.now() + 5.5 * 3600_000 - offsetDays * 86_400_000).toISOString().slice(0, 10);
const n = (v: number) => new Intl.NumberFormat('en-IN').format(v);
const secs = (v: number | null) =>
  v === null ? '—' : v < 60 ? `${Math.round(v)} s` : `${Math.floor(v / 60)} min ${Math.round(v % 60)} s`;
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');
const shortDay = (d: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(d));

const PRESETS = [
  { label: '7 days', days: 7 },
  { label: '30 days', days: 30 },
  { label: '90 days', days: 90 },
];

export function AnalyticsClient({ bots }: { bots: { id: string; name: string }[] }) {
  const [from, setFrom] = useState(istDay(29));
  const [to, setTo] = useState(istDay(0));
  const [botId, setBotId] = useState('');
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const query = `from=${from}&to=${to}${botId ? `&botId=${botId}` : ''}`;
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<Summary>(`/analytics?${query}`));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? (e.details[0]?.message ?? e.message) : 'Could not load analytics.');
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const preset = (days: number) => {
    setFrom(istDay(days - 1));
    setTo(istDay(0));
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink">Analytics</h1>
        <p className="mt-1 text-sm text-ink-2">
          Days are in India time. Conversion = leads ÷ sessions where the visitor sent at least one message.
          It is not sales: no CRM is connected.
        </p>
      </div>

      <div className="card flex flex-wrap items-end gap-3 p-4" role="group" aria-label="Filters">
        <div className="flex gap-1" role="group" aria-label="Quick ranges">
          {PRESETS.map((p) => (
            <button
              key={p.days}
              type="button"
              className="btn-secondary min-h-11 px-3"
              aria-pressed={from === istDay(p.days - 1) && to === istDay(0)}
              onClick={() => preset(p.days)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div>
          <label htmlFor="an-from" className="label">
            From
          </label>
          <input
            id="an-from"
            type="date"
            className="input"
            value={from}
            max={to}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="an-to" className="label">
            To
          </label>
          <input
            id="an-to"
            type="date"
            className="input"
            value={to}
            min={from}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        {bots.length > 1 && (
          <div>
            <label htmlFor="an-bot" className="label">
              Assistant
            </label>
            <select id="an-bot" className="input" value={botId} onChange={(e) => setBotId(e.target.value)}>
              <option value="">All assistants</option>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <a className="btn-ghost ml-auto" href={`/api/analytics/export?${query}`} download>
          Download daily CSV
        </a>
      </div>

      {error && <Alert>{error}</Alert>}

      {!data ? (
        loading && <div className="card h-64 animate-pulse" aria-busy="true" aria-label="Loading analytics" />
      ) : (
        <div className="space-y-6" aria-busy={loading}>
          <section aria-label="Headline numbers" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Tile
              label="Leads"
              value={n(data.leads.total)}
              note={`${n(data.leads.callbacks)} asked for a callback`}
            />
            <Tile
              label="Conversion"
              value={data.leads.conversionRate === null ? '—' : `${data.leads.conversionRate}%`}
              note={`of ${n(data.sessions.eligible)} engaged sessions (${n(data.sessions.total)} sessions in all)`}
            />
            <Tile
              label="Conversations"
              value={n(data.conversations.total)}
              note={`${pct(data.conversations.aiOnly, data.conversations.total)} handled by AI alone`}
            />
            <Tile
              label="Asked for a person"
              value={n(data.conversations.handoffRequests)}
              note={`${n(data.conversations.withHuman)} chats had a team reply`}
            />
          </section>

          <section aria-labelledby="trend-h" className="card p-4">
            <h2 id="trend-h" className="font-semibold text-ink">
              Daily trend
            </h2>
            <div className="mt-3 grid gap-4 lg:grid-cols-3">
              <Bars title="Sessions" days={data.daily} pick={(d) => d.sessions} />
              <Bars title="Conversations" days={data.daily} pick={(d) => d.conversations} />
              <Bars title="Leads" days={data.daily} pick={(d) => d.leads} />
            </div>
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-ink-2">Show as table</summary>
              <div className="mt-2 max-h-72 overflow-auto">
                <table className="w-full text-left">
                  <thead className="text-xs text-ink-3">
                    <tr>
                      <th scope="col" className="p-1.5">
                        Day
                      </th>
                      <th scope="col" className="p-1.5 text-right">
                        Sessions
                      </th>
                      <th scope="col" className="p-1.5 text-right">
                        Conversations
                      </th>
                      <th scope="col" className="p-1.5 text-right">
                        Leads
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line tabular-nums">
                    {data.daily.map((d) => (
                      <tr key={d.date}>
                        <td className="p-1.5">{shortDay(d.date)}</td>
                        <td className="p-1.5 text-right">{n(d.sessions)}</td>
                        <td className="p-1.5 text-right">{n(d.conversations)}</td>
                        <td className="p-1.5 text-right">{n(d.leads)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>

          <div className="grid gap-4 lg:grid-cols-3">
            <section aria-labelledby="ai-h" className="card p-4 text-sm">
              <h2 id="ai-h" className="font-semibold text-ink">
                AI and team
              </h2>
              <dl className="mt-2 space-y-1.5">
                <Row k="AI answers" v={n(data.ai.answers)} />
                <Row
                  k="Not found in your content"
                  v={`${n(data.ai.abstained)} (${pct(data.ai.abstained, data.ai.answers)})`}
                />
                <Row
                  k="AI reply time, median / 90th %"
                  v={`${secs(data.replyTimes.ai.p50Seconds)} / ${secs(data.replyTimes.ai.p90Seconds)}`}
                />
                <Row
                  k="Team reply time, median / 90th %"
                  v={`${secs(data.replyTimes.agent.p50Seconds)} / ${secs(data.replyTimes.agent.p90Seconds)}`}
                />
                <Row k="Resolved chats" v={n(data.conversations.resolved)} />
              </dl>
              <p className="mt-2 text-xs text-ink-3">
                Reply time runs from a visitor message to the next AI or team message, including the time to
                write the full answer.
              </p>
            </section>
            <Breakdown title="Leads by product" rows={data.leads.byProduct} />
            <Breakdown title="Leads by source" rows={data.leads.bySource} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section aria-labelledby="lq-h" className="card p-4 text-sm">
              <h2 id="lq-h" className="font-semibold text-ink">
                Lead quality
              </h2>
              <dl className="mt-2 space-y-1.5">
                <Row k="Qualified or converted" v={n(data.leads.qualified)} />
                <Row k="Marked converted" v={n(data.leads.converted)} />
                <Row
                  k="Average intent score"
                  v={data.leads.averageScore === null ? '—' : `${data.leads.averageScore} / 100`}
                />
                {data.leads.byStatus.map((s) => (
                  <Row key={s.key} k={`Status: ${s.key}`} v={n(s.count)} />
                ))}
              </dl>
            </section>
            <section aria-labelledby="use-h" className="card p-4 text-sm">
              <h2 id="use-h" className="font-semibold text-ink">
                Usage and cost
              </h2>
              <dl className="mt-2 space-y-1.5">
                {data.usage.length === 0 && <p className="text-ink-3">No metered usage in this range.</p>}
                {data.usage.map((u) => {
                  const m = METRIC_LABELS[u.metric];
                  return <Row key={u.metric} k={m?.label ?? u.metric} v={quantity(u.quantity, m?.unit)} />;
                })}
                <Row k="AI tokens (in / out)" v={`${n(data.ai.inputTokens)} / ${n(data.ai.outputTokens)}`} />
                <Row
                  k="Estimated AI cost"
                  v={
                    data.estimatedAiCostInr === null
                      ? 'Not configured'
                      : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(
                          data.estimatedAiCostInr,
                        )
                  }
                />
              </dl>
              <p className="mt-2 text-xs text-ink-3">
                Usage is for the whole workspace. The cost estimate uses the per-token rates your
                administrator set; your plan bills AI sessions, not tokens.
              </p>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="card p-4">
      <p className="text-sm text-ink-2">{label}</p>
      <p className="mt-1 text-3xl font-semibold text-ink tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-ink-3">{note}</p>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-2">{k}</dt>
      <dd className="text-right font-medium text-ink tabular-nums">{v}</dd>
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: Pair[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  const id = title.replace(/\W+/g, '-').toLowerCase();
  return (
    <section aria-labelledby={id} className="card p-4 text-sm">
      <h2 id={id} className="font-semibold text-ink">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-ink-3">No leads in this range.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="flex justify-between gap-2">
                <span className="truncate text-ink-2">{r.key}</span>
                <span className="font-medium text-ink tabular-nums">{n(r.count)}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-bg-soft" aria-hidden>
                <div className="h-1.5 rounded-full bg-blue" style={{ width: `${(r.count / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One series per chart (small multiples share no axis), bars anchored to the baseline, hover shows the value. */
function Bars({
  title,
  days,
  pick,
}: {
  title: string;
  days: Summary['daily'];
  pick: (d: Summary['daily'][number]) => number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const values = days.map(pick);
  const max = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  const W = 300;
  const H = 96;
  const gap = days.length > 60 ? 1 : 2;
  const bw = Math.max(1, W / days.length - gap);
  const shown = hover ?? null;
  return (
    <figure className="min-w-0">
      <figcaption className="flex items-baseline justify-between text-sm">
        <span className="text-ink-2">{title}</span>
        <span className="font-medium text-ink tabular-nums" aria-live="polite">
          {shown === null ? `${n(total)} total` : `${shortDay(days[shown]!.date)}: ${n(values[shown]!)}`}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-2 h-24 w-full"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${title} per day, ${n(total)} in total, highest ${n(Math.max(0, ...values))} in a day`}
        onMouseLeave={() => setHover(null)}
      >
        <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} className="stroke-line" strokeWidth="1" />
        {values.map((v, i) => {
          const h = v ? Math.max(2, (v / max) * (H - 4)) : 0;
          const x = i * (bw + gap);
          return (
            <g key={days[i]!.date} onMouseEnter={() => setHover(i)}>
              <rect x={x} y={0} width={bw + gap} height={H} fill="transparent" />
              {h > 0 && (
                <rect
                  x={x}
                  y={H - h}
                  width={bw}
                  height={h}
                  rx={Math.min(2, bw / 2)}
                  className={hover === i ? 'fill-violet' : 'fill-blue'}
                />
              )}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[0.7rem] text-ink-3">
        <span>{shortDay(days[0]!.date)}</span>
        <span>{shortDay(days.at(-1)!.date)}</span>
      </div>
    </figure>
  );
}
