'use client';
import { DealerRequest } from '@socialbot/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';

interface Dealer {
  id: string;
  name: string;
  address: string;
  city: string;
  pinCode: string | null;
  phone: string | null;
  products: string[];
  availability: Record<string, string>;
  approved: boolean;
  sourceUpdatedAt: string | null;
  updatedAt: string;
}

const EMPTY = {
  name: '',
  address: '',
  city: '',
  pinCode: '',
  phone: '',
  products: '',
  approved: false,
  updatedOn: '',
};
type Form = typeof EMPTY;
const SAMPLE =
  'name,address,city,pin_code,phone,products,approved,updated_on\n"Example Stores","1 Main Road",Chennai,600001,+91 44 0000 0000,Milk|Curd,yes,2026-12-01\n';

export function DealersClient({ canManage }: { canManage: boolean }) {
  const [items, setItems] = useState<Dealer[]>([]);
  const [counts, setCounts] = useState({ total: 0, approved: 0 });
  const [q, setQ] = useState('');
  const [form, setForm] = useState<Form>(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [csv, setCsv] = useState('');
  const [importErrors, setImportErrors] = useState<{ line: number; message: string }[]>([]);

  const load = useCallback(async () => {
    try {
      const r = await api<{ items: Dealer[]; total: number; approved: number }>(
        `/dealers${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`,
      );
      setItems(r.items);
      setCounts({ total: r.total, approved: r.approved });
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not load dealers.' });
    }
  }, [q]);

  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const toBody = (f: Form) => ({
    name: f.name,
    address: f.address,
    city: f.city,
    pinCode: f.pinCode.trim() || null,
    phone: f.phone.trim() || null,
    products: f.products
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean),
    approved: f.approved,
    sourceUpdatedAt: f.updatedOn || null,
  });

  async function save(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    const parsed = DealerRequest.safeParse(toBody(form));
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      // Keep any availability the client supplied earlier for this dealer.
      const prev = editing ? items.find((d) => d.id === editing) : null;
      const body = { ...parsed.data, availability: prev?.availability ?? {} };
      if (editing) await api(`/dealers/${editing}`, { method: 'PUT', body });
      else await api('/dealers', { body });
      setMsg({ tone: 'success', text: editing ? 'Dealer updated.' : 'Dealer added.' });
      setForm(EMPTY);
      setEditing(null);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.details.length) setErrors(err.fieldErrors());
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  }

  async function importCsv() {
    setMsg(null);
    setBusy(true);
    try {
      const r = await api<{
        added: number;
        updated: number;
        rejected: number;
        errors: { line: number; message: string }[];
      }>('/dealers/import', { body: { csv } });
      setImportErrors(r.errors);
      setMsg({
        tone: r.rejected ? 'error' : 'success',
        text: `Imported: ${r.added} added, ${r.updated} updated${r.rejected ? `, ${r.rejected} rows skipped (see below)` : ''}.`,
      });
      if (!r.rejected) setCsv('');
      await load();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'Import failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function quick(d: Dealer, patch: Partial<Dealer>, text: string) {
    setMsg(null);
    try {
      const next = { ...d, ...patch };
      await api(`/dealers/${d.id}`, {
        method: 'PUT',
        body: {
          name: next.name,
          address: next.address,
          city: next.city,
          pinCode: next.pinCode,
          phone: next.phone,
          products: next.products,
          availability: next.availability,
          approved: next.approved,
          sourceUpdatedAt: next.sourceUpdatedAt ? next.sourceUpdatedAt.slice(0, 10) : null,
        },
      });
      setMsg({ tone: 'success', text });
      await load();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not update.' });
    }
  }

  const set = (k: keyof Form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink">Dealer directory</h1>
        <p className="mt-1 text-sm text-ink-2">
          Visitors can look up dealers by city or PIN code in the chat. Only approved dealers are shown, and
          stock is shown only if you supply it. The visitor’s location is never collected.
        </p>
        <p className="mt-1 text-sm text-ink-2">
          {counts.approved} of {counts.total} dealers approved
          {counts.approved === 0 &&
            ' · the "Find a dealer" option appears in the chat once at least one is approved'}
        </p>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}

      {canManage && (
        <div className="grid gap-4 lg:grid-cols-2">
          <form className="card space-y-3 p-4" onSubmit={(e) => void save(e)} noValidate>
            <h2 className="font-semibold text-ink">{editing ? 'Edit dealer' : 'Add a dealer'}</h2>
            <Field
              label="Name"
              required
              value={form.name}
              onChange={set('name')}
              error={errors.name}
              maxLength={120}
            />
            <Field
              label="Address"
              required
              value={form.address}
              onChange={set('address')}
              error={errors.address}
              maxLength={300}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="City"
                required
                value={form.city}
                onChange={set('city')}
                error={errors.city}
                maxLength={80}
              />
              <Field
                label="PIN code"
                value={form.pinCode}
                onChange={set('pinCode')}
                error={errors.pinCode}
                inputMode="numeric"
                maxLength={6}
              />
            </div>
            <Field
              label="Phone"
              value={form.phone}
              onChange={set('phone')}
              error={errors.phone}
              type="tel"
              maxLength={20}
            />
            <Field
              label="Products"
              value={form.products}
              onChange={set('products')}
              error={errors.products}
              hint="Comma separated, as visitors should see them"
            />
            <Field
              label="Details confirmed on"
              type="date"
              value={form.updatedOn}
              onChange={set('updatedOn')}
              error={errors.sourceUpdatedAt}
            />
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={form.approved}
                onChange={(e) => setForm((f) => ({ ...f, approved: e.target.checked }))}
              />
              Approved: show to visitors
            </label>
            <div className="flex gap-2">
              <button type="submit" className="btn-primary" disabled={busy}>
                {editing ? 'Save dealer' : 'Add dealer'}
              </button>
              {editing && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    setEditing(null);
                    setForm(EMPTY);
                    setErrors({});
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="card space-y-3 p-4">
            <h2 className="font-semibold text-ink">Import from CSV</h2>
            <p className="text-sm text-ink-2">
              Columns: name, address, city, pin_code, phone, products (separate with |), approved (yes/no),
              updated_on. Rows with the same name, city and PIN update the existing dealer.
            </p>
            <label htmlFor="dealer-csv" className="label">
              CSV file or text
            </label>
            <input
              type="file"
              accept=".csv,text/csv"
              aria-label="Choose CSV file"
              className="block text-sm text-ink-2 file:mr-3 file:min-h-10 file:rounded-lg file:border file:border-line file:bg-bg file:px-3 file:text-sm file:font-medium file:text-ink hover:file:bg-bg-soft"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setCsv(await f.text());
              }}
            />
            <textarea
              id="dealer-csv"
              className="input min-h-32 py-2 font-mono text-xs"
              placeholder={SAMPLE}
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
            />
            <button
              type="button"
              className="btn-secondary"
              disabled={busy || !csv.trim()}
              onClick={() => void importCsv()}
            >
              Import dealers
            </button>
            {importErrors.length > 0 && (
              <ul className="space-y-1 text-sm text-danger">
                {importErrors.map((x) => (
                  <li key={x.line}>
                    Line {x.line}: {x.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="card overflow-x-auto">
        <div className="border-b border-line p-3">
          <label htmlFor="dealer-search" className="sr-only">
            Search dealers
          </label>
          <input
            id="dealer-search"
            type="search"
            className="input max-w-sm"
            placeholder="Search name, city or PIN"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <table className="w-full min-w-[40rem] text-left text-sm">
          <caption className="sr-only">Dealers</caption>
          <thead className="border-b border-line text-xs text-ink-3 uppercase">
            <tr>
              <th scope="col" className="p-3">
                Dealer
              </th>
              <th scope="col" className="p-3">
                City / PIN
              </th>
              <th scope="col" className="p-3">
                Products
              </th>
              <th scope="col" className="p-3">
                Shown to visitors
              </th>
              {canManage && (
                <th scope="col" className="p-3">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {items.length === 0 && (
              <tr>
                <td colSpan={5} className="p-6 text-center text-ink-2">
                  No dealers yet.
                </td>
              </tr>
            )}
            {items.map((d) => (
              <tr key={d.id}>
                <td className="p-3">
                  <div className="font-medium text-ink">{d.name}</div>
                  <div className="text-xs text-ink-3">{d.address}</div>
                </td>
                <td className="p-3 text-ink-2">
                  {d.city}
                  {d.pinCode ? ` · ${d.pinCode}` : ''}
                </td>
                <td className="p-3 text-ink-2">{d.products.join(', ') || '—'}</td>
                <td className="p-3">{d.approved ? 'Yes' : 'No (not approved)'}</td>
                {canManage && (
                  <td className="p-3 whitespace-nowrap">
                    <button
                      type="button"
                      className="text-blue"
                      aria-label={`${d.approved ? 'Hide' : 'Approve'} ${d.name}`}
                      onClick={() =>
                        void quick(
                          d,
                          { approved: !d.approved },
                          d.approved ? `${d.name} is hidden.` : `${d.name} is approved.`,
                        )
                      }
                    >
                      {d.approved ? 'Hide' : 'Approve'}
                    </button>
                    <button
                      type="button"
                      className="ml-3 text-blue"
                      aria-label={`Edit ${d.name}`}
                      onClick={() => {
                        setEditing(d.id);
                        setForm({
                          name: d.name,
                          address: d.address,
                          city: d.city,
                          pinCode: d.pinCode ?? '',
                          phone: d.phone ?? '',
                          products: d.products.join(', '),
                          approved: d.approved,
                          updatedOn: d.sourceUpdatedAt ? d.sourceUpdatedAt.slice(0, 10) : '',
                        });
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="ml-3 text-danger"
                      aria-label={`Delete ${d.name}`}
                      onClick={async () => {
                        if (!window.confirm(`Delete ${d.name}?`)) return;
                        try {
                          await api(`/dealers/${d.id}`, { method: 'DELETE' });
                          setMsg({ tone: 'success', text: `${d.name} deleted.` });
                          await load();
                        } catch (err) {
                          setMsg({
                            tone: 'error',
                            text: err instanceof ApiError ? err.message : 'Could not delete.',
                          });
                        }
                      }}
                    >
                      Delete
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
