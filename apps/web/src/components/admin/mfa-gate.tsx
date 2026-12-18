'use client';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { useState, type FormEvent } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';

/** Authenticator-app step for platform staff: set it up once, then enter a code in each new session. */
export function MfaGate({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ secret: string; svg: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setError(null);
    setBusy(true);
    try {
      const r = await api<{ secret: string; otpauthUri: string }>('/me/mfa/setup', { method: 'POST' });
      // The QR code is drawn in the browser; the secret is never sent to any other service.
      const svg = await QRCode.toString(r.otpauthUri, { type: 'svg', margin: 1, width: 192 });
      setSetup({ secret: r.secret, svg, uri: r.otpauthUri });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start setup. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api(enabled ? '/auth/mfa/verify' : '/me/mfa/enable', { body: { code: code.trim() } });
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not check the code. Try again.');
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  const codeForm = (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field
        label="6-digit code"
        required
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={6}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        autoFocus
      />
      <button type="submit" className="btn-primary" disabled={busy || code.length !== 6}>
        {busy ? 'Checking…' : enabled ? 'Continue' : 'Turn on and continue'}
      </button>
    </form>
  );

  return (
    <div className="mx-auto max-w-md space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          {enabled ? 'Confirm it’s you' : 'Set up an authenticator app'}
        </h1>
        <p className="mt-1 text-ink-2">
          {enabled
            ? 'Enter the code from your authenticator app to open the admin console.'
            : 'The admin console can change any workspace, so it needs a second step at sign-in. Use any authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password.'}
        </p>
      </div>
      {error && <Alert>{error}</Alert>}
      {enabled ? (
        <div className="card p-6">{codeForm}</div>
      ) : !setup ? (
        <button type="button" className="btn-primary" onClick={start} disabled={busy}>
          {busy ? 'Starting…' : 'Start setup'}
        </button>
      ) : (
        <div className="card space-y-5 p-6">
          <ol className="list-decimal space-y-4 pl-5 text-sm text-ink-2">
            <li>
              Scan this code with your authenticator app.
              <div
                className="mt-3 w-48 rounded-lg bg-white p-2"
                role="img"
                aria-label="QR code for your authenticator app"
                dangerouslySetInnerHTML={{ __html: setup.svg }}
              />
              <p className="mt-3">
                Can’t scan? Enter this setup key instead:
                <code className="mt-1 block rounded bg-bg-soft px-2 py-1 font-mono text-xs break-all text-ink">
                  {setup.secret.replace(/(.{4})/g, '$1 ').trim()}
                </code>
              </p>
            </li>
            <li>Enter the 6-digit code the app shows.</li>
          </ol>
          {codeForm}
        </div>
      )}
    </div>
  );
}
