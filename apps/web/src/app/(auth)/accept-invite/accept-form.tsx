'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError, setCsrf } from '@/lib/api-client';

export function AcceptForm() {
  const params = useSearchParams();
  const router = useRouter();
  const token = params.get('token') ?? '';
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      await api('/invitations/accept', { body: { token, ...body }, csrf: false });
      setCsrf(null);
      router.replace('/app');
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'unauthenticated') setNeedsSignIn(true);
      else if (err instanceof ApiError && err.code === 'validation_failed') setErrors(err.fieldErrors());
      else setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="card p-6 sm:p-8">
      <h1 className="text-2xl font-semibold text-ink">Join your team on SocialBot AI</h1>
      {needsSignIn ? (
        <div className="mt-6 space-y-4">
          <Alert tone="info">
            This email already has an account. Sign in, then open the invitation link again.
          </Alert>
          <Link
            href={`/login?next=${encodeURIComponent(`/accept-invite?token=${token}`)}`}
            className="btn-primary w-full"
          >
            Sign in to accept
          </Link>
        </div>
      ) : (
        <form
          className="mt-6 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void submit({ name: f.get('name') || undefined, password: f.get('password') || undefined });
          }}
        >
          {error && <Alert>{error}</Alert>}
          <p className="text-sm text-ink-2">
            New to SocialBot AI? Set your name and password. If you already have an account, leave these empty
            and continue.
          </p>
          <Field label="Your name" name="name" autoComplete="name" error={errors.name} />
          <Field
            label="Password"
            name="password"
            type="password"
            autoComplete="new-password"
            error={errors.password}
            hint="At least 10 characters, with a number."
          />
          <button className="btn-primary w-full" disabled={busy || !token}>
            {busy ? 'Joining…' : 'Accept invitation'}
          </button>
        </form>
      )}
    </div>
  );
}
