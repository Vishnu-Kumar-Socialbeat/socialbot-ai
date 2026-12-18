import Link from 'next/link';
import { MarketingShell } from '@/components/marketing/marketing-shell';

export default function NotFound() {
  return (
    <MarketingShell>
      <div className="container-x py-28 text-center">
        <p className="eyebrow">404</p>
        <h1 className="h-display mt-4">This page doesn’t exist</h1>
        <p className="lede mt-4">The link may be out of date.</p>
        <Link href="/" className="btn-primary mt-8">
          Go to the home page
        </Link>
      </div>
    </MarketingShell>
  );
}
