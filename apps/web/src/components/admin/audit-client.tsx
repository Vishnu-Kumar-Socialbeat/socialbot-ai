'use client';
import { useCallback, useEffect, useState } from 'react';
import { Alert } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';

interface Event {
  id: string;
  tenantId: string | null;
  tenantName: string | null;
  actorEmail: string | null;
  actorType: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  });

/** Staff actions (platform and support) and account-level events. Client workspace events stay in their own log. */
export function AuditClient() {
  const [rows, setRows] = useState<Event[]>([]);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (before?: string) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ limit: '100' });
      if (before) qs.set('before', before);
      const page = await api<Event[]>(`/admin/audit?${qs}`);
      setRows((r) => (before ? [...r, ...page] : page));
      setDone(page.length < 100);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load the audit log.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Platform audit</h1>
        <p className="mt-1 text-ink-3">What SocialBot staff did, newest first. Times in IST.</p>
      </div>
      {error && <Alert>{error}</Alert>}
      {rows.length === 0 && !loading && !error && <p className="text-ink-2">Nothing recorded yet.</p>}
      {rows.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <caption className="sr-only">Platform audit log</caption>
            <thead className="border-b border-line text-ink-3">
              <tr>
                <th scope="col" className="p-3 font-medium">
                  When
                </th>
                <th scope="col" className="p-3 font-medium">
                  Who
                </th>
                <th scope="col" className="p-3 font-medium">
                  Action
                </th>
                <th scope="col" className="p-3 font-medium">
                  Workspace
                </th>
                <th scope="col" className="p-3 font-medium">
                  Details
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line align-top last:border-0">
                  <td className="p-3 whitespace-nowrap text-ink-2">{when(r.createdAt)}</td>
                  <td className="p-3">
                    {r.actorEmail ?? 'System'}
                    <span className="block text-xs text-ink-3">{r.actorType}</span>
                  </td>
                  <td className="p-3 font-mono text-xs">{r.action}</td>
                  <td className="p-3">{r.tenantName ?? '—'}</td>
                  <td className="p-3 text-xs text-ink-2">
                    {Object.entries(r.metadata)
                      .map(([k, v]) => `${k}: ${String(v)}`)
                      .join(' · ') || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!done && rows.length > 0 && (
        <button
          type="button"
          className="btn-secondary"
          disabled={loading}
          onClick={() => void load(rows[rows.length - 1]!.createdAt)}
        >
          {loading ? 'Loading…' : 'Load older'}
        </button>
      )}
    </div>
  );
}
