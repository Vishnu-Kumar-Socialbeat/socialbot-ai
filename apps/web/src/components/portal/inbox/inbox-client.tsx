'use client';
import type { InboxView } from '@socialbot/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { ConversationPane } from './conversation-pane';
import { STATE_LABEL, type ListItem, type Member } from './types';
import { useNow, waitedFor } from './time';

interface Counts {
  mine: number;
  queue: number;
  unread: number;
}

export function InboxClient({
  selfUserId,
  seesAll,
  canAssign,
  canReply,
}: {
  selfUserId: string;
  seesAll: boolean;
  canAssign: boolean;
  canReply: boolean;
}) {
  const [view, setView] = useState<InboxView>('mine');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<ListItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [counts, setCounts] = useState<Counts>({ mine: 0, queue: 0, unread: 0 });
  const [team, setTeam] = useState<Member[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [live, setLive] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** Bumped by realtime events so the open conversation re-reads itself. */
  const [tick, setTick] = useState<{ id: string; n: number }>({ id: '', n: 0 });
  const [typingId, setTypingId] = useState<string | null>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const now = useNow(15_000);

  const views = useMemo(
    () =>
      [
        { id: 'mine', label: 'My chats', count: counts.mine },
        { id: 'queue', label: 'Queue', count: counts.queue },
        ...(seesAll ? [{ id: 'ai', label: 'AI handling' }] : []),
        { id: 'resolved', label: 'Resolved' },
        ...(seesAll ? [{ id: 'all', label: 'All' }] : []),
      ] as { id: InboxView; label: string; count?: number }[],
    [counts, seesAll],
  );

  const load = useCallback(
    async (more = false) => {
      if (!more) setLoading(true);
      const p = new URLSearchParams({ view });
      if (query.trim()) p.set('q', query.trim());
      if (more && cursor) p.set('cursor', cursor);
      try {
        const res = await api<{ items: ListItem[]; nextCursor: string | null }>(`/conversations?${p}`);
        setItems((cur) => (more ? [...cur, ...res.items] : res.items));
        setCursor(res.nextCursor);
        setError(null);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : 'Could not load conversations.');
      } finally {
        setLoading(false);
      }
    },
    [view, query, cursor],
  );
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  const refreshSide = useCallback(async () => {
    const [c, t] = await Promise.allSettled([api<Counts>('/inbox/counts'), api<Member[]>('/inbox/team')]);
    if (c.status === 'fulfilled') setCounts(c.value);
    if (t.status === 'fulfilled') setTeam(t.value);
  }, []);

  useEffect(() => {
    const id = setTimeout(() => void loadRef.current(false), query ? 250 : 0);
    return () => clearTimeout(id);
  }, [view, query]);

  // Realtime: one stream per tab. Events carry ids only; everything is re-read through the API.
  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;
    let closed = false;
    const refresh = () => {
      clearTimeout(pending);
      pending = setTimeout(() => {
        void loadRef.current(false);
        void refreshSide();
      }, 300);
    };
    const open = () => {
      setLive('connecting');
      es = new EventSource('/api/inbox/stream');
      es.addEventListener('ready', () => {
        delay = 1000;
        setLive('live');
        refresh();
      });
      es.addEventListener('inbox', (m) => {
        const e = JSON.parse((m as MessageEvent<string>).data) as { type: string; id?: string };
        if (e.type === 'typing' && e.id) {
          setTypingId(e.id);
          clearTimeout(typingTimer.current);
          typingTimer.current = setTimeout(() => setTypingId(null), 6000);
          return;
        }
        if (e.type === 'presence') {
          void refreshSide();
          return;
        }
        if (e.id) {
          setTick((t) => ({ id: e.id!, n: t.n + 1 }));
          setTypingId((cur) => (cur === e.id ? null : cur));
        }
        refresh();
      });
      es.onerror = () => {
        es?.close();
        if (closed) return;
        setLive('offline');
        retry = setTimeout(open, delay);
        delay = Math.min(delay * 2, 30_000);
      };
    };
    open();
    return () => {
      closed = true;
      es?.close();
      clearTimeout(retry);
      clearTimeout(pending);
    };
  }, [refreshSide]);

  const me = team.find((m) => m.id === selfUserId);
  const onlineCount = team.filter((m) => m.online).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-ink">Live inbox</h1>
          <p className="mt-1 text-sm text-ink-2">
            Visitors who ask for a person land in the queue. Take a chat to reply; the AI stops answering
            while you have it.
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm" aria-live="polite">
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-bg px-3 py-1">
            <span
              aria-hidden
              className={`size-2 rounded-full ${live === 'live' ? 'bg-success' : live === 'offline' ? 'bg-danger' : 'bg-warn'}`}
            />
            {live === 'live'
              ? me?.online === false
                ? 'Connecting…'
                : 'You’re online'
              : live === 'offline'
                ? 'Reconnecting…'
                : 'Connecting…'}
          </span>
          <span className="text-ink-2">
            {onlineCount} of {team.length} online
          </span>
        </div>
      </div>
      {live === 'live' && (
        <p className="text-xs text-ink-3">
          While this page is open you count as available, so visitors can ask for you.
        </p>
      )}
      {error && <Alert>{error}</Alert>}

      <div className="grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <section aria-label="Conversations" className={`card min-w-0 ${selected ? 'hidden lg:block' : ''}`}>
          <div className="border-b border-line p-3">
            <div role="tablist" aria-label="Inbox views" className="flex flex-wrap gap-1">
              {views.map((v) => (
                <button
                  key={v.id}
                  role="tab"
                  type="button"
                  aria-selected={view === v.id}
                  onClick={() => {
                    setView(v.id);
                    setCursor(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium ${view === v.id ? 'bg-blue-soft text-blue' : 'text-ink-2 hover:bg-bg-soft'}`}
                >
                  {v.label}
                  {v.count ? (
                    <span className="ml-1.5 rounded-full bg-bg-soft px-1.5 text-xs">{v.count}</span>
                  ) : null}
                </button>
              ))}
            </div>
            <label className="sr-only" htmlFor="inbox-search">
              Search messages
            </label>
            <input
              id="inbox-search"
              type="search"
              className="input mt-3"
              placeholder="Search messages"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setCursor(null);
              }}
            />
          </div>
          <ul className="max-h-[70dvh] divide-y divide-line overflow-y-auto" aria-busy={loading}>
            {!loading && items.length === 0 && (
              <li className="p-6 text-center text-sm text-ink-2">
                {view === 'mine'
                  ? 'No chats assigned to you. Check the queue for visitors waiting.'
                  : view === 'queue'
                    ? 'Nobody is waiting right now.'
                    : 'No conversations here yet.'}
              </li>
            )}
            {items.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setSelected(c.id)}
                  aria-current={selected === c.id ? 'true' : undefined}
                  className={`block w-full p-3 text-left hover:bg-bg-soft ${selected === c.id ? 'bg-blue-soft/60' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">
                      {c.page.title || c.page.url || 'Website visitor'}
                    </span>
                    {c.unread > 0 && c.assignee?.id === selfUserId && (
                      <span className="rounded-full bg-blue px-2 text-xs font-semibold text-white">
                        {c.unread}
                        <span className="sr-only"> unread</span>
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-sm text-ink-2">
                    {c.previewAuthor === 'agent' ? 'You/agent: ' : c.previewAuthor === 'ai' ? 'AI: ' : ''}
                    {c.preview ?? '—'}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
                    <span>{STATE_LABEL[c.state]}</span>
                    {c.state === 'waiting_human' && c.waitingSince && (
                      <span className="font-medium text-warn">waiting {waitedFor(c.waitingSince, now)}</span>
                    )}
                    {c.assignee && <span>· {c.assignee.id === selfUserId ? 'You' : c.assignee.name}</span>}
                    {c.blocked && <span className="text-danger">· Blocked</span>}
                    {c.tags.map((t) => (
                      <span key={t.id} className="rounded bg-bg-soft px-1.5 text-ink-2">
                        {t.name}
                      </span>
                    ))}
                  </div>
                </button>
              </li>
            ))}
            {cursor && (
              <li className="p-3">
                <button type="button" className="btn-secondary w-full" onClick={() => void load(true)}>
                  Load more
                </button>
              </li>
            )}
          </ul>
        </section>

        <section aria-label="Conversation" className={`min-w-0 ${selected ? '' : 'hidden lg:block'}`}>
          {selected ? (
            <ConversationPane
              key={selected}
              id={selected}
              selfUserId={selfUserId}
              canAssign={canAssign}
              canReplyRole={canReply}
              team={team}
              tick={tick.id === selected ? tick : null}
              visitorTyping={typingId === selected}
              now={now}
              onBack={() => setSelected(null)}
              onChanged={() => {
                void load(false);
                void refreshSide();
              }}
            />
          ) : (
            <div className="card grid min-h-80 place-items-center p-8 text-center text-sm text-ink-2">
              Pick a conversation to read it.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
