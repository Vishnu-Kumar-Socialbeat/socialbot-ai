'use client';
import { useEffect, useRef, useState } from 'react';
import { DEMO_LEADS, type DemoLead } from '@/content/demo';

const statusTone: Record<DemoLead['status'], string> = {
  new: 'bg-blue-soft text-blue',
  contacted: 'bg-warn/10 text-warn',
  qualified: 'bg-success/10 text-success',
};

export function LeadsDemo() {
  const [open, setOpen] = useState<DemoLead | null>(null);
  const [filter, setFilter] = useState<'all' | DemoLead['status']>('all');
  const closeRef = useRef<HTMLButtonElement>(null);
  const rows = DEMO_LEADS.filter((l) => filter === 'all' || l.status === filter);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="relative">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(['all', 'new', 'contacted', 'qualified'] as const).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`rounded-full border px-3 py-1 text-sm ${filter === f ? 'border-blue bg-blue-soft text-blue' : 'border-line text-ink-2'}`}
          >
            {f === 'all' ? 'All' : f[0]!.toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[560px] text-left text-sm">
          <caption className="sr-only">Demo lead bank with fictional leads</caption>
          <thead className="bg-bg-soft text-xs text-ink-3">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Lead
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Interest
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Summary
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Intent
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Status
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((l) => (
              <tr key={l.id} className="hover:bg-bg-soft">
                <td className="px-4 py-3">
                  <button
                    type="button"
                    className="text-left font-semibold text-ink underline-offset-2 hover:underline"
                    onClick={() => setOpen(l)}
                  >
                    {l.name}
                  </button>
                  <p className="text-xs text-ink-3">
                    {l.city} · {l.when}
                  </p>
                </td>
                <td className="px-4 py-3 text-ink-2">{l.product}</td>
                <td className="max-w-[240px] px-4 py-3 text-ink-2">{l.short}</td>
                <td className="px-4 py-3">
                  <span className="font-semibold text-ink">{l.score}</span>
                  <span className="text-ink-3">/100</span>
                </td>
                <td className="px-4 py-3">
                  <span className={`badge ${statusTone[l.status]}`}>{l.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-ink/30" onClick={() => setOpen(null)}>
          <aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="lead-title"
            className="anim-rise h-full w-full max-w-md overflow-y-auto bg-bg p-6 shadow-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs text-ink-3">{open.id} · demo data</p>
                <h3 id="lead-title" className="text-lg font-semibold text-ink">
                  {open.name}
                </h3>
                <p className="text-sm text-ink-3">
                  {open.city} · source {open.source}
                </p>
              </div>
              <button
                ref={closeRef}
                type="button"
                className="btn-ghost px-3"
                onClick={() => setOpen(null)}
                aria-label="Close lead details"
              >
                ✕
              </button>
            </div>
            <section className="mt-6">
              <h4 className="text-sm font-semibold text-ink">Short summary</h4>
              <p className="mt-1 text-sm text-ink-2">{open.short}</p>
            </section>
            <section className="mt-5">
              <h4 className="text-sm font-semibold text-ink">Detailed summary</h4>
              <dl className="mt-2 space-y-2 text-sm">
                {(
                  [
                    ['Needs', open.detailed.needs],
                    ['Questions', open.detailed.questions],
                    ['Next step', open.detailed.next],
                    ['Unresolved', open.detailed.open],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-ink-3">{k}</dt>
                    <dd className="text-ink-2">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
            <section className="mt-5">
              <h4 className="text-sm font-semibold text-ink">Intent score {open.score}/100</h4>
              <ul className="mt-2 space-y-1 text-sm text-ink-2">
                {open.signals.map((s) => (
                  <li key={s.signal} className="flex justify-between">
                    <span>{s.signal}</span>
                    <span className="font-mono">+{s.points}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-ink-3">
                Scores follow published rules and never use sensitive traits.
              </p>
            </section>
            <section className="mt-5">
              <h4 className="text-sm font-semibold text-ink">Consent</h4>
              <ul className="mt-2 space-y-1 text-sm text-ink-2">
                <li>Follow-up on this enquiry: {open.consent.followup ? 'Yes' : 'No'}</li>
                <li>Marketing messages: {open.consent.marketing ? 'Opted in' : 'Not opted in'}</li>
              </ul>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
