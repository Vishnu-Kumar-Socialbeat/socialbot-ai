'use client';
import { CONSENT_NOTICE, LEAD_STATUSES } from '@socialbot/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';

type Status = (typeof LEAD_STATUSES)[number];
type Consent = { service_followup: boolean | null; marketing: boolean | null };

interface LeadRow {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  productInterest: string | null;
  status: Status;
  score: number;
  callbackRequested: boolean;
  duplicateOfId: string | null;
  owner: { id: string; name: string | null } | null;
  summary: { status: string; content: string | null } | null;
  consent: Consent;
  createdAt: string;
}

interface Summary {
  kind: 'short' | 'detailed';
  status: 'pending' | 'ready' | 'failed' | string;
  content: string | null;
  error: string | null;
  version: number;
  editedBy: string | null;
  updatedAt: string;
}

interface LeadDetail extends Omit<LeadRow, 'summary' | 'duplicateOfId'> {
  area: string | null;
  pinCode: string | null;
  sourceUrl: string | null;
  utm: Record<string, string> | null;
  scoreRationale: { signal: string; points: number }[] | null;
  conversationId: string | null;
  updatedAt: string;
  summaries: { short: Summary | null; detailed: Summary | null };
  consentLog: {
    purpose: string;
    granted: boolean;
    noticeVersion: string;
    source: string;
    createdAt: string;
  }[];
  duplicates: { id: string; name: string | null; createdAt: string }[];
  transcript: { seq: number; author: string; authorName: string | null; body: string; createdAt: string }[];
}

const STATUS_LABEL: Record<Status, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  converted: 'Converted',
  closed: 'Closed',
};
const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
const consentText = (v: boolean | null) => (v === null ? 'Not asked' : v ? 'Yes' : 'No');

export function LeadsClient({
  selfUserId,
  selfName,
  canUpdate,
  canExport,
  initialOpen,
}: {
  selfUserId: string;
  selfName: string;
  canUpdate: boolean;
  canExport: boolean;
  initialOpen: string | null;
}) {
  const [items, setItems] = useState<LeadRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<'' | Status>('');
  const [callback, setCallback] = useState<'' | 'true'>('');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(initialOpen);

  const load = useCallback(
    async (more: boolean, after: string | null) => {
      if (!more) setLoading(true);
      const p = new URLSearchParams();
      if (status) p.set('status', status);
      if (callback) p.set('callback', callback);
      if (q.trim()) p.set('q', q.trim());
      if (more && after) p.set('cursor', after);
      try {
        const res = await api<{ items: LeadRow[]; nextCursor: string | null }>(`/leads?${p}`);
        setItems((cur) => (more ? [...cur, ...res.items] : res.items));
        setCursor(res.nextCursor);
        setError(null);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : 'Could not load leads.');
      } finally {
        setLoading(false);
      }
    },
    [status, callback, q],
  );

  useEffect(() => {
    const t = setTimeout(() => void load(false, null), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-ink">Leads</h1>
          <p className="mt-1 text-sm text-ink-2">
            Contacts captured by your bot, with consent and a transparent intent score.
          </p>
        </div>
        {canExport && <ExportBox status={status} />}
      </div>

      <div className="card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-48 flex-1">
          <label htmlFor="lead-search" className="label">
            Search
          </label>
          <input
            id="lead-search"
            type="search"
            className="input"
            placeholder="Name, city, product, or exact phone/email"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="lead-status" className="label">
            Status
          </label>
          <select
            id="lead-status"
            className="input"
            value={status}
            onChange={(e) => setStatus(e.target.value as Status | '')}
          >
            <option value="">All statuses</option>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            checked={callback === 'true'}
            onChange={(e) => setCallback(e.target.checked ? 'true' : '')}
          />
          Callback requested
        </label>
      </div>

      {error && <Alert>{error}</Alert>}

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <caption className="sr-only">Leads</caption>
          <thead className="border-b border-line text-xs text-ink-3 uppercase">
            <tr>
              <th scope="col" className="p-3">
                Contact
              </th>
              <th scope="col" className="p-3">
                Interest
              </th>
              <th scope="col" className="p-3">
                Score
              </th>
              <th scope="col" className="p-3">
                Status
              </th>
              <th scope="col" className="p-3">
                Owner
              </th>
              <th scope="col" className="p-3">
                Captured
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line" aria-busy={loading}>
            {!loading && items.length === 0 && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-ink-2">
                  No leads match. Leads appear when visitors leave their details in the widget.
                </td>
              </tr>
            )}
            {items.map((l) => (
              <tr key={l.id} className="hover:bg-bg-soft">
                <td className="p-3">
                  <button
                    type="button"
                    className="text-left font-medium text-blue hover:underline"
                    onClick={() => setOpen(l.id)}
                  >
                    {l.name || l.phone || l.email || 'Unnamed lead'}
                  </button>
                  <div className="text-xs text-ink-3">
                    {[l.phone, l.email].filter(Boolean).join(' · ')}
                    {l.duplicateOfId && <span className="ml-1 text-warn">· Possible duplicate</span>}
                  </div>
                </td>
                <td className="p-3 text-ink-2">
                  {l.productInterest ?? '—'}
                  {l.callbackRequested && (
                    <span className="ml-1 rounded bg-blue-soft px-1.5 text-xs text-blue">Callback</span>
                  )}
                </td>
                <td className="p-3 font-semibold text-ink">{l.score}</td>
                <td className="p-3">{STATUS_LABEL[l.status]}</td>
                <td className="p-3 text-ink-2">
                  {l.owner ? (l.owner.id === selfUserId ? 'You' : l.owner.name) : '—'}
                </td>
                <td className="p-3 text-ink-2">{when(l.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {cursor && (
          <div className="border-t border-line p-3">
            <button type="button" className="btn-secondary w-full" onClick={() => void load(true, cursor)}>
              Load more
            </button>
          </div>
        )}
      </div>

      {open && (
        <LeadDrawer
          id={open}
          selfUserId={selfUserId}
          selfName={selfName}
          canUpdate={canUpdate}
          onClose={() => setOpen(null)}
          onChanged={() => void load(false, null)}
        />
      )}
    </div>
  );
}

function ExportBox({ status }: { status: '' | Status }) {
  const [purpose, setPurpose] = useState<'service' | 'marketing'>('service');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <label htmlFor="export-purpose" className="label">
          Export for
        </label>
        <select
          id="export-purpose"
          className="input"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value as 'service' | 'marketing')}
        >
          <option value="service">Follow-up (all matching)</option>
          <option value="marketing">Marketing (consented only)</option>
        </select>
      </div>
      <button
        type="button"
        className="btn-secondary"
        disabled={busy}
        onClick={async () => {
          setErr(null);
          setBusy(true);
          try {
            const r = await api<{ url: string }>('/leads/export', {
              body: { purpose, ...(status ? { status } : {}) },
            });
            // Single-use link bound to this user; the browser downloads it through the same-origin proxy.
            const link = document.createElement('a');
            link.href = `/api${r.url}`;
            link.rel = 'noopener';
            link.click();
          } catch (e) {
            setErr(e instanceof ApiError ? e.message : 'Export failed.');
          } finally {
            setBusy(false);
          }
        }}
      >
        Export CSV
      </button>
      {err && <p className="w-full text-sm text-danger">{err}</p>}
    </div>
  );
}

function LeadDrawer({
  id,
  selfUserId,
  selfName,
  canUpdate,
  onClose,
  onChanged,
}: {
  id: string;
  selfUserId: string;
  selfName: string;
  canUpdate: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [d, setD] = useState<LeadDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<'short' | 'detailed' | null>(null);
  const [text, setText] = useState('');
  const closeRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      setD(await api<LeadDetail>(`/leads/${id}`));
      setErr(null);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not open this lead.');
    }
  }, [id]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    closeRef.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [load, onClose]);

  // While a summary is being written, check back every few seconds.
  const pending = d && [d.summaries.short, d.summaries.detailed].some((s) => s?.status === 'pending');
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [pending, load]);

  async function act(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setErr(null);
    setNotice(null);
    try {
      await fn();
      if (done) setNotice(done);
      await load();
      onChanged();
    } catch (e) {
      setErr(e instanceof ApiError ? (e.details[0]?.message ?? e.message) : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  const patch = (body: Record<string, unknown>, done: string) =>
    act('patch', () => api(`/leads/${id}`, { method: 'PATCH', body }), done);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-ink/30" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lead-title"
        className="h-full w-full max-w-2xl overflow-y-auto bg-bg p-5 shadow-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="lead-title" className="text-xl font-semibold text-ink">
            {d ? d.name || d.phone || d.email || 'Unnamed lead' : 'Lead'}
          </h2>
          <button ref={closeRef} type="button" className="btn-ghost min-h-9 px-3" onClick={onClose}>
            Close
          </button>
        </div>
        {err && (
          <div className="mt-3">
            <Alert>{err}</Alert>
          </div>
        )}
        {notice && (
          <div className="mt-3">
            <Alert tone="success">{notice}</Alert>
          </div>
        )}
        {!d ? (
          !err && <div className="mt-6 h-40 animate-pulse rounded-xl bg-bg-soft" aria-busy="true" />
        ) : (
          <div className="mt-4 space-y-6 text-sm">
            <section aria-label="Contact" className="grid gap-3 sm:grid-cols-2">
              <Info label="Phone" value={d.phone} />
              <Info label="Email" value={d.email} />
              <Info label="City" value={[d.city, d.area, d.pinCode].filter(Boolean).join(', ') || null} />
              <Info label="Product interest" value={d.productInterest} />
              <Info label="Source page" value={d.sourceUrl} />
              <Info label="Captured" value={when(d.createdAt)} />
              {d.utm && Object.keys(d.utm).length > 0 && (
                <Info
                  label="Campaign"
                  value={Object.entries(d.utm)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(' · ')}
                />
              )}
            </section>

            <section aria-label="Work this lead" className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="lead-status-edit" className="label">
                  Status
                </label>
                <select
                  id="lead-status-edit"
                  className="input"
                  value={d.status}
                  disabled={!canUpdate || !!busy}
                  onChange={(e) => void patch({ status: e.target.value }, 'Status updated.')}
                >
                  {LEAD_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <span className="label">Owner</span>
                <p className="flex min-h-11 items-center gap-2">
                  <span className="text-ink">
                    {d.owner ? (d.owner.id === selfUserId ? `You (${selfName})` : d.owner.name) : 'Nobody'}
                  </span>
                  {canUpdate && d.owner?.id !== selfUserId && (
                    <button
                      type="button"
                      className="text-blue"
                      disabled={!!busy}
                      onClick={() => void patch({ ownerUserId: selfUserId }, 'You own this lead now.')}
                    >
                      Assign to me
                    </button>
                  )}
                  {canUpdate && d.owner && (
                    <button
                      type="button"
                      className="text-ink-3"
                      disabled={!!busy}
                      onClick={() => void patch({ ownerUserId: null }, 'Owner removed.')}
                    >
                      Remove
                    </button>
                  )}
                </p>
              </div>
            </section>

            <section aria-labelledby="score-h">
              <h3 id="score-h" className="font-semibold text-ink">
                Intent score: {d.score} / 100
              </h3>
              <ul className="mt-1 list-disc pl-5 text-ink-2">
                {(d.scoreRationale ?? []).map((r, i) => (
                  <li key={i}>{`${r.signal} (+${r.points})`}</li>
                ))}
                {(!d.scoreRationale || d.scoreRationale.length === 0) && <li>No scoring signals.</li>}
              </ul>
            </section>

            {(['short', 'detailed'] as const).map((kind) => {
              const s = d.summaries[kind];
              return (
                <section key={kind} aria-labelledby={`sum-${kind}`}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 id={`sum-${kind}`} className="font-semibold text-ink">
                      {kind === 'short' ? 'Short summary' : 'Detailed summary'}
                    </h3>
                    {canUpdate && s?.status === 'ready' && editing !== kind && (
                      <button
                        type="button"
                        className="text-blue"
                        onClick={() => {
                          setEditing(kind);
                          setText(s.content ?? '');
                        }}
                      >
                        Edit
                      </button>
                    )}
                  </div>
                  {editing === kind ? (
                    <form
                      className="mt-2 space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void act(
                          'sum',
                          async () => {
                            await api(`/leads/${id}/summaries/${kind}`, {
                              method: 'PUT',
                              body: { content: text },
                            });
                            setEditing(null);
                          },
                          'Summary saved as a new version.',
                        );
                      }}
                    >
                      <label htmlFor={`sum-edit-${kind}`} className="sr-only">
                        Edit {kind} summary
                      </label>
                      <textarea
                        id={`sum-edit-${kind}`}
                        className="input min-h-28 py-2"
                        value={text}
                        maxLength={4000}
                        onChange={(e) => setText(e.target.value)}
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          className="btn-primary"
                          disabled={busy === 'sum' || !text.trim()}
                        >
                          Save
                        </button>
                        <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : !s ? (
                    <p className="mt-1 text-ink-3">Not generated yet.</p>
                  ) : s.status === 'pending' ? (
                    <p className="mt-1 text-ink-3" role="status">
                      Writing the summary…
                    </p>
                  ) : s.status === 'failed' ? (
                    <p className="mt-1 text-danger">The summary could not be generated. Try regenerating.</p>
                  ) : (
                    <>
                      <p className="mt-1 whitespace-pre-wrap text-ink">{s.content}</p>
                      <p className="mt-1 text-xs text-ink-3">
                        Version {s.version}
                        {s.editedBy ? ` · edited by ${s.editedBy}` : ' · AI generated'}
                      </p>
                    </>
                  )}
                </section>
              );
            })}
            {canUpdate && d.conversationId && (
              <button
                type="button"
                className="btn-secondary"
                disabled={!!busy || !!pending}
                onClick={() =>
                  void act(
                    'regen',
                    () => api(`/leads/${id}/summaries/regenerate`, { method: 'POST' }),
                    'Regenerating both summaries from the transcript.',
                  )
                }
              >
                Regenerate summaries
              </button>
            )}

            <section aria-labelledby="consent-h">
              <h3 id="consent-h" className="font-semibold text-ink">
                Consent
              </h3>
              <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ['service_followup', 'Follow-up about this request', CONSENT_NOTICE.serviceFollowup],
                    ['marketing', 'Marketing', CONSENT_NOTICE.marketing],
                  ] as const
                ).map(([purpose, label, wording]) => {
                  const v = d.consent[purpose];
                  return (
                    <div key={purpose} className="rounded-xl border border-line p-3">
                      <dt className="font-medium text-ink">{label}</dt>
                      <dd className="text-xs text-ink-3">“{wording}”</dd>
                      <dd className="mt-1">{consentText(v)}</dd>
                      {canUpdate && v === true && (
                        <dd>
                          <button
                            type="button"
                            className="mt-1 text-danger"
                            disabled={!!busy}
                            onClick={() =>
                              void act(
                                'consent',
                                () => api(`/leads/${id}/consent`, { body: { purpose, granted: false } }),
                                'Withdrawal recorded.',
                              )
                            }
                          >
                            Record withdrawal
                          </button>
                        </dd>
                      )}
                    </div>
                  );
                })}
              </dl>
              <p className="mt-2 text-xs text-ink-3">
                Consent can only be granted by the visitor. You can record a withdrawal they asked for.
              </p>
              {d.consentLog.length > 0 && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-ink-2">History ({d.consentLog.length})</summary>
                  <ul className="mt-1 space-y-1 text-xs text-ink-2">
                    {d.consentLog.map((c, i) => (
                      <li key={i}>
                        {when(c.createdAt)} · {c.purpose === 'marketing' ? 'Marketing' : 'Follow-up'}{' '}
                        {c.granted ? 'granted' : 'withdrawn'} · {c.source} · notice {c.noticeVersion}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>

            {d.duplicates.length > 0 && (
              <section aria-labelledby="dup-h">
                <h3 id="dup-h" className="font-semibold text-ink">
                  Same phone or email
                </h3>
                <ul className="mt-1 text-ink-2">
                  {d.duplicates.map((x) => (
                    <li key={x.id}>
                      {x.name || 'Unnamed'} · {when(x.createdAt)}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section aria-labelledby="tr-h">
              <h3 id="tr-h" className="font-semibold text-ink">
                Transcript
              </h3>
              {d.transcript.length === 0 ? (
                <p className="mt-1 text-ink-3">No chat transcript for this lead.</p>
              ) : (
                <ol className="mt-2 space-y-2">
                  {d.transcript.map((m) => (
                    <li key={m.seq} className={m.author === 'system' ? 'text-center text-xs text-ink-3' : ''}>
                      {m.author !== 'system' && (
                        <span className="font-medium text-ink">
                          {m.author === 'visitor'
                            ? 'Visitor'
                            : m.author === 'ai'
                              ? 'AI'
                              : (m.authorName ?? 'Agent')}
                          :{' '}
                        </span>
                      )}
                      <span className="whitespace-pre-wrap text-ink-2">{m.body}</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <div className="text-xs text-ink-3">{label}</div>
      <div className="break-words text-ink">{value || '—'}</div>
    </div>
  );
}
