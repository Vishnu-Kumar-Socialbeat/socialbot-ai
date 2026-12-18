import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { can } from '@socialbot/contracts';
import { AnalyticsClient } from '@/components/portal/analytics/analytics-client';
import { getMe, serverApi } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Analytics' };

export default async function AnalyticsPage() {
  const me = await getMe();
  if (!me.ok) redirect('/login?next=/app/analytics');
  const role = me.data.activeTenant?.role ?? null;
  if (!can(role, 'analytics.read')) redirect('/app');
  const bots = await serverApi<{ id: string; name: string }[]>('/bots');
  return <AnalyticsClient bots={bots.ok ? bots.data.map((b) => ({ id: b.id, name: b.name })) : []} />;
}
