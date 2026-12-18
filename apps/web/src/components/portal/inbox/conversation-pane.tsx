'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Alert } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { clock, waitedFor } from './time';
import { STATE_LABEL, type Detail, type Member, type Msg } from './types';

interface Canned {
  id: string;
  shortcut: string;
  body: string;
}

const AUTHOR: Record<Msg['author'], string> = {
  visitor: 'Visitor',
  ai: 'AI assistant',
  agent: 'Agent',
  system: '',
};
const newClientId = () => crypto.randomUUID().replaceAll('-', '');

export function ConversationPane({
  id,
  selfUserId,
  canAssign,
  canReplyRole,
  team,
  tick,
  visitorTyping,
  now,
  onBack,
  onChanged,
}: {
  id: string;
  selfUserId: string;
  canAssign: boolean;
  canReplyRole: boolean;
  team: Member[];
  tick: { n: number } | null;
  visitorTyping: boolean;
  now: number;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [canned, setCanned] = useState<Canned[]>([]);
  const logRef = useRef<HTMLOListElement>(null);
  const lastTypingSent = useRef(0);
  const pendingClientId = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await api<Detail>(`/conversations/${id}`);
      setD(next);
      setError(null);
      if (next.canReply) void api(`/conversations/${id}/read`, { method: 'POST' }).catch(() => undefined);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not open this conversation.');
    }
  }, [id]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    void api<Canned[]>('/canned-replies')
      .then(setCanned)
      .catch(() => undefined);
    return () => clearTimeout(t);
  }, [load]);

  // Realtime nudges from the inbox stream.
  const n = tick?.n ?? 0;
  useEffect(() => {
    if (!n) return;
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [n, load]);

  const count = d?.messages.length ?? 0;
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count]);

  async function act(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setNotice(null);
    setError(null);
    try {
      await fn();
      if (done) setNotice(done);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
      if (e instanceof ApiError && e.status === 409) await load();
    } finally {
      setBusy(null);
    }
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const body = draft.trim();
    if (!body) return;
    pendingClientId.current ??= newClientId();
    const clientId = pendingClientId.current;
    await act('send', async () => {
      await api(`/conversations/${id}/messages`, { body: { body, clientId } });
      pendingClientId.current = null;
      setDraft('');
    });
  }

  function onDraftKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  function onDraftChange(v: string) {
    setDraft(v);
    pendingClientId.current = null;
    const t = Date.now();
    if (v && t - lastTypingSent.current > 3000) {
      lastTypingSent.current = t;
      void api(`/conversations/${id}/typing`, { body: { on: true } }).catch(() => undefined);
    }
  }

  const slash = draft.startsWith('/') ? draft.slice(1).toLowerCase() : null;
  const matches = useMemo(
    () => (slash === null ? [] : canned.filter((c) => c.shortcut.startsWith(slash)).slice(0, 6)),
    [slash, canned],
  );

  if (error && !d)
    return (
      <div className="card p-6">
        <Alert>{error}</Alert>
        <button type="button" className="btn-secondary mt-4 lg:hidden" onClick={onBack}>
          Back to list
        </button>
      </div>
    );
  if (!d)
    return <div className="card min-h-80 animate-pulse" aria-busy="true" aria-label="Loading conversation" />;

  const mineActive = d.canReply;
  const takenByOther = d.state === 'human_active' && d.assignee && d.assignee.id !== selfUserId;
  const canTake = canReplyRole && d.state !== 'resolved' && !mineActive && (!takenByOther || canAssign);
  const repliers = team.filter((m) => m.role !== 'sales');

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="card flex min-h-[70dvh] min-w-0 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <div className="min-w-0">
            <button type="button" className="mb-1 text-sm text-blue lg:hidden" onClick={onBack}>
              ← All conversations
            </button>
            <h2 className="truncate font-semibold text-ink">
              {d.visitor?.pageTitle || d.visitor?.pageUrl || 'Website visitor'}
            </h2>
            <p className="text-sm text-ink-2">
              {STATE_LABEL[d.state]}
              {d.assignee && ` · ${d.assignee.id === selfUserId ? 'You' : d.assignee.name}`}
              {d.state === 'waiting_human' && d.waitingSince && (
                <span className="font-medium text-warn"> · waiting {waitedFor(d.waitingSince, now)}</span>
              )}
              {d.blocked && <span className="text-danger"> · Blocked</span>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canTake && (
              <button
                type="button"
                className="btn-primary"
                disabled={!!busy}
                onClick={() =>
                  void act(
                    'take',
                    () => api(`/conversations/${id}/takeover`, { method: 'POST' }),
                    'You have this chat. The AI is paused.',
                  )
                }
              >
                {takenByOther ? 'Take over from colleague' : 'Take over'}
              </button>
            )}
            {mineActive && (
              <button
                type="button"
                className="btn-secondary"
                disabled={!!busy}
                onClick={() =>
                  void act(
                    'release',
                    () => api(`/conversations/${id}/release`, { method: 'POST' }),
                    'Handed back to the AI assistant.',
                  )
                }
              >
                Hand back to AI
              </button>
            )}
            {canReplyRole && d.state !== 'resolved' && (mineActive || canAssign) && (
              <button
                type="button"
                className="btn-secondary"
                disabled={!!busy}
                onClick={() =>
                  void act(
                    'resolve',
                    () => api(`/conversations/${id}/resolve`, { method: 'POST' }),
                    'Marked as resolved.',
                  )
                }
              >
                Resolve
              </button>
            )}
          </div>
        </header>

        {notice && (
          <div className="px-4 pt-3">
            <Alert tone="success">{notice}</Alert>
          </div>
        )}
        {error && (
          <div className="px-4 pt-3">
            <Alert>{error}</Alert>
          </div>
        )}

        <ol
          ref={logRef}
          className="flex-1 space-y-3 overflow-y-auto p-4"
          aria-label="Messages"
          aria-live="polite"
        >
          {d.messages.map((m) =>
            m.author === 'system' ? (
              <li key={m.id} className="text-center text-xs text-ink-3">
                {m.body}
              </li>
            ) : (
              <li key={m.id} className={`flex ${m.author === 'visitor' ? 'justify-start' : 'justify-end'}`}>
                <div
                  className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm ${
                    m.author === 'visitor'
                      ? 'bg-bg-soft text-ink'
                      : m.author === 'ai'
                        ? 'border border-violet/30 bg-violet-soft text-ink'
                        : 'bg-blue text-white'
                  }`}
                >
                  <p className="text-[0.7rem] font-semibold opacity-75">
                    {m.author === 'agent' ? (m.authorName ?? 'Agent') : AUTHOR[m.author]} ·{' '}
                    {clock(m.createdAt)}
                  </p>
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                </div>
              </li>
            ),
          )}
          {visitorTyping && (
            <li className="text-xs text-ink-3" aria-label="Visitor is typing">
              Visitor is typing…
            </li>
          )}
        </ol>

        <div className="border-t border-line p-4">
          {mineActive ? (
            <form onSubmit={(e) => void send(e)} className="relative">
              {matches.length > 0 && (
                <ul
                  className="absolute bottom-full mb-2 w-full overflow-hidden rounded-xl border border-line bg-bg shadow-lg"
                  aria-label="Canned replies"
                >
                  {matches.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-bg-soft"
                        onClick={() => setDraft(c.body)}
                      >
                        <span className="font-mono text-blue">/{c.shortcut}</span>{' '}
                        <span className="text-ink-2">{c.body.slice(0, 80)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <label htmlFor="agent-reply" className="sr-only">
                Reply to visitor
              </label>
              <textarea
                id="agent-reply"
                className="input min-h-20 py-2"
                placeholder="Type a reply. Start with / for canned replies. Enter sends, Shift+Enter adds a line."
                value={draft}
                maxLength={4000}
                onChange={(e) => onDraftChange(e.target.value)}
                onKeyDown={onDraftKey}
              />
              <div className="mt-2 flex justify-end">
                <button type="submit" className="btn-primary" disabled={busy === 'send' || !draft.trim()}>
                  Send
                </button>
              </div>
            </form>
          ) : (
            <p className="text-sm text-ink-2">
              {d.state === 'resolved'
                ? 'This chat is resolved. It reopens if the visitor writes again.'
                : takenByOther
                  ? `${d.assignee?.name ?? 'A colleague'} is handling this chat.`
                  : 'Take over to reply. The AI keeps answering until you do.'}
            </p>
          )}
        </div>
      </div>

      <aside className="space-y-4" aria-label="Conversation details">
        <div className="card space-y-2 p-4 text-sm">
          <h3 className="font-semibold text-ink">Visitor</h3>
          {d.visitor ? (
            <dl className="space-y-1 text-ink-2">
              {d.visitor.pageUrl && (
                <div>
                  <dt className="sr-only">Page</dt>
                  <dd className="break-all">{d.visitor.pageUrl}</dd>
                </div>
              )}
              {d.visitor.language && <dd>Language: {d.visitor.language}</dd>}
              {d.visitor.utm && Object.keys(d.visitor.utm).length > 0 && (
                <dd>
                  {Object.entries(d.visitor.utm)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(' · ')}
                </dd>
              )}
              <dd>Started {clock(d.visitor.startedAt)}</dd>
            </dl>
          ) : (
            <p className="text-ink-3">No session details.</p>
          )}
          {d.lead && (
            <Link href={`/app/leads?open=${d.lead.id}`} className="inline-block font-medium text-blue">
              Open lead{d.lead.name ? `: ${d.lead.name}` : ''} ({d.lead.status})
            </Link>
          )}
        </div>

        {canAssign && d.state !== 'resolved' && (
          <div className="card p-4 text-sm">
            <label htmlFor="assign-to" className="label">
              Assign to
            </label>
            <select
              id="assign-to"
              className="input"
              value={d.assignee?.id ?? ''}
              disabled={!!busy}
              onChange={(e) =>
                void act(
                  'assign',
                  () => api(`/conversations/${id}/assign`, { body: { userId: e.target.value || null } }),
                  'Assignment updated.',
                )
              }
            >
              <option value="">Unassigned (queue)</option>
              {repliers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.online ? ' (online)' : ' (offline)'}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="card p-4 text-sm">
          <h3 className="font-semibold text-ink">Tags</h3>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {d.tags.map((t) => (
              <li key={t.id} className="inline-flex items-center gap-1 rounded-full bg-bg-soft px-2.5 py-0.5">
                {t.name}
                {canReplyRole && (
                  <button
                    type="button"
                    aria-label={`Remove tag ${t.name}`}
                    className="text-ink-3 hover:text-danger"
                    onClick={() =>
                      void act('tags', () =>
                        api(`/conversations/${id}/tags`, {
                          method: 'PUT',
                          body: { tags: d.tags.filter((x) => x.id !== t.id).map((x) => x.name) },
                        }),
                      )
                    }
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
            {d.tags.length === 0 && <li className="text-ink-3">No tags</li>}
          </ul>
          {canReplyRole && (
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const name = tagInput.trim();
                if (!name) return;
                void act('tags', async () => {
                  await api(`/conversations/${id}/tags`, {
                    method: 'PUT',
                    body: { tags: [...d.tags.map((x) => x.name), name] },
                  });
                  setTagInput('');
                });
              }}
            >
              <label htmlFor="tag-add" className="sr-only">
                Add tag
              </label>
              <input
                id="tag-add"
                className="input"
                placeholder="Add tag"
                maxLength={30}
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
              />
              <button type="submit" className="btn-secondary" disabled={busy === 'tags'}>
                Add
              </button>
            </form>
          )}
        </div>

        <div className="card p-4 text-sm">
          <h3 className="font-semibold text-ink">Internal notes</h3>
          <p className="text-xs text-ink-3">Only your team sees these.</p>
          <ul className="mt-2 space-y-2">
            {d.notes.map((x) => (
              <li key={x.id} className="rounded-lg bg-warn/10 p-2">
                <p className="whitespace-pre-wrap text-ink">{x.body}</p>
                <p className="mt-1 text-xs text-ink-3">
                  {x.author ?? 'Former member'} · {clock(x.createdAt)}
                </p>
              </li>
            ))}
          </ul>
          {canReplyRole && (
            <form
              className="mt-2 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!note.trim()) return;
                void act('note', async () => {
                  await api(`/conversations/${id}/notes`, { body: { body: note } });
                  setNote('');
                });
              }}
            >
              <label htmlFor="note-add" className="sr-only">
                Add internal note
              </label>
              <textarea
                id="note-add"
                className="input min-h-16 py-2"
                placeholder="Add a note for the team"
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <button type="submit" className="btn-secondary" disabled={busy === 'note' || !note.trim()}>
                Save note
              </button>
            </form>
          )}
        </div>

        {canAssign && (
          <div className="card p-4 text-sm">
            <h3 className="font-semibold text-ink">Abuse</h3>
            <p className="mt-1 text-xs text-ink-3">
              Blocking stops this visitor from sending messages to this bot for 30 days.
            </p>
            <button
              type="button"
              className="btn-ghost mt-2 px-0 text-danger"
              disabled={!!busy}
              onClick={() =>
                void act(
                  'block',
                  () => api(`/conversations/${id}/block`, { body: { blocked: !d.blocked } }),
                  d.blocked ? 'Visitor unblocked.' : 'Visitor blocked.',
                )
              }
            >
              {d.blocked ? 'Unblock visitor' : 'Block visitor'}
            </button>
          </div>
        )}

        {canAssign && <CannedManager canned={canned} onChange={setCanned} />}
      </aside>
    </div>
  );
}

function CannedManager({ canned, onChange }: { canned: Canned[]; onChange: (c: Canned[]) => void }) {
  const [shortcut, setShortcut] = useState('');
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = async () => onChange(await api<Canned[]>('/canned-replies'));
  return (
    <details className="card p-4 text-sm">
      <summary className="cursor-pointer font-semibold text-ink">Canned replies ({canned.length})</summary>
      <ul className="mt-2 space-y-1">
        {canned.map((c) => (
          <li key={c.id} className="flex items-start justify-between gap-2">
            <span>
              <span className="font-mono text-blue">/{c.shortcut}</span>{' '}
              <span className="text-ink-2">{c.body.slice(0, 60)}</span>
            </span>
            <button
              type="button"
              className="text-xs text-danger"
              aria-label={`Delete canned reply ${c.shortcut}`}
              onClick={async () => {
                await api(`/canned-replies/${c.id}`, { method: 'DELETE' }).catch(() => undefined);
                await reload();
              }}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
      <form
        className="mt-3 space-y-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          setBusy(true);
          try {
            await api('/canned-replies', { body: { shortcut, body } });
            setShortcut('');
            setBody('');
            await reload();
          } catch (x) {
            setErr(x instanceof ApiError ? (x.details[0]?.message ?? x.message) : 'Could not save.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <label htmlFor="canned-shortcut" className="label">
          Shortcut
        </label>
        <input
          id="canned-shortcut"
          className="input"
          placeholder="e.g. hours"
          value={shortcut}
          onChange={(e) => setShortcut(e.target.value)}
        />
        <label htmlFor="canned-body" className="label">
          Reply text
        </label>
        <textarea
          id="canned-body"
          className="input min-h-16 py-2"
          value={body}
          maxLength={2000}
          onChange={(e) => setBody(e.target.value)}
        />
        {err && <p className="text-sm text-danger">{err}</p>}
        <button type="submit" className="btn-secondary" disabled={busy || !shortcut || !body.trim()}>
          Add canned reply
        </button>
      </form>
    </details>
  );
}
