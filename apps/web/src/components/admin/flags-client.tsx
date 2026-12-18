'use client';
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { date } from '@/lib/format';

interface Flag {
  id: string;
  key: string;
  tenantId: string | null;
  tenantName: string | null;
  enabled: boolean;
  note: string | null;
  updatedAt: string;
}

export function FlagsClient() {
  const enabledId = useId();
  const [flags, setFlags] = useState<Flag[] | null>(null);
  const [f, setF] = useState({ key: '', tenantId: '', note: '', enabled: true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setFlags(await api<Flag[]>('/admin/flags'));
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not load flags.' });
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  async function save(body: { key: string; tenantId: string | null; enabled: boolean; note: string | null }) {
    setBusy(true);
    setMsg(null);
    setErrors({});
    try {
      setFlags(await api<Flag[]>('/admin/flags', { method: 'PUT', body }));
      setMsg({
        tone: 'success',
        text: `${body.key} is ${body.enabled ? 'on' : 'off'}${body.tenantId ? ' for that workspace' : ' for everyone'}.`,
      });
      return true;
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fieldErrors());
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not save.' });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await save({
      key: f.key.trim(),
      tenantId: f.tenantId.trim() || null,
      enabled: f.enabled,
      note: f.note.trim() || null,
    });
    if (ok) setF({ key: '', tenantId: '', note: '', enabled: true });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Feature flags</h1>
        <p className="mt-1 text-ink-3">
          Turn a feature on for everyone, or for one workspace (a workspace setting overrides the global one).
          Every change is audited.
        </p>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <form onSubmit={submit} noValidate className="card grid gap-4 p-5 md:grid-cols-2">
        <Field
          label="Flag key"
          required
          placeholder="e.g. widget.voice_input"
          value={f.key}
          onChange={(e) => setF({ ...f, key: e.target.value })}
          error={errors.key}
        />
        <Field
          label="Workspace ID"
          hint="Leave empty to apply to every workspace."
          value={f.tenantId}
          onChange={(e) => setF({ ...f, tenantId: e.target.value })}
          error={errors.tenantId}
        />
        <Field
          label="Note"
          value={f.note}
          onChange={(e) => setF({ ...f, note: e.target.value })}
          maxLength={200}
          error={errors.note}
        />
        <div className="flex items-end gap-3">
          <label htmlFor={enabledId} className="flex items-center gap-2 text-sm text-ink">
            <input
              id={enabledId}
              type="checkbox"
              className="size-4"
              checked={f.enabled}
              onChange={(e) => setF({ ...f, enabled: e.target.checked })}
            />
            On
          </label>
          <button type="submit" className="btn-primary" disabled={busy}>
            Save flag
          </button>
        </div>
      </form>
      {flags && flags.length === 0 && <p className="text-ink-2">No flags yet.</p>}
      {flags && flags.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <caption className="sr-only">Feature flags</caption>
            <thead className="border-b border-line text-ink-3">
              <tr>
                <th scope="col" className="p-3 font-medium">
                  Flag
                </th>
                <th scope="col" className="p-3 font-medium">
                  Applies to
                </th>
                <th scope="col" className="p-3 font-medium">
                  State
                </th>
                <th scope="col" className="p-3 font-medium">
                  Note
                </th>
                <th scope="col" className="p-3 font-medium">
                  Updated
                </th>
                <th scope="col" className="p-3 font-medium">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {flags.map((fl) => (
                <tr key={fl.id} className="border-b border-line last:border-0">
                  <td className="p-3 font-mono text-xs">{fl.key}</td>
                  <td className="p-3">{fl.tenantName ?? 'Everyone'}</td>
                  <td className="p-3">{fl.enabled ? 'On' : 'Off'}</td>
                  <td className="p-3 text-ink-2">{fl.note ?? '—'}</td>
                  <td className="p-3 text-ink-2">{date(fl.updatedAt)}</td>
                  <td className="p-3">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={busy}
                      onClick={() =>
                        void save({ key: fl.key, tenantId: fl.tenantId, enabled: !fl.enabled, note: fl.note })
                      }
                    >
                      Turn {fl.enabled ? 'off' : 'on'}
                      <span className="sr-only"> {fl.key}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
