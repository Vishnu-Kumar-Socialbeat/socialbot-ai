'use client';
import { InviteRequest, type TenantRole } from '@socialbot/contracts';
import { useState, type FormEvent } from 'react';
import { Alert, Field, SelectField } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { date } from '@/lib/format';

export interface TeamData {
  members: {
    id: string;
    userId: string;
    name: string;
    email: string;
    role: TenantRole;
    status: string;
    createdAt: string;
  }[];
  invitations: { id: string; email: string; role: TenantRole; expiresAt: string; createdAt: string }[];
}

const ROLE_OPTIONS: { value: Exclude<TenantRole, 'owner'>; label: string; help: string }[] = [
  { value: 'admin', label: 'Admin', help: 'Manages bots, knowledge, domains and the team' },
  { value: 'supervisor', label: 'Supervisor', help: 'Sees every conversation and assigns agents' },
  { value: 'agent', label: 'Agent', help: 'Answers conversations assigned to them' },
  { value: 'sales', label: 'Sales', help: 'Works and exports leads' },
  { value: 'analyst', label: 'Analyst', help: 'Read-only analytics' },
];
const label = (r: TenantRole) =>
  r === 'owner' ? 'Owner' : (ROLE_OPTIONS.find((o) => o.value === r)?.label ?? r);

export function TeamClient({
  initial,
  canManage,
  selfUserId,
}: {
  initial: TeamData;
  canManage: boolean;
  selfUserId: string;
}) {
  const [team, setTeam] = useState(initial);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Exclude<TenantRole, 'owner'>>('agent');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const reload = async () => setTeam(await api<TeamData>('/members'));
  const fail = (e: unknown) =>
    setMsg({
      tone: 'error',
      text: e instanceof ApiError ? e.message : 'Something went wrong. Please try again.',
    });

  async function invite(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    const parsed = InviteRequest.safeParse({ email, role });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    setBusy('invite');
    try {
      await api('/invitations', { body: parsed.data });
      setMsg({ tone: 'success', text: `Invitation sent to ${parsed.data.email}. It expires in 7 days.` });
      setEmail('');
      await reload();
    } catch (err) {
      if (err instanceof ApiError && err.details.length) setErrors(err.fieldErrors());
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  async function act(key: string, fn: () => Promise<unknown>, success: string) {
    setMsg(null);
    setBusy(key);
    try {
      await fn();
      await reload();
      setMsg({ tone: 'success', text: success });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Team</h1>
        <p className="mt-1 text-ink-3">Invite colleagues and give each one only the access they need.</p>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}

      {canManage && (
        <section className="card p-6" aria-labelledby="invite">
          <h2 id="invite" className="text-lg font-semibold text-ink">
            Invite a teammate
          </h2>
          <form
            onSubmit={invite}
            noValidate
            className="mt-4 grid gap-4 md:grid-cols-[1fr_220px_auto] md:items-end"
          >
            <Field
              label="Work email"
              type="email"
              autoComplete="off"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={errors.email}
            />
            <SelectField
              label="Role"
              value={role}
              onChange={(e) => setRole(e.target.value as typeof role)}
              options={ROLE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              error={errors.role}
            />
            <button type="submit" className="btn-primary" disabled={busy === 'invite'}>
              {busy === 'invite' ? 'Sending…' : 'Send invite'}
            </button>
          </form>
          <p className="mt-3 text-xs text-ink-3">
            {ROLE_OPTIONS.find((o) => o.value === role)?.help}. Seats are limited by your plan.
          </p>
        </section>
      )}

      <section className="card p-6" aria-labelledby="members">
        <h2 id="members" className="text-lg font-semibold text-ink">
          Members <span className="text-ink-3">({team.members.length})</span>
        </h2>
        <ul className="mt-4 divide-y divide-line">
          {team.members.map((m) => {
            const editable = canManage && m.role !== 'owner' && m.userId !== selfUserId;
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink">
                    {m.name}
                    {m.userId === selfUserId && <span className="text-ink-3"> (you)</span>}
                  </p>
                  <p className="truncate text-sm text-ink-3">{m.email}</p>
                </div>
                {editable ? (
                  <>
                    <label className="sr-only" htmlFor={`role-${m.id}`}>
                      Role for {m.name}
                    </label>
                    <select
                      id={`role-${m.id}`}
                      className="input min-h-9 w-40 py-1 text-sm"
                      value={m.role}
                      disabled={!!busy}
                      onChange={(e) =>
                        act(
                          `role-${m.id}`,
                          () => api(`/members/${m.id}`, { method: 'PATCH', body: { role: e.target.value } }),
                          `${m.name} is now ${label(e.target.value as TenantRole)}.`,
                        )
                      }
                    >
                      {ROLE_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn-ghost min-h-9 px-3 text-sm text-danger"
                      disabled={!!busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Remove ${m.name} from this workspace? They are signed out immediately.`,
                          )
                        )
                          void act(
                            `rm-${m.id}`,
                            () => api(`/members/${m.id}`, { method: 'DELETE' }),
                            `${m.name} was removed.`,
                          );
                      }}
                    >
                      Remove<span className="sr-only"> {m.name}</span>
                    </button>
                  </>
                ) : (
                  <span className="badge">{label(m.role)}</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {team.invitations.length > 0 && (
        <section className="card p-6" aria-labelledby="pending">
          <h2 id="pending" className="text-lg font-semibold text-ink">
            Pending invitations
          </h2>
          <ul className="mt-4 divide-y divide-line">
            {team.invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink">{i.email}</p>
                  <p className="text-sm text-ink-3">
                    {label(i.role)} · expires {date(i.expiresAt)}
                  </p>
                </div>
                {canManage && (
                  <button
                    type="button"
                    className="btn-ghost min-h-9 px-3 text-sm"
                    disabled={!!busy}
                    onClick={() =>
                      act(
                        `inv-${i.id}`,
                        () => api(`/invitations/${i.id}`, { method: 'DELETE' }),
                        `Invitation to ${i.email} revoked.`,
                      )
                    }
                  >
                    Revoke<span className="sr-only"> invitation for {i.email}</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
