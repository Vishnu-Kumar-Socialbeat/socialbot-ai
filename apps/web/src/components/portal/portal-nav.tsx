'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { can, type TenantRole } from '@socialbot/contracts';

export function PortalNav({ role }: { role: TenantRole | null }) {
  const path = usePathname();
  const items = [
    { href: '/app', label: 'Overview', show: true },
    { href: '/app/inbox', label: 'Live inbox', show: can(role, 'inbox.read_assigned') },
    { href: '/app/leads', label: 'Leads', show: can(role, 'leads.read') },
    { href: '/app/analytics', label: 'Analytics', show: can(role, 'analytics.read') },
    { href: '/app/knowledge', label: 'Knowledge & testing', show: can(role, 'knowledge.read') },
    { href: '/app/dealers', label: 'Dealer directory', show: can(role, 'knowledge.read') },
    { href: '/app/widget', label: 'Website widget', show: can(role, 'bots.read') },
    { href: '/app/billing', label: 'Billing & usage', show: can(role, 'billing.read') },
    { href: '/app/team', label: 'Team', show: can(role, 'members.read') },
    { href: '/app/settings', label: 'Settings', show: can(role, 'tenant.update') },
  ].filter((i) => i.show);
  return (
    <nav
      aria-label="Dashboard"
      className="border-b border-line bg-bg lg:min-h-[calc(100dvh-3.5rem)] lg:w-60 lg:shrink-0 lg:border-r lg:border-b-0"
    >
      <ul className="flex gap-1 overflow-x-auto p-2 lg:flex-col lg:p-4">
        {items.map((i) => {
          const active = i.href === '/app' ? path === '/app' : path.startsWith(i.href);
          return (
            <li key={i.href}>
              <Link
                href={i.href}
                aria-current={active ? 'page' : undefined}
                className={`block rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap ${active ? 'bg-blue-soft text-blue' : 'text-ink-2 hover:bg-bg-soft hover:text-ink'}`}
              >
                {i.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
