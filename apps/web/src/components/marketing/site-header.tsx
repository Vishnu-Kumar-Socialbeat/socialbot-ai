'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { NAV } from '@/content/nav';
import { Logo } from '@/components/ui/logo';
import { ThemeToggle } from '@/components/ui/theme-toggle';

function Menu({ label, items }: { label: string; items: { href: string; label: string; desc?: string }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onClick = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className="btn-ghost px-3"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {label}
        <svg
          aria-hidden="true"
          width="12"
          height="12"
          viewBox="0 0 12 12"
          className={`transition-transform ${open ? 'rotate-180' : ''}`}
        >
          <path
            d="M2.5 4.5 6 8l3.5-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      </button>
      {open && (
        <div className="anim-rise absolute top-full left-0 z-40 mt-2 w-72 rounded-2xl border border-line bg-bg p-2 shadow-panel">
          {items.map((i) => (
            <Link
              key={i.href}
              href={i.href}
              className="block rounded-xl px-3 py-2.5 hover:bg-bg-soft"
              onClick={() => setOpen(false)}
            >
              <span className="block text-sm font-semibold text-ink">{i.label}</span>
              {i.desc && <span className="block text-sm text-ink-3">{i.desc}</span>}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function SiteHeader() {
  const [mobile, setMobile] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    document.body.style.overflow = mobile ? 'hidden' : '';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMobile(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobile]);

  return (
    <header
      className={`sticky top-0 z-30 border-b transition-colors ${scrolled ? 'border-line bg-bg/90 backdrop-blur-md' : 'border-transparent bg-bg'}`}
    >
      <div className="container-x flex h-16 items-center justify-between gap-4">
        <Link href="/" aria-label="SocialBot AI home" className="rounded-lg">
          <Logo />
        </Link>
        <nav aria-label="Primary" className="hidden items-center gap-1 lg:flex">
          <Menu label="Product" items={NAV.product} />
          <Menu label="Solutions" items={NAV.solutions} />
          <Menu label="Integrations" items={NAV.integrations} />
          <Link href="/pricing" className="btn-ghost px-3">
            Pricing
          </Link>
          <Link href="/blog" className="btn-ghost px-3">
            Blog
          </Link>
        </nav>
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <Link href="/login" className="btn-ghost hidden sm:inline-flex">
            Sign in
          </Link>
          <Link href="/signup" className="btn-primary hidden sm:inline-flex">
            Get started
          </Link>
          <button
            type="button"
            className="inline-flex size-11 items-center justify-center rounded-xl text-ink lg:hidden"
            aria-expanded={mobile}
            aria-controls="mobile-nav"
            aria-label={mobile ? 'Close menu' : 'Open menu'}
            onClick={() => setMobile((v) => !v)}
          >
            <svg
              aria-hidden="true"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              {mobile ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </div>
      {mobile && (
        <nav
          id="mobile-nav"
          aria-label="Mobile"
          className="anim-rise h-[calc(100dvh-4rem)] overflow-y-auto border-t border-line bg-bg lg:hidden"
        >
          <div className="container-x space-y-6 py-6">
            {(
              [
                ['Product', NAV.product],
                ['Solutions', NAV.solutions],
                ['Integrations', NAV.integrations],
              ] as const
            ).map(([title, items]) => (
              <div key={title}>
                <p className="mb-2 text-xs font-semibold tracking-wider text-ink-3 uppercase">{title}</p>
                <ul className="space-y-1">
                  {items.map((i) => (
                    <li key={i.href}>
                      <Link
                        href={i.href}
                        className="block rounded-lg px-2 py-2.5 font-medium text-ink hover:bg-bg-soft"
                        onClick={() => setMobile(false)}
                      >
                        {i.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="flex flex-col gap-2 border-t border-line pt-6">
              <Link href="/pricing" className="btn-secondary" onClick={() => setMobile(false)}>
                Pricing
              </Link>
              <Link href="/login" className="btn-secondary" onClick={() => setMobile(false)}>
                Sign in
              </Link>
              <Link href="/signup" className="btn-primary" onClick={() => setMobile(false)}>
                Get started
              </Link>
            </div>
          </div>
        </nav>
      )}
    </header>
  );
}
