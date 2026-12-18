'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

type Role = 'platform_admin' | 'finance' | 'support';

export function AdminNav({ role }: { role: Role }) {
  const path = usePathname();
  const items = [
    { href: '/admin', label: 'Overview', show: role !== 'support' },
    { href: '/admin/tenants', label: 'Workspaces', show: true },
    { href: '/admin/flags', label: 'Feature flags', show: role === 'platform_admin' },
    { href: '/admin/audit', label: 'Platform audit', show: role === 'platform_admin' },
  ].filter((i) => i.show);
  return (
    <nav
      aria-label="Admin"
      className="border-b border-line bg-bg lg:min-h-[calc(100dvh-3.5rem)] lg:w-56 lg:shrink-0 lg:border-r lg:border-b-0"
    >
      <ul className="flex gap-1 overflow-x-auto p-2 lg:flex-col lg:p-4">
        {items.map((i) => {
          const active = i.href === '/admin' ? path === '/admin' : path.startsWith(i.href);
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
