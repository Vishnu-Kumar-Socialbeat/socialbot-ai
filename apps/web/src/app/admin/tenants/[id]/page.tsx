import { TenantDetailClient } from '@/components/admin/tenant-detail-client';
import { getMe } from '@/lib/server-api';

export const metadata = { title: 'Workspace' };
export default async function AdminTenantPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getMe();
  return (
    <TenantDetailClient id={id} canChangeStatus={me.ok && me.data.user.platformRole === 'platform_admin'} />
  );
}
