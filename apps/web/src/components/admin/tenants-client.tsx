'use client';
import Link from 'next/link';
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { date } from '@/lib/format';

interface Row {
  id: string;
  name: string;
  slug: string;
  status: string;
  planId: string | null;
  subscriptionStatus: string | null;
  createdAt: string;
  members: number;
  bots: number;
  leads30d: number;
  aiSessionsMonth: number;
  lastActivity: string | null;
  canOpen: boolean;
}
interface Page {
  page: number;
  pageSize: number;
  total: number;
  items: Row[];
}

const STATUSES = ['', 'pending', 'active', 'past_due', 'grace', 'suspended', 'cancelled'];
const label = (s: string) => (s ? s.replace('_', ' ').replace(/^./, (c) => c.toUpperCase()) : 'All statuses');

export function StatusBadge({ status }: { status: string }) {
  const tone =
    status === 'active'
      ? 'bg-success/10 text-success'
      : ['suspended', 'cancelled'].includes(status)
        ? 'bg-danger/10 text-danger'
        : 'bg-warn/15 text-ink';
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{label(status)}</span>;
}

export function TenantsClient() {
  const qId = useId();
  const sId = useId();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (query: string, st: string, p: number) => {
    setError(null);
    const params = new URLSearchParams({ page: String(p) });
    if (query.trim()) params.set('q', query.trim());
    if (st) params.set('status', st);
    try {
      setData(await api<Page>(`/admin/tenants?${params}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load workspaces.');
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load('', '', 1), 0);
    return () => clearTimeout(t);
  }, [load]);

  function search(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    void load(q, status, 1);
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Workspaces</h1>
        <p className="mt-1 text-ink-3">Every client workspace, newest first.</p>
      </div>
      <form onSubmit={search} className="flex flex-wrap items-end gap-3" role="search">
        <div>
          <label htmlFor={qId} className="label">
            Name or slug
          </label>
          <input
            id={qId}
            className="input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={100}
          />
        </div>
        <div>
          <label htmlFor={sId} className="label">
            Status
          </label>
          <select id={sId} className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn-primary">
          Search
        </button>
      </form>
      {error && <Alert>{error}</Alert>}
      {!data && !error && <p className="text-ink-3">Loading…</p>}
      {data && data.items.length === 0 && <p className="text-ink-2">No workspaces match.</p>}
      {data && data.items.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <caption className="sr-only">Workspaces</caption>
            <thead className="border-b border-line text-ink-3">
              <tr>
                <th scope="col" className="p-3 font-medium">
                  Workspace
                </th>
                <th scope="col" className="p-3 font-medium">
                  Status
                </th>
                <th scope="col" className="p-3 font-medium">
                  Plan
                </th>
                <th scope="col" className="p-3 text-right font-medium">
                  Members
                </th>
                <th scope="col" className="p-3 text-right font-medium">
                  AI chats (month)
                </th>
                <th scope="col" className="p-3 text-right font-medium">
                  Leads (30 days)
                </th>
                <th scope="col" className="p-3 font-medium">
                  Last chat
                </th>
                <th scope="col" className="p-3 font-medium">
                  Created
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((t) => (
                <tr key={t.id} className="border-b border-line last:border-0">
                  <td className="p-3">
                    {t.canOpen ? (
                      <Link href={`/admin/tenants/${t.id}`} className="font-medium text-blue hover:underline">
                        {t.name}
                      </Link>
                    ) : (
                      <span
                        className="font-medium text-ink"
                        title="The client has not granted support access"
                      >
                        {t.name}
                      </span>
                    )}
                    <span className="block text-xs text-ink-3">{t.slug}</span>
                  </td>
                  <td className="p-3">
                    <StatusBadge status={t.status} />
                  </td>
                  <td className="p-3 text-ink-2">{t.planId ?? '—'}</td>
                  <td className="p-3 text-right tabular-nums">{t.members}</td>
                  <td className="p-3 text-right tabular-nums">{t.aiSessionsMonth}</td>
                  <td className="p-3 text-right tabular-nums">{t.leads30d}</td>
                  <td className="p-3 text-ink-2">{date(t.lastActivity)}</td>
                  <td className="p-3 text-ink-2">{date(t.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && pages > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
          <button
            type="button"
            className="btn-secondary"
            disabled={page <= 1}
            onClick={() => {
              setPage(page - 1);
              void load(q, status, page - 1);
            }}
          >
            Previous
          </button>
          <span className="text-ink-2">
            Page {page} of {pages}
          </span>
          <button
            type="button"
            className="btn-secondary"
            disabled={page >= pages}
            onClick={() => {
              setPage(page + 1);
              void load(q, status, page + 1);
            }}
          >
            Next
          </button>
        </nav>
      )}
    </div>
  );
}
