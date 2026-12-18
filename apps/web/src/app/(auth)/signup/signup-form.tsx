'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, Field, SelectField } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';

const INDUSTRIES = [
  'FMCG / Food & beverage',
  'E-commerce / D2C',
  'Real estate',
  'Automotive',
  'Education',
  'Healthcare',
  'Financial services',
  'Travel & hospitality',
  'Retail',
  'Other',
];

export function SignupForm() {
  const params = useSearchParams();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  useEffect(() => {
    const plan = params.get('plan');
    if (plan)
      sessionStorage.setItem(
        'sb-intended-plan',
        JSON.stringify({ plan, interval: params.get('interval') ?? 'monthly' }),
      );
  }, [params]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      companyName: String(f.get('companyName') ?? ''),
      website: String(f.get('website') ?? ''),
      industry: String(f.get('industry') ?? ''),
      name: String(f.get('name') ?? ''),
      email: String(f.get('email') ?? ''),
      phone: String(f.get('phone') ?? '') || undefined,
      password: String(f.get('password') ?? ''),
      acceptTerms: f.get('acceptTerms') === 'on',
      website2: String(f.get('website2') ?? ''),
    };
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      await api('/auth/register', { body, csrf: false });
      setSentTo(body.email);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'validation_failed') setErrors(err.fieldErrors());
      else setFormError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <div className="card p-8 text-center">
        <h1 className="text-2xl font-semibold text-ink">Check your inbox</h1>
        <p className="mt-3 text-ink-2">
          We sent a confirmation link to <strong className="text-ink">{sentTo}</strong>. It expires in 24
          hours.
        </p>
        <p className="mt-6 text-sm text-ink-3">Didn’t get it? Check spam, or</p>
        <button
          type="button"
          className="btn-secondary mt-2"
          disabled={resent}
          onClick={async () => {
            await api('/auth/resend-verification', { body: { email: sentTo }, csrf: false }).catch(
              () => undefined,
            );
            setResent(true);
          }}
        >
          {resent ? 'Sent again' : 'Resend the email'}
        </button>
      </div>
    );
  }

  return (
    <div className="card p-6 sm:p-8">
      <h1 className="text-2xl font-semibold text-ink">Create your workspace</h1>
      <p className="mt-1 text-sm text-ink-3">
        Already have an account?{' '}
        <Link href="/login" className="font-medium text-blue hover:underline">
          Sign in
        </Link>
      </p>
      <form className="mt-6 space-y-4" onSubmit={onSubmit} noValidate>
        {formError && <Alert>{formError}</Alert>}
        <Field
          label="Company name"
          name="companyName"
          required
          autoComplete="organization"
          error={errors.companyName}
        />
        <Field
          label="Company website"
          name="website"
          required
          inputMode="url"
          placeholder="example.com"
          autoComplete="url"
          error={errors.website}
        />
        <SelectField
          label="Industry"
          name="industry"
          required
          options={INDUSTRIES.map((i) => ({ value: i, label: i }))}
          error={errors.industry}
        />
        <Field label="Your name" name="name" required autoComplete="name" error={errors.name} />
        <Field
          label="Work email"
          name="email"
          type="email"
          required
          autoComplete="email"
          error={errors.email}
        />
        <Field label="Phone" name="phone" type="tel" autoComplete="tel" error={errors.phone} />
        <Field
          label="Password"
          name="password"
          type="password"
          required
          autoComplete="new-password"
          hint="At least 10 characters, with a number."
          error={errors.password}
        />
        {/* Honeypot for bots; hidden from people and assistive tech */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label>
            Leave empty
            <input name="website2" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
        <div>
          <label className="flex items-start gap-2 text-sm text-ink-2">
            <input type="checkbox" name="acceptTerms" className="mt-1 size-4 accent-[var(--blue)]" required />
            <span>
              I agree to the{' '}
              <Link href="/terms" className="text-blue underline" target="_blank">
                terms
              </Link>{' '}
              and{' '}
              <Link href="/privacy" className="text-blue underline" target="_blank">
                privacy notice
              </Link>
              .
            </span>
          </label>
          {errors.acceptTerms && <p className="mt-1 text-sm text-danger">{errors.acceptTerms}</p>}
        </div>
        <button type="submit" className="btn-primary w-full" disabled={busy}>
          {busy ? 'Creating…' : 'Create workspace'}
        </button>
        <p className="text-xs text-ink-3">
          You’ll choose a plan after confirming your email. GSTIN and billing address can be added in
          Settings.
        </p>
      </form>
    </div>
  );
}
