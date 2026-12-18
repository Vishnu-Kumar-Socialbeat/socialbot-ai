'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api-client';

export function Verify() {
  const params = useSearchParams();
  const router = useRouter();
  const token = params.get('token');
  const [failure, setFailure] = useState<string | null>(null);
  const state = !token || failure !== null ? 'error' : 'working';
  const msg = !token ? 'This link is missing its token.' : (failure ?? '');
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current || !token) return;
    ran.current = true;
    api('/auth/verify-email', { body: { token }, csrf: false })
      .then(() => {
        const intended = sessionStorage.getItem('sb-intended-plan');
        router.replace(intended ? '/app/billing' : '/app');
      })
      .catch((e: Error) => setFailure(e.message));
  }, [token, router]);
  return (
    <div className="card p-8 text-center" aria-live="polite">
      {state === 'working' ? (
        <>
          <h1 className="text-2xl font-semibold text-ink">Confirming your email…</h1>
          <p className="mt-2 text-ink-3">One moment.</p>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold text-ink">We couldn’t confirm this link</h1>
          <p className="mt-2 text-ink-2">{msg}</p>
          <Link href="/login" className="btn-primary mt-6">
            Sign in to resend
          </Link>
        </>
      )}
    </div>
  );
}
