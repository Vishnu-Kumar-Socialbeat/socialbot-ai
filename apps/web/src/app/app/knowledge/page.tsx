import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { can } from '@socialbot/contracts';
import { KnowledgeClient, type Bot } from '@/components/portal/knowledge/knowledge-client';
import { getMe, serverApi } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Knowledge & testing' };

export default async function KnowledgePage() {
  const me = await getMe();
  if (!me.ok) redirect('/login?next=/app/knowledge');
  const t = me.data.activeTenant;
  if (!can(t?.role, 'knowledge.read')) redirect('/app');
  const [bots, status] = await Promise.all([
    serverApi<Bot[]>('/bots'),
    serverApi<{ answering: boolean; semanticSearch: boolean }>('/ai/status'),
  ]);
  if (!bots.ok)
    return <p className="text-ink-2">Knowledge is unavailable right now. Please refresh in a minute.</p>;
  return (
    <KnowledgeClient
      initialBots={bots.data}
      canManage={can(t?.role, 'knowledge.manage')}
      canCreateBot={can(t?.role, 'bots.manage')}
      workspaceActive={!!t && ['active', 'past_due', 'grace'].includes(t.status)}
      ai={status.ok ? status.data : { answering: false, semanticSearch: false }}
    />
  );
}
