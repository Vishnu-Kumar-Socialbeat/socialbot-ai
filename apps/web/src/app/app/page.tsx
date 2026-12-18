import Link from 'next/link';
import { can } from '@socialbot/contracts';
import { getMe, serverApi } from '@/lib/server-api';

interface BillingStatus {
  paymentsEnabled: boolean;
  tenantStatus: string;
  subscription: { planId: string; status: string; currentPeriodEnd: string | null } | null;
}

export default async function Overview() {
  const me = await getMe();
  if (!me.ok) return null;
  const { user, activeTenant } = me.data;
  if (!activeTenant) return <p className="text-ink-2">You are not a member of any workspace yet.</p>;
  const billing = can(activeTenant.role, 'billing.read')
    ? await serverApi<BillingStatus>('/billing/status')
    : null;
  const members = can(activeTenant.role, 'members.read')
    ? await serverApi<{ members: unknown[]; invitations: unknown[] }>('/members')
    : null;
  const active = ['active', 'past_due', 'grace'].includes(activeTenant.status);

  const steps = [
    {
      done: user.emailVerified,
      title: 'Confirm your email',
      body: 'Secures your account and unlocks the workspace.',
      href: null,
    },
    {
      done: active,
      title: 'Choose a plan',
      body: 'Activate your workspace with a subscription.',
      href: can(activeTenant.role, 'billing.manage') ? '/app/billing' : null,
    },
    {
      done: !!members?.ok && members.data.members.length + members.data.invitations.length > 1,
      title: 'Invite your team',
      body: 'Add agents, supervisors and sales users with the right roles.',
      href: can(activeTenant.role, 'members.manage') ? '/app/team' : null,
    },
  ];
  const completed = steps.filter((s) => s.done).length;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Welcome, {user.name.split(' ')[0]}</h1>
        <p className="mt-1 text-ink-3">
          {activeTenant.name} · your role: {activeTenant.role}
        </p>
      </div>
      <section className="card p-6" aria-labelledby="setup">
        <div className="flex items-center justify-between gap-4">
          <h2 id="setup" className="text-lg font-semibold text-ink">
            Set up your workspace
          </h2>
          <span className="text-sm text-ink-3">
            {completed} of {steps.length} done
          </span>
        </div>
        <div
          className="mt-3 h-2 overflow-hidden rounded-full bg-bg-soft"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={completed}
          aria-label="Setup progress"
        >
          <div
            className="h-full rounded-full bg-blue transition-all"
            style={{ width: `${(completed / steps.length) * 100}%` }}
          />
        </div>
        <ol className="mt-6 divide-y divide-line">
          {steps.map((s) => (
            <li key={s.title} className="flex items-start gap-4 py-4">
              <span
                className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${s.done ? 'bg-success text-white' : 'border border-line text-ink-3'}`}
                aria-hidden="true"
              >
                {s.done ? '✓' : ''}
              </span>
              <div className="flex-1">
                <p className="font-medium text-ink">
                  {s.title}
                  <span className="sr-only">{s.done ? ' (done)' : ' (to do)'}</span>
                </p>
                <p className="text-sm text-ink-3">{s.body}</p>
              </div>
              {!s.done && s.href && (
                <Link href={s.href} className="btn-secondary min-h-9 px-3 text-sm">
                  Start
                </Link>
              )}
            </li>
          ))}
        </ol>
      </section>
      {billing?.ok && (
        <section className="grid gap-4 sm:grid-cols-3" aria-label="Workspace status">
          <div className="card p-5">
            <p className="text-sm text-ink-3">Workspace status</p>
            <p className="mt-1 text-lg font-semibold text-ink capitalize">
              {billing.data.tenantStatus.replace('_', ' ')}
            </p>
          </div>
          <div className="card p-5">
            <p className="text-sm text-ink-3">Plan</p>
            <p className="mt-1 text-lg font-semibold text-ink capitalize">
              {billing.data.subscription?.planId ?? 'None yet'}
            </p>
          </div>
          <div className="card p-5">
            <p className="text-sm text-ink-3">Renews</p>
            <p className="mt-1 text-lg font-semibold text-ink">
              {billing.data.subscription?.currentPeriodEnd
                ? new Date(billing.data.subscription.currentPeriodEnd).toLocaleDateString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })
                : '—'}
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
