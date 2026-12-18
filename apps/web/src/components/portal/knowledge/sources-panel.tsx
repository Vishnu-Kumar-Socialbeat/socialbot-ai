'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError, apiUpload } from '@/lib/api-client';
import { date, quantity } from '@/lib/format';

interface Source {
  id: string;
  kind: 'file' | 'url' | 'faq';
  title: string;
  url: string | null;
  status: string;
  createdAt: string;
  bytes: number | null;
  pageCount: number | null;
  error: string | null;
  chunks: number;
}
const BUSY = new Set(['queued', 'scanning', 'extracting', 'indexing']);
const STATUS: Record<string, { label: string; cls: string }> = {
  queued: { label: 'Queued', cls: 'bg-bg-soft text-ink-2' },
  scanning: { label: 'Scanning', cls: 'bg-blue-soft text-blue' },
  extracting: { label: 'Reading', cls: 'bg-blue-soft text-blue' },
  indexing: { label: 'Indexing', cls: 'bg-blue-soft text-blue' },
  ready: { label: 'Ready', cls: 'bg-success/10 text-success' },
  failed: { label: 'Failed', cls: 'bg-danger/10 text-danger' },
};
const ACCEPT =
  '.pdf,.docx,.md,.markdown,.txt,.csv,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown,text/csv';

export function SourcesPanel({ botId, editable }: { botId: string; editable: boolean }) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [maxPages, setMaxPages] = useState('20');
  const [editing, setEditing] = useState<{ id: string; title: string; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setSources((await api<Source[]>(`/knowledge/sources?botId=${botId}`)).filter((s) => s.kind !== 'faq'));
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not load sources.' });
    }
  }, [botId]);

  useEffect(() => {
    let live = true;
    api<Source[]>(`/knowledge/sources?botId=${botId}`)
      .then((r) => live && setSources(r.filter((s) => s.kind !== 'faq')))
      .catch(
        (e: unknown) =>
          live &&
          setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not load sources.' }),
      );
    return () => {
      live = false;
    };
  }, [botId]);
  const processing = sources?.some((s) => BUSY.has(s.status));
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(() => void load(), 2500);
    return () => clearInterval(t);
  }, [processing, load]);

  const fail = (e: unknown, fallback: string) =>
    setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : fallback });

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setMsg(null);
    setBusy('upload');
    let ok = 0;
    for (const f of Array.from(files)) {
      const form = new FormData();
      form.append('botId', botId);
      form.append('file', f);
      try {
        await apiUpload('/knowledge/sources/upload', form);
        ok++;
      } catch (e) {
        fail(e, `Could not upload ${f.name}.`);
      }
    }
    if (fileRef.current) fileRef.current.value = '';
    setBusy(null);
    if (ok)
      setMsg({ tone: 'success', text: `${ok} file${ok > 1 ? 's' : ''} uploaded. Processing starts now.` });
    await load();
  }

  async function addUrl(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy('url');
    try {
      await api('/knowledge/sources/url', {
        body: { botId, url: url.trim(), maxPages: Number(maxPages) || 20 },
      });
      setUrl('');
      setMsg({
        tone: 'success',
        text: 'Website added. We read only public pages on that site, and respect its robots.txt.',
      });
      await load();
    } catch (err) {
      fail(err, 'Could not add the website.');
    } finally {
      setBusy(null);
    }
  }

  async function act(id: string, fn: () => Promise<unknown>, success: string) {
    setMsg(null);
    setBusy(id);
    try {
      await fn();
      setMsg({ tone: 'success', text: success });
      await load();
    } catch (e) {
      fail(e, 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  async function openEditor(s: Source) {
    try {
      const d = await api<{ extractedText: string | null }>(`/knowledge/sources/${s.id}`);
      setEditing({ id: s.id, title: s.title, text: d.extractedText ?? '' });
    } catch (e) {
      fail(e, 'Could not open the text.');
    }
  }

  return (
    <div className="space-y-6 pt-6">
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {editable && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="card p-6" aria-labelledby="up">
            <h2 id="up" className="font-semibold text-ink">
              Upload documents
            </h2>
            <p className="mt-1 text-sm text-ink-3">
              PDF, Word (.docx), Markdown, text or CSV. Files are scanned before use.
            </p>
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void upload(e.dataTransfer.files);
              }}
              className={`mt-4 flex min-h-28 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line p-4 text-center text-sm text-ink-2 hover:border-blue focus-within:border-blue ${busy === 'upload' ? 'opacity-60' : ''}`}
            >
              <span className="font-medium text-ink">
                {busy === 'upload' ? 'Uploading…' : 'Choose files'}
              </span>
              <span className="mt-1 text-xs text-ink-3">or drop them here</span>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept={ACCEPT}
                className="sr-only"
                disabled={busy === 'upload'}
                onChange={(e) => void upload(e.target.files)}
              />
            </label>
          </section>
          <section className="card p-6" aria-labelledby="web">
            <h2 id="web" className="font-semibold text-ink">
              Add a website
            </h2>
            <p className="mt-1 text-sm text-ink-3">
              We read pages on the same site, starting from this address.
            </p>
            <form onSubmit={addUrl} className="mt-4 grid gap-3 sm:grid-cols-[1fr_110px]">
              <Field
                label="Page address"
                type="url"
                inputMode="url"
                required
                placeholder="https://www.example.com/help"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              <Field
                label="Max pages"
                type="number"
                min={1}
                max={500}
                required
                value={maxPages}
                onChange={(e) => setMaxPages(e.target.value)}
              />
              <button className="btn-secondary sm:col-span-2" disabled={busy === 'url' || !url.trim()}>
                {busy === 'url' ? 'Adding…' : 'Add website'}
              </button>
            </form>
          </section>
        </div>
      )}

      <section className="card p-6" aria-labelledby="list" aria-busy={sources === null}>
        <h2 id="list" className="font-semibold text-ink">
          Sources
        </h2>
        {sources === null ? (
          <p className="mt-3 text-sm text-ink-3">Loading…</p>
        ) : sources.length === 0 ? (
          <p className="mt-3 text-sm text-ink-3">
            No documents or websites yet. Add your price list, policies, product sheets or help pages.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {sources.map((s) => {
              const st = STATUS[s.status] ?? { label: s.status, cls: 'bg-bg-soft text-ink-2' };
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-ink">{s.title}</p>
                    <p className="text-sm text-ink-3">
                      {s.kind === 'url' ? 'Website' : 'Document'} · added {date(s.createdAt)}
                      {s.status === 'ready' &&
                        ` · ${s.pageCount ?? 0} ${s.kind === 'url' ? 'pages' : 'pages/sections'} · ${quantity(s.bytes ?? 0, 'bytes')}`}
                    </p>
                    {s.status === 'failed' && s.error && (
                      <p className="mt-1 text-sm text-danger">{s.error}</p>
                    )}
                  </div>
                  <span className={`badge ${st.cls}`} aria-live="polite">
                    {st.label}
                  </span>
                  {editable && (
                    <div className="flex gap-1">
                      {s.status === 'ready' && (
                        <button
                          type="button"
                          className="btn-ghost min-h-9 px-3 text-sm"
                          onClick={() => void openEditor(s)}
                        >
                          Review text<span className="sr-only"> of {s.title}</span>
                        </button>
                      )}
                      {!BUSY.has(s.status) && (
                        <button
                          type="button"
                          className="btn-ghost min-h-9 px-3 text-sm"
                          disabled={!!busy}
                          onClick={() =>
                            act(
                              s.id,
                              () => api(`/knowledge/sources/${s.id}/reindex`, { method: 'POST' }),
                              `${s.title} will be refreshed.`,
                            )
                          }
                        >
                          {s.kind === 'url' ? 'Re-crawl' : 'Reprocess'}
                          <span className="sr-only"> {s.title}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-ghost min-h-9 px-3 text-sm text-danger"
                        disabled={!!busy}
                        onClick={() => {
                          if (window.confirm(`Delete ${s.title}? The assistant stops using it immediately.`))
                            void act(
                              s.id,
                              () => api(`/knowledge/sources/${s.id}`, { method: 'DELETE' }),
                              `${s.title} was deleted.`,
                            );
                        }}
                      >
                        Delete<span className="sr-only"> {s.title}</span>
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {editing && (
        <section className="card p-6" aria-labelledby="edit">
          <h2 id="edit" className="font-semibold text-ink">
            Review extracted text: {editing.title}
          </h2>
          <p className="mt-1 text-sm text-ink-3">
            Fix anything that was read incorrectly. Saving re-indexes this source.
          </p>
          <label htmlFor="extracted" className="sr-only">
            Extracted text
          </label>
          <textarea
            id="extracted"
            className="input mt-3 min-h-80 font-mono text-sm"
            value={editing.text}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
          />
          <div className="mt-3 flex gap-3">
            <button
              type="button"
              className="btn-primary"
              disabled={busy === editing.id || !editing.text.trim()}
              onClick={() =>
                act(
                  editing.id,
                  () =>
                    api(`/knowledge/sources/${editing.id}/text`, {
                      method: 'PATCH',
                      body: { text: editing.text },
                    }),
                  'Text saved. Re-indexing now.',
                ).then(() => setEditing(null))
              }
            >
              Save and re-index
            </button>
            <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
