import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { can, type PublicPlan } from '@socialbot/contracts';
import {
  BillingClient,
  type BillingStatusData,
  type Invoice,
  type Usage,
} from '@/components/portal/billing-client';
import { getMe, serverApi } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Billing & usage' };

export default async function BillingPage() {
  const me = await getMe();
  if (!me.ok) redirect('/login?next=/app/billing');
  const role = me.data.activeTenant?.role ?? null;
  if (!can(role, 'billing.read')) redirect('/app');
  const [status, usage, invoices, plans] = await Promise.all([
    serverApi<BillingStatusData>('/billing/status'),
    serverApi<Usage[]>('/billing/usage'),
    serverApi<Invoice[]>('/billing/invoices'),
    serverApi<PublicPlan[]>('/plans'),
  ]);
  if (!status.ok) {
    return <p className="text-ink-2">Billing is unavailable right now. Please refresh in a minute.</p>;
  }
  return (
    <BillingClient
      initialStatus={status.data}
      usage={usage.ok ? usage.data : []}
      invoices={invoices.ok ? invoices.data : []}
      plans={plans.ok ? plans.data : []}
      canManage={can(role, 'billing.manage')}
    />
  );
}
