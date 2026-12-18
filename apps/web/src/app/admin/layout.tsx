import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { AdminNav } from '@/components/admin/admin-nav';
import { MfaGate } from '@/components/admin/mfa-gate';
import { Logo } from '@/components/ui/logo';
import { getMe } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Admin console', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const ROLE_LABEL = { platform_admin: 'Platform admin', finance: 'Finance', support: 'Support' } as const;

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me.ok) redirect('/login?next=/admin');
  const { user } = me.data;
  // Not a platform account: the console does not exist for them.
  if (user.platformRole === 'none') notFound();
  return (
    <div className="min-h-dvh bg-bg-soft">
      <header className="sticky top-0 z-30 border-b border-line bg-bg">
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/admin" aria-label="Admin console home">
              <Logo />
            </Link>
            <span className="rounded-full bg-ink px-2 py-0.5 text-xs font-semibold text-bg">
              {ROLE_LABEL[user.platformRole]}
            </span>
          </div>
          <div className="flex items-center gap-4 text-sm">
            <span className="hidden text-ink-3 sm:inline">{user.email}</span>
            <Link href="/app" className="font-medium text-blue hover:underline">
              Back to dashboard
            </Link>
          </div>
        </div>
      </header>
      {user.mfaVerified ? (
        <div className="flex flex-col lg:flex-row">
          <AdminNav role={user.platformRole} />
          <main id="main" className="min-w-0 flex-1 p-4 sm:p-8">
            {children}
          </main>
        </div>
      ) : (
        <main id="main" className="p-4 sm:p-8">
          <MfaGate enabled={user.mfaEnabled} />
        </main>
      )}
    </div>
  );
}
