'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';

export interface TenantData {
  id: string;
  name: string;
  slug: string;
  website: string | null;
  industry: string | null;
  status: string;
  gstin: string | null;
  billingAddress: {
    line1: string;
    line2?: string;
    city: string;
    state: string;
    postalCode: string;
    country: 'IN';
  } | null;
}

export function SettingsForm({ initial }: { initial: TenantData }) {
  const router = useRouter();
  const a = initial.billingAddress;
  const [f, setF] = useState({
    name: initial.name,
    website: initial.website ?? '',
    industry: initial.industry ?? '',
    gstin: initial.gstin ?? '',
    line1: a?.line1 ?? '',
    line2: a?.line2 ?? '',
    city: a?.city ?? '',
    state: a?.state ?? '',
    postalCode: a?.postalCode ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((p) => ({ ...p, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErrors({});
    const anyAddress = [f.line1, f.city, f.state, f.postalCode].some((v) => v.trim());
    const body: Record<string, unknown> = {
      name: f.name,
      gstin: f.gstin.trim() || null,
      billingAddress: anyAddress
        ? {
            line1: f.line1,
            line2: f.line2.trim() || undefined,
            city: f.city,
            state: f.state,
            postalCode: f.postalCode,
            country: 'IN',
          }
        : null,
    };
    if (f.website.trim()) body.website = f.website.trim();
    if (f.industry.trim()) body.industry = f.industry.trim();
    setBusy(true);
    try {
      await api('/tenant', { method: 'PATCH', body });
      setMsg({ tone: 'success', text: 'Workspace settings saved.' });
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.details.length) {
        setErrors(
          Object.fromEntries(err.details.map((d) => [d.path.replace(/^billingAddress\./, ''), d.message])),
        );
      }
      setMsg({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Could not save. Please try again.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Workspace settings</h1>
        <p className="mt-1 text-ink-3">
          These details appear on invoices and in your team&rsquo;s dashboard.
        </p>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <section className="card space-y-4 p-6" aria-labelledby="profile">
        <h2 id="profile" className="text-lg font-semibold text-ink">
          Company
        </h2>
        <Field label="Company name" required value={f.name} onChange={set('name')} error={errors.name} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Website"
            type="url"
            inputMode="url"
            placeholder="https://"
            value={f.website}
            onChange={set('website')}
            error={errors.website}
          />
          <Field label="Industry" value={f.industry} onChange={set('industry')} error={errors.industry} />
        </div>
      </section>
      <section className="card space-y-4 p-6" aria-labelledby="tax">
        <h2 id="tax" className="text-lg font-semibold text-ink">
          Tax and billing address
        </h2>
        <Field
          label="GSTIN"
          value={f.gstin}
          onChange={set('gstin')}
          error={errors.gstin}
          maxLength={15}
          autoCapitalize="characters"
          hint="Add it to receive GST invoices with your GSTIN."
        />
        <Field
          label="Address line 1"
          value={f.line1}
          onChange={set('line1')}
          error={errors.line1}
          autoComplete="address-line1"
        />
        <Field
          label="Address line 2"
          value={f.line2}
          onChange={set('line2')}
          error={errors.line2}
          autoComplete="address-line2"
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label="City"
            value={f.city}
            onChange={set('city')}
            error={errors.city}
            autoComplete="address-level2"
          />
          <Field
            label="State"
            value={f.state}
            onChange={set('state')}
            error={errors.state}
            autoComplete="address-level1"
          />
          <Field
            label="PIN code"
            inputMode="numeric"
            maxLength={6}
            value={f.postalCode}
            onChange={set('postalCode')}
            error={errors.postalCode}
            autoComplete="postal-code"
          />
        </div>
      </section>
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save changes'}
      </button>
    </form>
  );
}
