'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api } from '@/lib/api-client';

export default function ForgotPassword() {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="card p-6 sm:p-8">
      <h1 className="text-2xl font-semibold text-ink">Reset your password</h1>
      {done ? (
        <div className="mt-6 space-y-4">
          <Alert tone="success">
            If an account exists for that email, we’ve sent a reset link. It expires in 60 minutes.
          </Alert>
          <Link href="/login" className="btn-secondary w-full">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form
          className="mt-6 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await api('/auth/forgot-password', {
                body: { email: new FormData(e.currentTarget).get('email') },
                csrf: false,
              });
              setDone(true);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {error && <Alert>{error}</Alert>}
          <Field label="Email" name="email" type="email" required autoComplete="email" />
          <button className="btn-primary w-full" disabled={busy}>
            {busy ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
    </div>
  );
}
