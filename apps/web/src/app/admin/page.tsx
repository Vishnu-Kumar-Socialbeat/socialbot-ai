import { redirect } from 'next/navigation';
import { AdminOverview } from '@/components/admin/overview-client';
import { getMe } from '@/lib/server-api';

export default async function AdminHome() {
  const me = await getMe();
  if (me.ok && me.data.user.platformRole === 'support') redirect('/admin/tenants');
  return <AdminOverview />;
}
