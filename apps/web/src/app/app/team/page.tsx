import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { can } from '@socialbot/contracts';
import { TeamClient, type TeamData } from '@/components/portal/team-client';
import { getMe, serverApi } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Team' };

export default async function TeamPage() {
  const me = await getMe();
  if (!me.ok) redirect('/login?next=/app/team');
  const role = me.data.activeTenant?.role ?? null;
  if (!can(role, 'members.read')) redirect('/app');
  const team = await serverApi<TeamData>('/members');
  if (!team.ok)
    return <p className="text-ink-2">The team list is unavailable right now. Please refresh in a minute.</p>;
  return (
    <TeamClient initial={team.data} canManage={can(role, 'members.manage')} selfUserId={me.data.user.id} />
  );
}
