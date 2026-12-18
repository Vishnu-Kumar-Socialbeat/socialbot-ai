'use client';
import { can, type TenantRole } from '@socialbot/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { quantity } from '@/lib/format';

interface ExportJob {
  id: string;
  status: 'pending' | 'running' | 'ready' | 'failed' | 'expired';
  sizeBytes: number | null;
  error: string | null;
  expiresAt: string | null;
  createdAt: string;
}
interface Scheduled {
  id?: string;
  executeAfter?: string;
}
type Msg = { tone: 'error' | 'success'; text: string } | null;

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  });

function ExportSection() {
  const [jobs, setJobs] = useState<ExportJob[] | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setJobs(await api<ExportJob[]>('/privacy/exports'));
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not load exports.' });
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);
  const working = jobs?.some((j) => j.status === 'pending' || j.status === 'running');
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [working, load]);

  async function start() {
    setBusy(true);
    setMsg(null);
    try {
      setJobs(await api<ExportJob[]>('/privacy/exports', { method: 'POST' }));
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not start the export.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-4 p-6" aria-labelledby="export">
      <div>
        <h2 id="export" className="text-lg font-semibold text-ink">
          Export all data
        </h2>
        <p className="mt-1 text-sm text-ink-2">
          One zip file with your chats, leads (with phone numbers and emails), knowledge, uploaded files,
          settings, invoices and audit log. Links work for 7 days.
        </p>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <button type="button" className="btn-secondary" onClick={start} disabled={busy || working}>
        {working ? 'Preparing export…' : 'Prepare export'}
      </button>
      {jobs && jobs.length > 0 && (
        <ul className="divide-y divide-line text-sm" aria-live="polite">
          {jobs.slice(0, 5).map((j) => (
            <li key={j.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-ink-2">Requested {when(j.createdAt)}</span>
              {j.status === 'ready' ? (
                <a
                  className="font-medium text-blue hover:underline"
                  href={`/api/privacy/exports/${j.id}/download`}
                >
                  Download ({quantity(j.sizeBytes ?? 0, 'bytes')})
                </a>
              ) : (
                <span className="text-ink-3">
                  {j.status === 'failed'
                    ? (j.error ?? 'Failed')
                    : j.status === 'expired'
                      ? 'Expired'
                      : 'Preparing…'}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ErasureSection() {
  const [f, setF] = useState({ phone: '', email: '', reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!window.confirm('Permanently delete everything held about this person? This cannot be undone.'))
      return;
    setBusy(true);
    setMsg(null);
    setErrors({});
    try {
      const r = await api<{ leads: number; conversations: number }>('/privacy/erasures', {
        body: { phone: f.phone.trim() || undefined, email: f.email.trim() || undefined, reason: f.reason },
      });
      setF({ phone: '', email: '', reason: '' });
      setMsg({
        tone: 'success',
        text:
          r.leads === 0
            ? 'No leads matched. Nothing was deleted.'
            : `Deleted ${r.leads} lead${r.leads === 1 ? '' : 's'} and ${r.conversations} chat${r.conversations === 1 ? '' : 's'}.`,
      });
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors());
      setMsg({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Could not complete the request.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-4 p-6" aria-labelledby="erase">
      <div>
        <h2 id="erase" className="text-lg font-semibold text-ink">
          Delete a person&rsquo;s data
        </h2>
        <p className="mt-1 text-sm text-ink-2">
          When a customer asks you to delete their information, enter the phone number or email they gave.
          Their leads, chats, summaries and consent records are deleted. Only the number of records is kept,
          in your audit log.
        </p>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Phone number"
          inputMode="tel"
          value={f.phone}
          onChange={(e) => setF({ ...f, phone: e.target.value })}
          error={errors.phone}
        />
        <Field
          label="Email"
          type="email"
          value={f.email}
          onChange={(e) => setF({ ...f, email: e.target.value })}
          error={errors.email}
        />
        <div className="sm:col-span-2">
          <Field
            label="Reason"
            required
            placeholder="e.g. Customer asked by email on 12 Dec"
            hint="Kept in your audit log. Don’t include the person’s name or contact details here."
            value={f.reason}
            onChange={(e) => setF({ ...f, reason: e.target.value })}
            error={errors.reason}
            maxLength={300}
          />
        </div>
        <div>
          <button
            type="submit"
            className="btn-secondary"
            disabled={busy || (!f.phone.trim() && !f.email.trim()) || f.reason.trim().length < 5}
          >
            Delete this person&rsquo;s data
          </button>
        </div>
      </form>
    </section>
  );
}

function DeleteWorkspaceSection({ workspaceName }: { workspaceName: string }) {
  const router = useRouter();
  const [scheduled, setScheduled] = useState<Scheduled | null>(null);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setScheduled(await api<Scheduled>('/privacy/workspace-deletion'));
    } catch {
      setScheduled({});
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  async function schedule(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api('/privacy/workspace-deletion', { body: { confirmName: name } });
      setName('');
      await load();
      router.refresh();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not schedule deletion.' });
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    setBusy(true);
    setMsg(null);
    try {
      await api('/privacy/workspace-deletion', { method: 'DELETE' });
      setMsg({ tone: 'success', text: 'Deletion cancelled. Your workspace stays as it is.' });
      await load();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not cancel.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-4 border-danger/30 p-6" aria-labelledby="delete-ws">
      <div>
        <h2 id="delete-ws" className="text-lg font-semibold text-ink">
          Delete workspace
        </h2>
        <p className="mt-1 text-sm text-ink-2">
          Permanently deletes all chats, leads, knowledge, files, assistants and team access after a 7-day
          waiting period, during which you can cancel. Invoices and payment records are kept because tax law
          requires it. Cancel your subscription in Billing first.
        </p>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {scheduled?.executeAfter ? (
        <div className="space-y-3">
          <Alert>This workspace will be permanently deleted on {when(scheduled.executeAfter)} IST.</Alert>
          <button type="button" className="btn-primary" onClick={cancel} disabled={busy}>
            Cancel deletion
          </button>
        </div>
      ) : (
        <form onSubmit={schedule} noValidate className="space-y-3">
          <Field
            label={`Type “${workspaceName}” to confirm`}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
          />
          <button
            type="submit"
            className="btn-primary bg-danger hover:bg-danger/90"
            disabled={busy || name.trim() !== workspaceName.trim()}
          >
            Delete workspace in 7 days
          </button>
        </form>
      )}
    </section>
  );
}

export function PrivacySettings({ role, workspaceName }: { role: TenantRole; workspaceName: string }) {
  return (
    <div className="max-w-3xl space-y-6">
      <h2 className="text-xl font-semibold tracking-tight text-ink">Your data</h2>
      {can(role, 'data.export') && <ExportSection />}
      {can(role, 'data.erase') && <ErasureSection />}
      {can(role, 'data.delete_workspace') && <DeleteWorkspaceSection workspaceName={workspaceName} />}
    </div>
  );
}
