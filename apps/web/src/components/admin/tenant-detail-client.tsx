'use client';
import Link from 'next/link';
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { date, inr, METRIC_LABELS, quantity } from '@/lib/format';
import { StatusBadge } from './tenants-client';

interface Detail {
  tenant: {
    id: string;
    name: string;
    slug: string;
    website: string | null;
    industry: string | null;
    status: string;
    gstinOnFile: boolean;
    graceUntil: string | null;
    suspendedAt: string | null;
    createdAt: string;
  };
  subscription: {
    planId: string;
    status: string;
    gateway: string;
    mode: string;
    currentPeriodEnd: string | null;
    graceUntil: string | null;
  } | null;
  members: { role: string; count: number }[];
  bots: { id: string; name: string; status: string }[];
  domains: { hostname: string; status: string }[];
  knowledge: { sources: number; failedJobs: number };
  usageMonth: Record<string, number>;
  invoices: { status: string; amountPaise: number; issuedAt: string | null; paidAt: string | null }[];
  activity: { conversations30d: number; leads30d: number };
  supportGrants: {
    id: string;
    reason: string;
    expiresAt: string;
    revokedAt: string | null;
    createdAt: string;
  }[];
  audit: { action: string; actorType: string; targetType: string; createdAt: string }[];
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="card space-y-3 p-5">
      <h2 id={id} className="font-semibold text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  });

export function TenantDetailClient({ id, canChangeStatus }: { id: string; canChangeStatus: boolean }) {
  const reasonId = useId();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setD(await api<Detail>(`/admin/tenants/${id}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load this workspace.');
    }
  }, [id]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  async function changeStatus(e: FormEvent) {
    e.preventDefault();
    if (!d) return;
    const next = d.tenant.status === 'suspended' ? 'active' : 'suspended';
    setBusy(true);
    setMsg(null);
    try {
      await api(`/admin/tenants/${id}/status`, { body: { status: next, reason } });
      setReason('');
      setMsg({
        tone: 'success',
        text:
          next === 'suspended'
            ? 'Workspace suspended. Its widgets stop answering now.'
            : 'Workspace reactivated.',
      });
      await load();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not change the status.' });
    } finally {
      setBusy(false);
    }
  }

  if (error)
    return (
      <div className="space-y-4">
        <Link href="/admin/tenants" className="text-sm text-blue hover:underline">
          ← Workspaces
        </Link>
        <Alert>{error}</Alert>
      </div>
    );
  if (!d) return <p className="text-ink-3">Loading…</p>;
  const t = d.tenant;
  const suspended = t.status === 'suspended';
  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/tenants" className="text-sm text-blue hover:underline">
          ← Workspaces
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{t.name}</h1>
          <StatusBadge status={t.status} />
        </div>
        <p className="mt-1 text-sm text-ink-3">
          {t.slug} · created {date(t.createdAt)}
          {t.website && <> · {t.website}</>}
          {t.industry && <> · {t.industry}</>}
        </p>
        <p className="mt-2 text-xs text-ink-3">Opening this page is recorded in the client’s audit log.</p>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="Subscription">
          {d.subscription ? (
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="text-ink-3">Plan</dt>
              <dd>{d.subscription.planId}</dd>
              <dt className="text-ink-3">Status</dt>
              <dd>{d.subscription.status}</dd>
              <dt className="text-ink-3">Gateway</dt>
              <dd>
                {d.subscription.gateway} ({d.subscription.mode})
              </dd>
              <dt className="text-ink-3">Period ends</dt>
              <dd>{date(d.subscription.currentPeriodEnd)}</dd>
              <dt className="text-ink-3">GSTIN on file</dt>
              <dd>{t.gstinOnFile ? 'Yes' : 'No'}</dd>
            </dl>
          ) : (
            <p className="text-sm text-ink-2">No subscription yet.</p>
          )}
          {d.invoices.length > 0 && (
            <ul className="divide-y divide-line text-sm">
              {d.invoices.map((i, k) => (
                <li key={k} className="flex justify-between py-1.5">
                  <span>{date(i.issuedAt)}</span>
                  <span className="tabular-nums">
                    {inr(i.amountPaise)} · {i.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Usage this month">
          {Object.keys(d.usageMonth).length === 0 ? (
            <p className="text-sm text-ink-2">No usage recorded this month.</p>
          ) : (
            <dl className="grid grid-cols-2 gap-2 text-sm">
              {Object.entries(d.usageMonth).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-ink-3">{METRIC_LABELS[k]?.label ?? k}</dt>
                  <dd className="tabular-nums">{quantity(Number(v), METRIC_LABELS[k]?.unit)}</dd>
                </div>
              ))}
            </dl>
          )}
          <p className="text-sm text-ink-2">
            {d.activity.conversations30d} conversations and {d.activity.leads30d} leads in the last 30 days.
          </p>
        </Section>
        <Section title="Setup">
          <p className="text-sm text-ink-2">
            Team: {d.members.map((m) => `${m.count} ${m.role}`).join(', ') || 'none'}
          </p>
          <p className="text-sm text-ink-2">
            Bots: {d.bots.map((b) => `${b.name} (${b.status})`).join(', ') || 'none'}
          </p>
          <p className="text-sm text-ink-2">
            Domains: {d.domains.map((x) => `${x.hostname} (${x.status})`).join(', ') || 'none'}
          </p>
          <p className="text-sm text-ink-2">
            Knowledge sources: {d.knowledge.sources}, failed jobs: {d.knowledge.failedJobs}
          </p>
        </Section>
        <Section title="Support access granted by the client">
          {d.supportGrants.length === 0 ? (
            <p className="text-sm text-ink-2">None.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {d.supportGrants.map((g) => (
                <li key={g.id}>
                  <span className="text-ink">{g.reason}</span>
                  <span className="block text-xs text-ink-3">
                    {g.revokedAt ? `Withdrawn ${when(g.revokedAt)}` : `Until ${when(g.expiresAt)}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
      {canChangeStatus && ['active', 'suspended', 'past_due', 'grace'].includes(t.status) && (
        <Section title={suspended ? 'Reactivate workspace' : 'Suspend workspace'}>
          <p className="text-sm text-ink-2">
            {suspended
              ? 'Restores the dashboard and the website widgets.'
              : 'The client keeps read-only access to their data. Their website widgets stop answering at once.'}
          </p>
          <form onSubmit={changeStatus} className="space-y-3">
            <div>
              <label htmlFor={reasonId} className="label">
                Reason (kept in the audit log)
              </label>
              <textarea
                id={reasonId}
                className="input min-h-20"
                required
                minLength={5}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className={suspended ? 'btn-primary' : 'btn-primary bg-danger hover:bg-danger/90'}
              disabled={busy || reason.trim().length < 5}
            >
              {busy ? 'Saving…' : suspended ? 'Reactivate' : 'Suspend'}
            </button>
          </form>
        </Section>
      )}
      <Section title="Recent activity (actions only)">
        {d.audit.length === 0 ? (
          <p className="text-sm text-ink-2">Nothing recorded yet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {d.audit.map((a, k) => (
              <li key={k} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span>
                  <span className="font-mono text-xs">{a.action}</span>{' '}
                  <span className="text-ink-3">by {a.actorType}</span>
                </span>
                <span className="text-ink-3">{when(a.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
