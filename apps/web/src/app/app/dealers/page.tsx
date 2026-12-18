import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { can } from '@socialbot/contracts';
import { DealersClient } from '@/components/portal/dealers/dealers-client';
import { getMe } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Dealer directory' };

export default async function DealersPage() {
  const me = await getMe();
  if (!me.ok) redirect('/login?next=/app/dealers');
  const role = me.data.activeTenant?.role ?? null;
  if (!can(role, 'knowledge.read')) redirect('/app');
  return <DealersClient canManage={can(role, 'knowledge.manage')} />;
}
