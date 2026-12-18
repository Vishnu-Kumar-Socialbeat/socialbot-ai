import { notFound } from 'next/navigation';
import { AuditClient } from '@/components/admin/audit-client';
import { getMe } from '@/lib/server-api';

export const metadata = { title: 'Platform audit' };
export default async function AdminAuditPage() {
  const me = await getMe();
  if (!me.ok || me.data.user.platformRole !== 'platform_admin') notFound();
  return <AuditClient />;
}
