import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { can } from '@socialbot/contracts';
import { LeadsClient } from '@/components/portal/leads/leads-client';
import { getMe } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Leads' };

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ open?: string }> }) {
  const me = await getMe();
  if (!me.ok) redirect('/login?next=/app/leads');
  const role = me.data.activeTenant?.role ?? null;
  if (!can(role, 'leads.read')) redirect('/app');
  const { open } = await searchParams;
  const uuid = open && /^[0-9a-f-]{36}$/i.test(open) ? open : null;
  return (
    <LeadsClient
      selfUserId={me.data.user.id}
      selfName={me.data.user.name}
      canUpdate={can(role, 'leads.update')}
      canExport={can(role, 'leads.export')}
      initialOpen={uuid}
    />
  );
}
