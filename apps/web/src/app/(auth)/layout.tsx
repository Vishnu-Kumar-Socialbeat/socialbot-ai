import type { Metadata } from 'next';
import Link from 'next/link';
import { Logo } from '@/components/ui/logo';

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-bg-soft">
      <header className="container-x flex h-16 items-center">
        <Link href="/" aria-label="SocialBot AI home">
          <Logo />
        </Link>
      </header>
      <main id="main" className="container-x flex justify-center py-10 sm:py-16">
        <div className="w-full max-w-[460px]">{children}</div>
      </main>
    </div>
  );
}
