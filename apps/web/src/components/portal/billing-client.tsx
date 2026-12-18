'use client';
import type { PublicPlan } from '@socialbot/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { date, inr, METRIC_LABELS, quantity } from '@/lib/format';
import { SALES_EMAIL } from '@/lib/site';

export interface BillingStatusData {
  paymentsEnabled: boolean;
  mode: 'test' | 'live' | null;
  tenantStatus: string;
  graceUntil: string | null;
  subscription: {
    planId: string;
    interval: 'monthly' | 'annual';
    status: string;
    amountPaise: number;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  } | null;
}
export interface Usage {
  metric: string;
  used: number;
  limit: number | null;
  percent: number | null;
  periodStart: string;
  periodEnd: string;
}
export interface Invoice {
  id: string;
  amountPaise: number;
  taxPaise: number;
  status: string;
  issuedAt: string | null;
  paidAt: string | null;
  url: string | null;
}
interface Checkout {
  keyId: string;
  subscriptionId: string;
  amountPaise: number;
  planName: string;
  mode: 'test' | 'live';
  prefill: { name: string; email: string };
}
interface RazorpayCtor {
  new (opts: Record<string, unknown>): { open(): void; on(ev: string, cb: (r: unknown) => void): void };
}

const CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';
function loadRazorpay(): Promise<RazorpayCtor> {
  const w = window as unknown as { Razorpay?: RazorpayCtor };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = CHECKOUT_SRC;
    s.async = true;
    s.onload = () => (w.Razorpay ? resolve(w.Razorpay) : reject(new Error('Checkout failed to load')));
    s.onerror = () => reject(new Error('Checkout failed to load'));
    document.head.appendChild(s);
  });
}

const STATUS_COPY: Record<string, string> = {
  pending: 'Not yet active',
  active: 'Active',
  past_due: 'Payment pending',
  grace: 'In grace period',
  suspended: 'Suspended',
  cancelled: 'Cancelled',
};

export function BillingClient({
  initialStatus,
  usage,
  invoices,
  plans,
  canManage,
}: {
  initialStatus: BillingStatusData;
  usage: Usage[];
  invoices: Invoice[];
  plans: PublicPlan[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState(initialStatus);
  const [interval, setInterval] = useState<'monthly' | 'annual'>(
    initialStatus.subscription?.interval ?? 'monthly',
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success' | 'info'; text: string } | null>(null);
  const sub = status.subscription;
  const hasLiveSub =
    !!sub && ['active', 'past_due', 'grace'].includes(status.tenantStatus) && !sub.cancelAtPeriodEnd;

  async function sync(note?: string) {
    try {
      const s = await api<BillingStatusData>('/billing/sync', { method: 'POST' });
      setStatus(s);
      if (s.tenantStatus === 'active')
        setMsg({ tone: 'success', text: 'Payment confirmed. Your workspace is active.' });
      else if (note) setMsg({ tone: 'info', text: note });
      router.refresh();
    } catch (e) {
      setMsg({
        tone: 'error',
        text: e instanceof ApiError ? e.message : 'Could not refresh billing status.',
      });
    }
  }

  async function checkout(planId: string) {
    setMsg(null);
    setBusy(planId);
    try {
      const c = await api<Checkout>('/billing/checkout', { body: { planId, interval } });
      const Razorpay = await loadRazorpay();
      const rzp = new Razorpay({
        key: c.keyId,
        subscription_id: c.subscriptionId,
        name: 'SocialBot AI',
        description: `${c.planName} · ${interval === 'annual' ? 'annual' : 'monthly'} (incl. GST)`,
        prefill: c.prefill,
        theme: { color: '#2563EB' },
        // The browser result is never trusted: we ask the server, which asks Razorpay.
        handler: () =>
          void sync(
            'Payment received. Activation can take a minute while we confirm with the gateway.',
          ).finally(() => setBusy(null)),
        modal: { ondismiss: () => void sync().finally(() => setBusy(null)) },
      });
      rzp.on('payment.failed', () =>
        setMsg({
          tone: 'error',
          text: 'The payment did not go through. No money was taken for a failed attempt. Please try again or use another method.',
        }),
      );
      rzp.open();
    } catch (e) {
      setBusy(null);
      setMsg({
        tone: 'error',
        text: e instanceof ApiError ? e.message : 'Could not open checkout. Please try again.',
      });
    }
  }

  async function cancel() {
    if (
      !window.confirm(
        'Cancel your plan? It stays active until the end of the current billing period and will not renew.',
      )
    )
      return;
    setBusy('cancel');
    try {
      const r = await api<{ message: string }>('/billing/cancel', { method: 'POST' });
      setMsg({ tone: 'success', text: r.message });
      await sync();
    } catch (e) {
      setMsg({
        tone: 'error',
        text: e instanceof ApiError ? e.message : 'Could not cancel. Please try again.',
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Billing & usage</h1>
          <p className="mt-1 text-ink-3">Prices are in INR. GST is added at checkout.</p>
        </div>
        {status.mode === 'test' && (
          <span className="badge border-warn/40 bg-warn/10 text-ink">Test mode: no real money moves</span>
        )}
      </div>

      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {!status.paymentsEnabled && (
        <Alert tone="info">
          Online payments are not configured on this environment yet, so plans can be viewed but not
          purchased. Contact your account manager to activate a plan.
        </Alert>
      )}
      {status.tenantStatus === 'grace' && status.graceUntil && (
        <Alert tone="error">
          Your last renewal failed. Update your payment method before {date(status.graceUntil)} to avoid
          suspension.
        </Alert>
      )}

      <section className="card p-6" aria-labelledby="current-plan">
        <h2 id="current-plan" className="text-lg font-semibold text-ink">
          Current plan
        </h2>
        {sub ? (
          <dl className="mt-4 grid gap-4 sm:grid-cols-4">
            <div>
              <dt className="text-sm text-ink-3">Plan</dt>
              <dd className="font-medium text-ink capitalize">{sub.planId}</dd>
            </div>
            <div>
              <dt className="text-sm text-ink-3">Status</dt>
              <dd className="font-medium text-ink">
                {STATUS_COPY[status.tenantStatus] ?? status.tenantStatus}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-ink-3">Amount</dt>
              <dd className="font-medium text-ink">
                {inr(sub.amountPaise)} / {sub.interval === 'annual' ? 'year' : 'month'}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-ink-3">{sub.cancelAtPeriodEnd ? 'Ends on' : 'Renews on'}</dt>
              <dd className="font-medium text-ink">{date(sub.currentPeriodEnd)}</dd>
            </div>
          </dl>
        ) : (
          <p className="mt-2 text-ink-2">No plan yet. Choose one below to activate your workspace.</p>
        )}
        {sub && (
          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              className="btn-secondary min-h-9 px-3 text-sm"
              disabled={!!busy || !status.paymentsEnabled}
              onClick={() => void sync('Billing status is up to date.')}
            >
              Refresh status
            </button>
            {canManage && hasLiveSub && status.paymentsEnabled && (
              <button
                type="button"
                className="btn-ghost min-h-9 px-3 text-sm text-danger"
                disabled={!!busy}
                onClick={cancel}
              >
                {busy === 'cancel' ? 'Cancelling…' : 'Cancel plan'}
              </button>
            )}
          </div>
        )}
      </section>

      {usage.length > 0 && (
        <section className="card p-6" aria-labelledby="usage">
          <h2 id="usage" className="text-lg font-semibold text-ink">
            Usage this month
          </h2>
          <p className="text-sm text-ink-3">
            {date(usage[0]!.periodStart)} to{' '}
            {date(new Date(new Date(usage[0]!.periodEnd).getTime() - 1).toISOString())}
          </p>
          <ul className="mt-5 grid gap-5 sm:grid-cols-2">
            {usage.map((u) => {
              const meta = METRIC_LABELS[u.metric] ?? { label: u.metric };
              const pct = u.percent ?? 0;
              return (
                <li key={u.metric}>
                  <div className="flex justify-between text-sm">
                    <span className="font-medium text-ink">{meta.label}</span>
                    <span className="text-ink-3">
                      {quantity(u.used, meta.unit)} /{' '}
                      {u.limit === null ? (sub ? 'Unlimited' : 'No plan') : quantity(u.limit, meta.unit)}
                    </span>
                  </div>
                  <div
                    className="mt-2 h-2 overflow-hidden rounded-full bg-bg-soft"
                    role="progressbar"
                    aria-label={meta.label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                  >
                    <div
                      className={`h-full rounded-full ${pct >= 100 ? 'bg-danger' : pct >= 80 ? 'bg-warn' : 'bg-blue'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {canManage && !hasLiveSub && plans.length > 0 && (
        <section aria-labelledby="plans">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 id="plans" className="text-lg font-semibold text-ink">
              Choose a plan
            </h2>
            <div
              role="radiogroup"
              aria-label="Billing interval"
              className="inline-flex rounded-full border border-line bg-bg p-1"
            >
              {(['monthly', 'annual'] as const).map((i) => (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={interval === i}
                  onClick={() => setInterval(i)}
                  className={`rounded-full px-4 py-1.5 text-sm font-medium ${interval === i ? 'bg-ink text-bg' : 'text-ink-2'}`}
                >
                  {i === 'monthly' ? 'Monthly' : 'Annual (save 15%)'}
                </button>
              ))}
            </div>
          </div>
          <ul className="mt-5 grid gap-4 md:grid-cols-3">
            {plans.map((p) => {
              const price = interval === 'annual' ? p.priceAnnualPaise : p.priceMonthlyPaise;
              return (
                <li key={p.id} className="card flex flex-col p-6">
                  <h3 className="font-semibold text-ink">{p.name}</h3>
                  <p className="mt-1 text-sm text-ink-3">{p.description}</p>
                  <p className="mt-4 text-2xl font-semibold text-ink">
                    {p.isContactSales ? 'Custom' : inr(price)}
                    {!p.isContactSales && (
                      <span className="text-sm font-normal text-ink-3">
                        {' '}
                        / {interval === 'annual' ? 'year' : 'month'} + GST
                      </span>
                    )}
                  </p>
                  <ul className="mt-4 flex-1 space-y-1.5 text-sm text-ink-2">
                    {p.features.slice(0, 6).map((f) => (
                      <li key={f}>✓ {f}</li>
                    ))}
                  </ul>
                  {p.isContactSales ? (
                    SALES_EMAIL ? (
                      <a
                        href={`mailto:${SALES_EMAIL}?subject=${encodeURIComponent('SocialBot AI Enterprise')}`}
                        className="btn-secondary mt-6 justify-center"
                      >
                        Talk to sales
                      </a>
                    ) : (
                      <p className="mt-6 text-sm text-ink-3">
                        Enterprise is arranged with your account manager.
                      </p>
                    )
                  ) : (
                    <button
                      type="button"
                      className="btn-primary mt-6 justify-center"
                      disabled={!status.paymentsEnabled || !!busy}
                      onClick={() => checkout(p.id)}
                    >
                      {busy === p.id ? 'Opening checkout…' : `Choose ${p.name}`}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {plans.some((p) => p.isProposed) && (
            <p className="mt-3 text-xs text-ink-3">
              Prices shown are proposed and may change before general availability.
            </p>
          )}
        </section>
      )}

      <section className="card p-6" aria-labelledby="invoices">
        <h2 id="invoices" className="text-lg font-semibold text-ink">
          Invoices
        </h2>
        {invoices.length === 0 ? (
          <p className="mt-2 text-sm text-ink-3">
            No invoices yet. They appear here after your first payment.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="text-ink-3">
                <tr>
                  <th className="py-2 font-medium">Issued</th>
                  <th className="py-2 font-medium">Amount</th>
                  <th className="py-2 font-medium">GST</th>
                  <th className="py-2 font-medium">Status</th>
                  <th className="py-2 font-medium">
                    <span className="sr-only">Link</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="py-2.5 text-ink">{date(i.issuedAt)}</td>
                    <td className="py-2.5 text-ink">{inr(i.amountPaise)}</td>
                    <td className="py-2.5 text-ink-2">{inr(i.taxPaise)}</td>
                    <td className="py-2.5 text-ink-2 capitalize">{i.status}</td>
                    <td className="py-2.5 text-right">
                      {i.url && (
                        <a
                          href={i.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue underline-offset-2 hover:underline"
                        >
                          View invoice<span className="sr-only"> issued {date(i.issuedAt)}</span>
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
