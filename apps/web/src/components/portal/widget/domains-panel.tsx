'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { date } from '@/lib/format';
import { CopyButton } from './copy-button';

type Method = 'dns_txt' | 'file' | 'meta';
interface Domain {
  id: string;
  hostname: string;
  status: 'pending' | 'verified' | 'failed' | 'revoked';
  method: Method;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  lastHandshakeAt: string | null;
  reason?: string;
  instructions: {
    dns_txt: { name: string; type: string; value: string };
    file: { url: string; contents: string };
    meta: { tag: string };
  };
}

const METHOD_LABEL: Record<Method, string> = {
  dns_txt: 'DNS TXT record',
  file: 'Upload a file',
  meta: 'Meta tag on home page',
};
const STATUS: Record<Domain['status'], { label: string; cls: string }> = {
  pending: { label: 'Not verified', cls: 'bg-bg-soft text-ink-2' },
  failed: { label: 'Check failed', cls: 'bg-danger/10 text-danger' },
  verified: { label: 'Verified', cls: 'bg-success/15 text-ink' },
  revoked: { label: 'Revoked', cls: 'bg-bg-soft text-ink-3' },
};

export function DomainsPanel({ botId, editable }: { botId: string; editable: boolean }) {
  const [domains, setDomains] = useState<Domain[] | null>(null);
  const [host, setHost] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api<Domain[]>(`/domains?botId=${botId}`)
      .then((d) => live && setDomains(d))
      .catch((e) => live && setErr(e instanceof ApiError ? e.message : 'Could not load domains.'));
    return () => {
      live = false;
    };
  }, [botId]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy('add');
    try {
      const d = await api<Domain>('/domains', { body: { botId, hostname: host } });
      setDomains((x) => [...(x ?? []), d]);
      setHost('');
    } catch (e) {
      setErr(e instanceof ApiError ? (e.details[0]?.message ?? e.message) : 'Could not add the domain.');
    } finally {
      setBusy(null);
    }
  }

  async function verify(d: Domain, method: Method) {
    setBusy(d.id);
    try {
      const r = await api<Domain>(`/domains/${d.id}/verify`, { body: { method } });
      setDomains((x) => x?.map((y) => (y.id === d.id ? r : y)) ?? null);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not run the check.');
    } finally {
      setBusy(null);
    }
  }

  async function remove(d: Domain) {
    if (!window.confirm(`Remove ${d.hostname}? The chat stops appearing there immediately.`)) return;
    setBusy(d.id);
    try {
      await api(`/domains/${d.id}`, { method: 'DELETE' });
      setDomains((x) => x?.filter((y) => y.id !== d.id) ?? null);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not remove the domain.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <p className="text-sm text-ink-3">
        The chat only appears on domains you verify. Add each exact host separately, for example{' '}
        <code className="rounded bg-bg-soft px-1">example.com</code> and{' '}
        <code className="rounded bg-bg-soft px-1">www.example.com</code>.
      </p>
      {editable && (
        <form onSubmit={add} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Field
              label="Domain"
              required
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="www.example.com"
            />
          </div>
          <button className="btn-primary" disabled={busy === 'add' || !host.trim()}>
            {busy === 'add' ? 'Adding…' : 'Add domain'}
          </button>
        </form>
      )}
      {err && <Alert>{err}</Alert>}
      {domains === null ? (
        <p className="text-ink-3">Loading…</p>
      ) : domains.length === 0 ? (
        <p className="text-ink-3">No domains yet.</p>
      ) : (
        <ul className="space-y-4">
          {domains.map((d) => (
            <li key={d.id} className="card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-ink">{d.hostname}</p>
                  <p className="text-xs text-ink-3">
                    {d.status === 'verified'
                      ? `Verified ${date(d.verifiedAt)} via ${METHOD_LABEL[d.method].toLowerCase()}. `
                      : ''}
                    {d.lastHandshakeAt
                      ? `Widget last loaded there ${date(d.lastHandshakeAt)}.`
                      : d.status === 'verified'
                        ? 'Widget not seen on this site yet.'
                        : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`badge ${STATUS[d.status].cls}`}>{STATUS[d.status].label}</span>
                  {editable && (
                    <button
                      className="btn-ghost min-h-9 px-3 text-sm"
                      onClick={() => remove(d)}
                      disabled={busy === d.id}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
              {d.status !== 'verified' && (
                <div className="mt-4 space-y-3">
                  {d.status === 'failed' && d.reason && <Alert>{d.reason}</Alert>}
                  <p className="text-sm text-ink-2">
                    Prove you control this domain with any one of these, then run the check.
                  </p>
                  <Method
                    title={METHOD_LABEL.dns_txt}
                    lines={[
                      ['Name', d.instructions.dns_txt.name],
                      ['Type', 'TXT'],
                      ['Value', d.instructions.dns_txt.value],
                    ]}
                    copy={d.instructions.dns_txt.value}
                    action={editable ? () => verify(d, 'dns_txt') : undefined}
                    busy={busy === d.id}
                  />
                  <Method
                    title={METHOD_LABEL.file}
                    lines={[
                      ['URL', d.instructions.file.url],
                      ['File contents', d.instructions.file.contents],
                    ]}
                    copy={d.instructions.file.contents}
                    action={editable ? () => verify(d, 'file') : undefined}
                    busy={busy === d.id}
                  />
                  <Method
                    title={METHOD_LABEL.meta}
                    lines={[['Add inside <head>', d.instructions.meta.tag]]}
                    copy={d.instructions.meta.tag}
                    action={editable ? () => verify(d, 'meta') : undefined}
                    busy={busy === d.id}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Method({
  title,
  lines,
  copy,
  action,
  busy,
}: {
  title: string;
  lines: [string, string][];
  copy: string;
  action?: () => void;
  busy: boolean;
}) {
  return (
    <details className="rounded-xl border border-line p-3">
      <summary className="cursor-pointer text-sm font-medium text-ink">{title}</summary>
      <dl className="mt-3 grid gap-2 text-sm">
        {lines.map(([k, v]) => (
          <div key={k} className="grid gap-1 sm:grid-cols-[8rem_1fr]">
            <dt className="text-ink-3">{k}</dt>
            <dd className="font-mono text-xs break-all text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex gap-2">
        <CopyButton text={copy} label={`Copy ${title.toLowerCase()} value`} />
        {action && (
          <button
            type="button"
            className="btn-secondary min-h-9 px-3 text-sm"
            onClick={action}
            disabled={busy}
          >
            {busy ? 'Checking…' : 'Check now'}
          </button>
        )}
      </div>
    </details>
  );
}
