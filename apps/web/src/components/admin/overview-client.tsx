'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { inr } from '@/lib/format';

interface Summary {
  tenants: Record<string, number>;
  newTenants30d: number;
  aiSessionsMonth: number;
  leadsMonth: number;
  aiTokensMonth: { input: number; output: number };
  aiCostEstimateInr: number | null;
  paidPaiseMonth: number;
  failedIngestion24h: number;
  failedPaymentEvents7d: number;
  waitingChats: number;
  activeSupportGrants: number;
}

const n = (v: number) => new Intl.NumberFormat('en-IN').format(v);

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="card p-4">
      <p className="text-sm text-ink-3">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">{value}</p>
      {note && <p className="mt-1 text-xs text-ink-3">{note}</p>}
    </div>
  );
}

export function AdminOverview() {
  const [s, setS] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Summary>('/admin/summary')
      .then(setS)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the overview.'));
  }, []);
  const total = s ? Object.values(s.tenants).reduce((a, b) => a + Number(b), 0) : 0;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Platform overview</h1>
        <p className="mt-1 text-ink-3">
          This month so far, in IST. Counts and totals only; no customer content.
        </p>
      </div>
      {error && <Alert>{error}</Alert>}
      {!s && !error && <p className="text-ink-3">Loading…</p>}
      {s && (
        <>
          <section aria-labelledby="ws" className="space-y-3">
            <h2 id="ws" className="text-lg font-semibold text-ink">
              Workspaces
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Tile label="All workspaces" value={n(total)} note={`${n(s.newTenants30d)} new in 30 days`} />
              {(['active', 'past_due', 'grace', 'suspended'] as const).map((k) => (
                <Tile
                  key={k}
                  label={k.replace('_', ' ').replace(/^./, (c) => c.toUpperCase())}
                  value={n(Number(s.tenants[k] ?? 0))}
                />
              ))}
            </div>
          </section>
          <section aria-labelledby="use" className="space-y-3">
            <h2 id="use" className="text-lg font-semibold text-ink">
              Usage and revenue
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Tile label="AI conversations" value={n(Number(s.aiSessionsMonth))} />
              <Tile label="Leads captured" value={n(Number(s.leadsMonth))} />
              <Tile
                label="Paid invoices"
                value={inr(Number(s.paidPaiseMonth))}
                note="Gateway-confirmed payments"
              />
              <Tile
                label="AI model cost (estimate)"
                value={s.aiCostEstimateInr === null ? 'Not set' : inr(Math.round(s.aiCostEstimateInr * 100))}
                note={
                  s.aiCostEstimateInr === null
                    ? 'Set AI_COST_INR_PER_MTOK_INPUT and _OUTPUT to estimate.'
                    : `${n(s.aiTokensMonth.input)} in / ${n(s.aiTokensMonth.output)} out tokens`
                }
              />
            </div>
          </section>
          <section aria-labelledby="health" className="space-y-3">
            <h2 id="health" className="text-lg font-semibold text-ink">
              Needs attention
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Tile
                label="Failed knowledge jobs"
                value={n(Number(s.failedIngestion24h))}
                note="Last 24 hours"
              />
              <Tile
                label="Failed payment events"
                value={n(Number(s.failedPaymentEvents7d))}
                note="Last 7 days"
              />
              <Tile
                label="Chats waiting for a person"
                value={n(Number(s.waitingChats))}
                note="Across all workspaces"
              />
              <Tile label="Active support grants" value={n(Number(s.activeSupportGrants))} />
            </div>
          </section>
          <Link href="/admin/tenants" className="btn-secondary inline-flex">
            Open workspaces
          </Link>
        </>
      )}
    </div>
  );
}
