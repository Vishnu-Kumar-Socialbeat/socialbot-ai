'use client';
import type { MeResponse } from '@socialbot/contracts';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { api, setCsrf } from '@/lib/api-client';

export function UserMenu({
  user,
  activeTenant,
  tenants,
}: Pick<MeResponse, 'user' | 'activeTenant' | 'tenants'>) {
  const router = useRouter();
  const id = useId();
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex items-center gap-2">
      {tenants.length > 1 ? (
        <>
          <label htmlFor={id} className="sr-only">
            Workspace
          </label>
          <select
            id={id}
            className="input min-h-9 max-w-[200px] py-1 text-sm"
            value={activeTenant?.id ?? ''}
            disabled={busy}
            onChange={async (e) => {
              setBusy(true);
              await api('/me/switch-tenant', { body: { tenantId: e.target.value } });
              router.refresh();
              setBusy(false);
            }}
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </>
      ) : (
        activeTenant && (
          <span className="hidden max-w-[200px] truncate text-sm font-medium text-ink sm:inline">
            {activeTenant.name}
          </span>
        )
      )}
      <span className="hidden text-sm text-ink-3 md:inline">{user.email}</span>
      <button
        type="button"
        className="btn-ghost min-h-9 px-3 text-sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
          setCsrf(null);
          router.replace('/login');
          router.refresh();
        }}
      >
        Sign out
      </button>
    </div>
  );
}
