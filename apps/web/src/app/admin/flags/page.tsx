import { notFound } from 'next/navigation';
import { FlagsClient } from '@/components/admin/flags-client';
import { getMe } from '@/lib/server-api';

export const metadata = { title: 'Feature flags' };
export default async function AdminFlagsPage() {
  const me = await getMe();
  if (!me.ok || me.data.user.platformRole !== 'platform_admin') notFound();
  return <FlagsClient />;
}
