import Link from 'next/link';
import { NAV } from '@/content/nav';
import { Logo } from '@/components/ui/logo';

export function SiteFooter() {
  const cols = [
    { title: 'Product', items: NAV.product },
    { title: 'Solutions', items: NAV.solutions },
    { title: 'Integrations', items: NAV.integrations },
    {
      title: 'Company',
      items: [
        { href: '/pricing', label: 'Pricing' },
        { href: '/blog', label: 'Blog' },
        { href: '/privacy', label: 'Privacy' },
        { href: '/terms', label: 'Terms' },
      ],
    },
  ];
  return (
    <footer className="border-t border-line bg-bg-soft">
      <div className="container-x grid gap-10 py-14 md:grid-cols-[1.3fr_repeat(4,1fr)]">
        <div className="max-w-xs">
          <Logo />
          <p className="mt-3 text-sm leading-relaxed text-ink-3">
            AI chat, live inbox and lead intelligence for business websites. Built in India by Social Beat.
          </p>
        </div>
        {cols.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <p className="text-sm font-semibold text-ink">{c.title}</p>
            <ul className="mt-3 space-y-2">
              {c.items.map((i) => (
                <li key={i.href}>
                  <Link href={i.href} className="text-sm text-ink-3 hover:text-ink">
                    {i.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="container-x flex flex-col gap-2 border-t border-line py-6 text-xs text-ink-3 sm:flex-row sm:justify-between">
        <p>© {new Date().getFullYear()} Social Beat. All rights reserved.</p>
        <p>Prices exclude GST.</p>
      </div>
    </footer>
  );
}
