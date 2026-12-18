'use client';
import Link from 'next/link';
import { SALES_EMAIL } from '@/lib/site';
import { useState } from 'react';
import type { PlanWithTax } from '@/lib/api-server';

const inr = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
const LIMIT_LABEL: Record<string, (v: number | null) => string> = {
  websites: (v) => `${v} website${v === 1 ? '' : 's'}`,
  ai_sessions: (v) => `${v?.toLocaleString('en-IN')} AI sessions / month`,
  seats: (v) => `${v} agent seats`,
  leads: (v) => (v === null ? 'Leads: fair use (contract)' : `${v.toLocaleString('en-IN')} leads / month`),
  storage_bytes: (v) =>
    v === null
      ? 'Custom storage'
      : v >= 1024 ** 3
        ? `${v / 1024 ** 3} GB knowledge storage`
        : `${v / 1024 ** 2} MB knowledge storage`,
  retention_days: (v) => `${v}-day transcript retention`,
};
const ORDER = ['websites', 'ai_sessions', 'seats', 'leads', 'storage_bytes', 'retention_days'];

export function PricingTable({ plans }: { plans: PlanWithTax[] | null }) {
  const [annual, setAnnual] = useState(false);
  if (!plans || plans.length === 0) {
    return (
      <div className="card mx-auto max-w-xl p-8 text-center">
        <p className="font-semibold text-ink">Pricing is loading slowly right now.</p>
        <p className="mt-2 text-ink-2">Please refresh, or contact us and we’ll share current plans.</p>
      </div>
    );
  }
  const proposed = plans.some((p) => p.isProposed);
  return (
    <div>
      <div className="flex flex-col items-center gap-3">
        <div
          role="radiogroup"
          aria-label="Billing period"
          className="inline-flex rounded-full border border-line bg-bg-soft p-1"
        >
          {[
            ['Monthly', false],
            ['Annual · save 15%', true],
          ].map(([label, val]) => (
            <button
              key={String(val)}
              type="button"
              role="radio"
              aria-checked={annual === val}
              onClick={() => setAnnual(val as boolean)}
              className={`rounded-full px-4 py-2 text-sm font-semibold ${annual === val ? 'bg-bg text-ink shadow-sm' : 'text-ink-3'}`}
            >
              {label as string}
            </button>
          ))}
        </div>
        {proposed && (
          <p className="text-xs text-ink-3">
            Launch pricing is proposed and may change before general availability.
          </p>
        )}
      </div>
      <div className="mt-10 grid gap-5 lg:grid-cols-3">
        {plans.map((p) => {
          const featured = p.id === 'growth';
          const monthlyEquivalent = annual ? Math.round(p.priceAnnualPaise / 12) : p.priceMonthlyPaise;
          return (
            <article
              key={p.id}
              className={`card relative flex flex-col p-7 ${featured ? 'border-blue shadow-panel ring-1 ring-blue' : ''}`}
              aria-labelledby={`plan-${p.id}`}
            >
              {featured && (
                <span className="badge absolute -top-3 left-7 bg-blue text-white">Recommended</span>
              )}
              <h3 id={`plan-${p.id}`} className="text-lg font-semibold text-ink">
                {p.name}
              </h3>
              <p className="mt-1 min-h-[3rem] text-sm text-ink-3">{p.description}</p>
              <p className="mt-5 flex items-baseline gap-1">
                {p.isContactSales && <span className="text-sm text-ink-3">from</span>}
                <span className="text-4xl font-semibold tracking-tight text-ink">
                  {inr(monthlyEquivalent)}
                </span>
                <span className="text-sm text-ink-3">/ month</span>
              </p>
              <p className="mt-1 text-xs text-ink-3">
                {annual ? `Billed ${inr(p.priceAnnualPaise)} per year` : 'Billed monthly'} · +{' '}
                {p.gstRateBps / 100}% GST
              </p>
              {p.isContactSales ? (
                SALES_EMAIL ? (
                  <a
                    href={`mailto:${SALES_EMAIL}?subject=${encodeURIComponent('SocialBot AI Enterprise')}`}
                    className={`mt-6 ${featured ? 'btn-primary' : 'btn-secondary'}`}
                  >
                    Talk to sales
                  </a>
                ) : (
                  <Link href="/signup" className="mt-6 btn-secondary">
                    Start a workspace, then ask about Enterprise
                  </Link>
                )
              ) : (
                <Link
                  href={`/signup?plan=${p.id}&interval=${annual ? 'annual' : 'monthly'}`}
                  className={`mt-6 ${featured ? 'btn-primary' : 'btn-secondary'}`}
                >
                  Start with {p.name}
                </Link>
              )}
              <ul className="mt-6 space-y-2.5 text-sm text-ink-2">
                {ORDER.filter((k) => k in p.limits).map((k) => (
                  <li key={k} className="flex gap-2">
                    <Check />
                    {LIMIT_LABEL[k]!(p.limits[k] ?? null)}
                  </li>
                ))}
                {p.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <Check />
                    {f}
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>
      <p className="mt-6 text-center text-sm text-ink-3">
        An AI session is a visitor conversation with at least one AI answer, ending after 30 minutes of
        inactivity. Human-only chats don’t count.
      </p>
    </div>
  );
}

function Check() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" className="mt-0.5 shrink-0 text-blue">
      <path
        d="M3.5 8.5l3 3 6-7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
