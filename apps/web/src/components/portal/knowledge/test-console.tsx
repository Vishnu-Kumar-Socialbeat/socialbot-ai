'use client';
import { useRef, useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/form';
import { api, ApiError, apiStream } from '@/lib/api-client';

interface Cite {
  n: number;
  title: string;
  url: string | null;
  page: number | null;
}
interface Turn {
  role: 'user' | 'assistant';
  content: string;
  citations?: Cite[];
  abstained?: boolean;
  error?: boolean;
}
interface Passage {
  chunkId: string;
  sourceTitle: string;
  content: string;
  url: string | null;
  page: number | null;
  via: string[];
}

const where = (c: { url: string | null; page: number | null }) =>
  c.page ? `page ${c.page}` : c.url ? new URL(c.url).pathname : '';

export function TestConsole({
  botId,
  ai,
  workspaceActive,
}: {
  botId: string;
  ai: { answering: boolean; semanticSearch: boolean };
  workspaceActive: boolean;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [passages, setPassages] = useState<Passage[] | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const session = useRef<string>(crypto.randomUUID());
  const abort = useRef<AbortController | null>(null);

  async function ask(e: FormEvent) {
    e.preventDefault();
    const question = q.trim();
    if (!question || busy) return;
    setErr(null);
    setBusy(true);
    setQ('');
    try {
      const r = await api<{ results: Passage[] }>('/knowledge/search', { body: { botId, query: question } });
      setPassages(r.results);
      if (!ai.answering || !workspaceActive) return;
      const history = turns.filter((t) => !t.error).map(({ role, content }) => ({ role, content }));
      setTurns((t) => [...t, { role: 'user', content: question }, { role: 'assistant', content: '' }]);
      abort.current = new AbortController();
      await apiStream(
        '/ai/test-chat',
        { botId, sessionId: session.current, message: question, history },
        (event, data) => {
          const d = data as { text?: string; citations?: Cite[]; abstained?: boolean; message?: string };
          setTurns((t) => {
            const last = { ...t[t.length - 1]! };
            if (event === 'delta') last.content += d.text ?? '';
            if (event === 'done') Object.assign(last, { citations: d.citations, abstained: d.abstained });
            if (event === 'error')
              Object.assign(last, { content: d.message ?? 'Something went wrong.', error: true });
            return [...t.slice(0, -1), last];
          });
        },
        abort.current.signal,
      );
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Could not get an answer. Please try again.');
      setTurns((t) => (t.at(-1)?.role === 'assistant' && !t.at(-1)?.content ? t.slice(0, -2) : t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6 pt-6 lg:grid-cols-[1fr_380px]">
      <section className="card flex min-h-[460px] flex-col" aria-labelledby="console">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
          <h2 id="console" className="font-semibold text-ink">
            Ask your assistant
          </h2>
          {turns.length > 0 && (
            <button
              type="button"
              className="btn-ghost min-h-8 px-2 text-sm"
              onClick={() => {
                abort.current?.abort();
                setTurns([]);
                setPassages(null);
                session.current = crypto.randomUUID();
              }}
            >
              New conversation
            </button>
          )}
        </div>
        {!ai.answering && (
          <div className="px-5 pt-4">
            <Alert tone="info">
              AI answers are not configured on this environment yet. You can still check which passages the
              assistant would use for a question.
            </Alert>
          </div>
        )}
        <div
          className="flex-1 space-y-4 overflow-y-auto p-5"
          role="log"
          aria-live="polite"
          aria-label="Test conversation"
        >
          {turns.length === 0 && (
            <p className="text-sm text-ink-3">
              Ask a question a visitor might ask. Answers come only from your knowledge, with sources. Each
              conversation here counts as one AI session.
            </p>
          )}
          {turns.map((t, i) =>
            t.role === 'user' ? (
              <p
                key={i}
                className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-blue px-3.5 py-2 text-sm text-white"
              >
                {t.content}
              </p>
            ) : (
              <div key={i} className="max-w-[90%]">
                <div
                  className={`rounded-2xl rounded-tl-md border px-3.5 py-2 text-sm whitespace-pre-line ${t.error ? 'border-danger/30 bg-danger/5 text-ink' : 'border-violet/15 bg-violet-soft text-ink'}`}
                >
                  {t.content || <span className="text-ink-3">Thinking…</span>}
                </div>
                {t.abstained && (
                  <p className="mt-1 text-xs text-ink-3">
                    The assistant did not find this in your knowledge, so it did not guess.
                  </p>
                )}
                {t.citations && t.citations.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 text-xs text-ink-3">
                    {t.citations.map((c) => (
                      <li key={c.n}>
                        [{c.n}]{' '}
                        {c.url ? (
                          <a href={c.url} target="_blank" rel="noopener noreferrer" className="underline">
                            {c.title}
                          </a>
                        ) : (
                          c.title
                        )}{' '}
                        {where(c) && `· ${where(c)}`}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ),
          )}
        </div>
        {err && (
          <div className="px-5">
            <Alert>{err}</Alert>
          </div>
        )}
        <form onSubmit={ask} className="flex gap-2 border-t border-line p-4">
          <label htmlFor="ask" className="sr-only">
            Your question
          </label>
          <input
            id="ask"
            className="input"
            autoComplete="off"
            maxLength={2000}
            placeholder="e.g. What are your delivery hours?"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="btn-primary px-4" disabled={busy || !q.trim()}>
            {busy ? '…' : 'Ask'}
          </button>
        </form>
      </section>
      <section className="card p-5" aria-labelledby="passages">
        <h2 id="passages" className="font-semibold text-ink">
          Passages used
        </h2>
        <p className="mt-1 text-xs text-ink-3">
          {ai.semanticSearch
            ? 'Keyword and meaning-based search.'
            : 'Keyword search. Meaning-based search turns on when embeddings are configured.'}
        </p>
        {passages === null ? (
          <p className="mt-3 text-sm text-ink-3">Ask a question to see what the assistant retrieves.</p>
        ) : passages.length === 0 ? (
          <p className="mt-3 text-sm text-ink-3">
            Nothing relevant found. Add a document or FAQ that covers this.
          </p>
        ) : (
          <ol className="mt-3 space-y-3">
            {passages.map((p, i) => (
              <li key={p.chunkId} className="rounded-xl border border-line p-3 text-sm">
                <p className="font-medium text-ink">
                  [{i + 1}] {p.sourceTitle}{' '}
                  {where(p) && <span className="font-normal text-ink-3">· {where(p)}</span>}
                </p>
                <p className="mt-1 line-clamp-5 text-ink-2">{p.content}</p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
