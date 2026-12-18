'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, setCsrf } from '@/lib/api-client';

/** Only allow same-site relative redirects (no open redirect). */
export function safeNext(v: string | null) {
  return v && v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\') ? v : '/app';
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="card p-6 sm:p-8">
      <h1 className="text-2xl font-semibold text-ink">Sign in</h1>
      <p className="mt-1 text-sm text-ink-3">
        New to SocialBot AI?{' '}
        <Link href="/signup" className="font-medium text-blue hover:underline">
          Create a workspace
        </Link>
      </p>
      <form
        className="mt-6 space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setBusy(true);
          setError(null);
          try {
            await api('/auth/login', {
              body: { email: f.get('email'), password: f.get('password') },
              csrf: false,
            });
            setCsrf(null);
            router.replace(safeNext(params.get('next')));
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Something went wrong.');
            setBusy(false);
          }
        }}
      >
        {params.get('reset') === '1' && (
          <Alert tone="success">Password updated. Sign in with your new password.</Alert>
        )}
        {error && <Alert>{error}</Alert>}
        <Field label="Email" name="email" type="email" required autoComplete="email" />
        <Field label="Password" name="password" type="password" required autoComplete="current-password" />
        <div className="flex justify-end">
          <Link href="/forgot-password" className="text-sm font-medium text-blue hover:underline">
            Forgot password?
          </Link>
        </div>
        <button type="submit" className="btn-primary w-full" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
