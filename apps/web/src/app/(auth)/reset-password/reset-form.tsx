'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';

export function ResetForm() {
  const params = useSearchParams();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  return (
    <div className="card p-6 sm:p-8">
      <h1 className="text-2xl font-semibold text-ink">Choose a new password</h1>
      <form
        className="mt-6 space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          setFieldErr(undefined);
          try {
            await api('/auth/reset-password', {
              body: {
                token: params.get('token') ?? '',
                password: new FormData(e.currentTarget).get('password'),
              },
              csrf: false,
            });
            router.replace('/login?reset=1');
          } catch (err) {
            if (err instanceof ApiError && err.code === 'validation_failed')
              setFieldErr(err.fieldErrors().password ?? err.message);
            else setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        {error && <Alert>{error}</Alert>}
        <Field
          label="New password"
          name="password"
          type="password"
          required
          autoComplete="new-password"
          hint="At least 10 characters, with a number."
          error={fieldErr}
        />
        <p className="text-xs text-ink-3">For your security, all other sessions will be signed out.</p>
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? 'Saving…' : 'Save password'}
        </button>
      </form>
    </div>
  );
}
