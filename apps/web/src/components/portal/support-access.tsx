'use client';
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';

interface Grant {
  id: string;
  reason: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  approvedBy: string | null;
  active: boolean;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  });

/** Owners and admins let SocialBot support see this workspace's setup and usage for a limited time. */
export function SupportAccess() {
  const hoursId = useId();
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [hours, setHours] = useState('24');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setGrants(await api<Grant[]>('/support-access'));
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not load support access.' });
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  async function grant(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setErrors({});
    try {
      setGrants(await api<Grant[]>('/support-access', { body: { hours: Number(hours), reason } }));
      setReason('');
      setMsg({ tone: 'success', text: `Support can view this workspace for ${hours} hours.` });
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors());
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not grant access.' });
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    setMsg(null);
    try {
      setGrants(await api<Grant[]>(`/support-access/${id}`, { method: 'DELETE' }));
      setMsg({ tone: 'success', text: 'Support access withdrawn.' });
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not withdraw access.' });
    } finally {
      setBusy(false);
    }
  }

  const active = grants?.filter((g) => g.active) ?? [];
  return (
    <section className="card max-w-3xl space-y-4 p-6" aria-labelledby="support-access">
      <div>
        <h2 id="support-access" className="text-lg font-semibold text-ink">
          Support access
        </h2>
        <p className="mt-1 text-sm text-ink-2">
          If you contact SocialBot support, you can let them see this workspace&rsquo;s setup, plan and usage
          counts for a limited time. They never see chat messages, lead contact details or your knowledge
          content. Each time they open your workspace it appears in your audit log.
        </p>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {active.length > 0 && (
        <ul className="space-y-2">
          {active.map((g) => (
            <li
              key={g.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3 text-sm"
            >
              <span>
                <span className="text-ink">{g.reason}</span>
                <span className="block text-xs text-ink-3">
                  Until {when(g.expiresAt)}
                  {g.approvedBy && <> · granted by {g.approvedBy}</>}
                </span>
              </span>
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => void revoke(g.id)}
              >
                Withdraw
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={grant} noValidate className="grid gap-4 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
        <Field
          label="What should support look at?"
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={300}
          error={errors.reason}
        />
        <div>
          <label htmlFor={hoursId} className="label">
            For
          </label>
          <select id={hoursId} className="input" value={hours} onChange={(e) => setHours(e.target.value)}>
            {[2, 24, 72].map((h) => (
              <option key={h} value={h}>
                {h} hours
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn-primary" disabled={busy || reason.trim().length < 5}>
          Grant access
        </button>
      </form>
    </section>
  );
}
