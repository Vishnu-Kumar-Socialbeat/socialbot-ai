import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { can } from '@socialbot/contracts';
import { InboxClient } from '@/components/portal/inbox/inbox-client';
import { getMe } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Live inbox' };

export default async function InboxPage() {
  const me = await getMe();
  if (!me.ok) redirect('/login?next=/app/inbox');
  const role = me.data.activeTenant?.role ?? null;
  if (!can(role, 'inbox.read_assigned')) redirect('/app');
  return (
    <InboxClient
      selfUserId={me.data.user.id}
      seesAll={can(role, 'inbox.read_all')}
      canAssign={can(role, 'inbox.assign')}
      canReply={can(role, 'inbox.reply')}
    />
  );
}
