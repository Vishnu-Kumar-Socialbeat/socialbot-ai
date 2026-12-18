import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PortalNav } from '@/components/portal/portal-nav';
import { UserMenu } from '@/components/portal/user-menu';
import { Logo } from '@/components/ui/logo';
import { getMe } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Dashboard', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me.ok) redirect('/login?next=/app');
  const { user, activeTenant, tenants } = me.data;
  return (
    <div className="min-h-dvh bg-bg-soft">
      <header className="sticky top-0 z-30 border-b border-line bg-bg">
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <a href="/app" aria-label="Dashboard home">
            <Logo />
          </a>
          <UserMenu user={user} activeTenant={activeTenant} tenants={tenants} />
        </div>
      </header>
      <div className="flex flex-col lg:flex-row">
        <PortalNav role={activeTenant?.role ?? null} />
        <main id="main" className="min-w-0 flex-1 p-4 sm:p-8">
          {!user.emailVerified && (
            <div
              role="status"
              className="mb-6 rounded-xl border border-warn/30 bg-warn/10 p-4 text-sm text-ink"
            >
              Confirm your email address to unlock your workspace. Check your inbox for the link.
            </div>
          )}
          {activeTenant && ['suspended', 'cancelled'].includes(activeTenant.status) && (
            <div
              role="status"
              className="mb-6 rounded-xl border border-danger/30 bg-danger/5 p-4 text-sm text-ink"
            >
              This workspace is {activeTenant.status}. Your data is read-only. Renew from Billing to restore
              service.
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
