import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { can } from '@socialbot/contracts';
import { SettingsForm, type TenantData } from '@/components/portal/settings-form';
import { PrivacySettings } from '@/components/portal/privacy-settings';
import { SupportAccess } from '@/components/portal/support-access';
import { getMe, serverApi } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Workspace settings' };

export default async function SettingsPage() {
  const me = await getMe();
  if (!me.ok) redirect('/login?next=/app/settings');
  if (!can(me.data.activeTenant?.role, 'tenant.update')) redirect('/app');
  const t = await serverApi<TenantData>('/tenant');
  if (!t.ok)
    return <p className="text-ink-2">Settings are unavailable right now. Please refresh in a minute.</p>;
  return (
    <div className="space-y-8">
      <SettingsForm initial={t.data} />
      <SupportAccess />
      <PrivacySettings role={me.data.activeTenant!.role} workspaceName={me.data.activeTenant!.name} />
    </div>
  );
}
