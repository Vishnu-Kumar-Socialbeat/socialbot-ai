import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { can } from '@socialbot/contracts';
import type { Bot } from '@/components/portal/knowledge/knowledge-client';
import { WidgetClient } from '@/components/portal/widget/widget-client';
import { getMe, serverApi } from '@/lib/server-api';
import { WIDGET_ORIGIN, WIDGET_ORIGIN_CONFIGURED } from '@/lib/site';

export const metadata: Metadata = { title: 'Website widget' };

export default async function WidgetPage() {
  const me = await getMe();
  if (!me.ok) redirect('/login?next=/app/widget');
  const t = me.data.activeTenant;
  if (!can(t?.role, 'bots.read')) redirect('/app');
  const bots = await serverApi<Bot[]>('/bots');
  if (!bots.ok)
    return (
      <p className="text-ink-2">The widget studio is unavailable right now. Please refresh in a minute.</p>
    );
  return (
    <WidgetClient
      bots={bots.data}
      canManage={can(t?.role, 'bots.manage')}
      canManageDomains={can(t?.role, 'domains.manage')}
      workspaceActive={!!t && ['active', 'past_due', 'grace'].includes(t.status)}
      widgetOrigin={WIDGET_ORIGIN_CONFIGURED ? WIDGET_ORIGIN : null}
    />
  );
}
