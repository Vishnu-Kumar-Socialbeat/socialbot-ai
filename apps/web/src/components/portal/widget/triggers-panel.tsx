'use client';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { pickTrigger, type TriggerConditions } from '@socialbot/contracts';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';

interface Rule {
  id: string;
  name: string;
  message: string;
  priority: number;
  cooldownSeconds: number;
  status: 'draft' | 'published' | 'disabled';
  conditions: TriggerConditions;
}
type Draft = Omit<Rule, 'id'> & { id?: string };

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const STATUS_LABEL: Record<Rule['status'], string> = { draft: 'Draft', published: 'Live', disabled: 'Off' };
const empty = (): Draft => ({
  name: '',
  message: '',
  priority: 100,
  cooldownSeconds: 86400,
  status: 'draft',
  conditions: { pages: [], delaySeconds: 10, scrollPercent: 0, minPagesViewed: 1, businessHours: null },
});

export function TriggersPanel({ botId, editable }: { botId: string; editable: boolean }) {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api<Rule[]>(`/bots/${botId}/triggers`)
      .then((r) => live && setRules(r))
      .catch((e) => live && setErr(e instanceof ApiError ? e.message : 'Could not load rules.'));
    return () => {
      live = false;
    };
  }, [botId]);

  async function setStatus(r: Rule, status: Rule['status']) {
    setErr(null);
    try {
      const { id, ...rest } = r;
      const u = await api<Rule>(`/bots/${botId}/triggers/${id}`, {
        method: 'PUT',
        body: { ...rest, status },
      });
      setRules((x) => x?.map((y) => (y.id === id ? u : y)) ?? null);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not update the rule.');
    }
  }

  async function remove(r: Rule) {
    if (!window.confirm(`Delete "${r.name}"?`)) return;
    try {
      await api(`/bots/${botId}/triggers/${r.id}`, { method: 'DELETE' });
      setRules((x) => x?.filter((y) => y.id !== r.id) ?? null);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not delete the rule.');
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <p className="text-sm text-ink-3">
        Show a short message above the chat button when a visitor matches a rule. At most one message every 5
        minutes, a dismissed message respects its cooldown, and nothing is sent to us until the visitor starts
        a chat.
      </p>
      {err && <Alert>{err}</Alert>}
      {edit ? (
        <RuleForm
          botId={botId}
          initial={edit}
          onCancel={() => setEdit(null)}
          onSaved={(r) => {
            setRules((x) =>
              x?.some((y) => y.id === r.id) ? x.map((y) => (y.id === r.id ? r : y)) : [...(x ?? []), r],
            );
            setEdit(null);
          }}
        />
      ) : (
        editable && (
          <button className="btn-primary" onClick={() => setEdit(empty())}>
            New proactive message
          </button>
        )
      )}
      {rules === null ? (
        <p className="text-ink-3">Loading…</p>
      ) : rules.length === 0 ? (
        <p className="text-ink-3">No proactive messages yet.</p>
      ) : (
        <ul className="space-y-3">
          {rules.map((r) => (
            <li key={r.id} className="card flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="font-semibold text-ink">
                  {r.name}{' '}
                  <span
                    className={`badge ml-1 ${r.status === 'published' ? 'bg-success/15 text-ink' : 'bg-bg-soft text-ink-2'}`}
                  >
                    {STATUS_LABEL[r.status]}
                  </span>
                </p>
                <p className="mt-1 text-sm text-ink-2">“{r.message}”</p>
                <p className="mt-1 text-xs text-ink-3">{describe(r)}</p>
              </div>
              {editable && (
                <div className="flex flex-wrap gap-1">
                  {r.status !== 'published' ? (
                    <button
                      className="btn-secondary min-h-9 px-3 text-sm"
                      onClick={() => setStatus(r, 'published')}
                    >
                      Turn on
                    </button>
                  ) : (
                    <button
                      className="btn-secondary min-h-9 px-3 text-sm"
                      onClick={() => setStatus(r, 'disabled')}
                    >
                      Turn off
                    </button>
                  )}
                  <button className="btn-ghost min-h-9 px-3 text-sm" onClick={() => setEdit(r)}>
                    Edit
                  </button>
                  <button className="btn-ghost min-h-9 px-3 text-sm" onClick={() => remove(r)}>
                    Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {rules && rules.length > 0 && <TestTool rules={rules} />}
    </div>
  );
}

function describe(r: Rule) {
  const c = r.conditions;
  const parts = [
    c.pages.length
      ? `Pages: ${c.pages.map((p) => (p.match === 'prefix' ? `${p.path}*` : p.path)).join(', ')}`
      : 'Any page',
    `after ${c.delaySeconds}s`,
  ];
  if (c.scrollPercent) parts.push(`${c.scrollPercent}% scrolled`);
  if (c.minPagesViewed > 1) parts.push(`${c.minPagesViewed}+ pages viewed`);
  if (c.businessHours)
    parts.push(
      `${c.businessHours.days.map((d) => DAYS[d]).join('/')} ${c.businessHours.start}–${c.businessHours.end} (${c.businessHours.timezone})`,
    );
  parts.push(`priority ${r.priority}`, `cooldown ${Math.round(r.cooldownSeconds / 3600)}h`);
  return parts.join(' · ');
}

function RuleForm({
  botId,
  initial,
  onCancel,
  onSaved,
}: {
  botId: string;
  initial: Draft;
  onCancel: () => void;
  onSaved: (r: Rule) => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [pages, setPages] = useState(
    initial.conditions.pages.map((p) => (p.match === 'prefix' ? `${p.path}*` : p.path)).join('\n'),
  );
  const [errors, setErrors] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const c = d.conditions;
  const setC = (patch: Partial<TriggerConditions>) =>
    setD((x) => ({ ...x, conditions: { ...x.conditions, ...patch } }));
  const bh = c.businessHours;

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors(null);
    const body = {
      ...d,
      id: undefined,
      conditions: {
        ...c,
        pages: pages
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) =>
            l.endsWith('*') ? { match: 'prefix', path: l.slice(0, -1) || '/' } : { match: 'exact', path: l },
          ),
      },
    };
    try {
      const r = d.id
        ? await api<Rule>(`/bots/${botId}/triggers/${d.id}`, { method: 'PUT', body })
        : await api<Rule>(`/bots/${botId}/triggers`, { body });
      onSaved(r);
    } catch (e) {
      setErrors(
        e instanceof ApiError ? e.details.map((x) => x.message).join(' ') || e.message : 'Could not save.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={save}
      className="card space-y-4 p-4"
      aria-label={d.id ? 'Edit proactive message' : 'New proactive message'}
    >
      <Field
        label="Name (only you see this)"
        required
        minLength={2}
        maxLength={80}
        value={d.name}
        onChange={(e) => setD({ ...d, name: e.target.value })}
      />
      <Field
        label="Message shown to visitors"
        required
        minLength={2}
        maxLength={200}
        value={d.message}
        onChange={(e) => setD({ ...d, message: e.target.value })}
      />
      <Area
        label="Pages (one per line, end with * for “starts with”)"
        value={pages}
        onChange={setPages}
        hint="Example: /products/* or /pricing. Leave empty for every page."
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Delay (seconds)"
          required
          type="number"
          min={0}
          max={600}
          value={c.delaySeconds}
          onChange={(e) => setC({ delaySeconds: Number(e.target.value) })}
        />
        <Field
          label="Scrolled at least (%)"
          required
          type="number"
          min={0}
          max={100}
          value={c.scrollPercent}
          onChange={(e) => setC({ scrollPercent: Number(e.target.value) })}
        />
        <Field
          label="Pages viewed at least"
          required
          type="number"
          min={1}
          max={20}
          value={c.minPagesViewed}
          onChange={(e) => setC({ minPagesViewed: Number(e.target.value) })}
        />
        <Field
          label="Priority (higher wins)"
          required
          type="number"
          min={1}
          max={1000}
          value={d.priority}
          onChange={(e) => setD({ ...d, priority: Number(e.target.value) })}
        />
        <Field
          label="Cooldown (hours)"
          required
          type="number"
          min={1}
          max={720}
          value={Math.round(d.cooldownSeconds / 3600)}
          onChange={(e) => setD({ ...d, cooldownSeconds: Number(e.target.value) * 3600 })}
        />
      </div>
      <fieldset className="min-w-0 space-y-3">
        <legend className="text-sm font-medium text-ink">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={!!bh}
              onChange={(e) =>
                setC({
                  businessHours: e.target.checked
                    ? { timezone: 'Asia/Kolkata', days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }
                    : null,
                })
              }
            />
            Only during business hours
          </label>
        </legend>
        {bh && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Days">
              {DAYS.map((name, i) => (
                <label key={name} className="inline-flex items-center gap-1 text-sm">
                  <input
                    type="checkbox"
                    checked={bh.days.includes(i)}
                    onChange={(e) =>
                      setC({
                        businessHours: {
                          ...bh,
                          days: e.target.checked ? [...bh.days, i].sort() : bh.days.filter((x) => x !== i),
                        },
                      })
                    }
                  />
                  {name}
                </label>
              ))}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                label="From"
                required
                type="time"
                value={bh.start}
                onChange={(e) => setC({ businessHours: { ...bh, start: e.target.value } })}
              />
              <Field
                label="Until"
                required
                type="time"
                value={bh.end}
                onChange={(e) => setC({ businessHours: { ...bh, end: e.target.value } })}
              />
              <Field
                label="Time zone"
                required
                value={bh.timezone}
                onChange={(e) => setC({ businessHours: { ...bh, timezone: e.target.value } })}
              />
            </div>
          </div>
        )}
      </fieldset>
      {errors && <Alert>{errors}</Alert>}
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="text-xs text-ink-3">
        New rules start as drafts. Turn a rule on to show it on your website.
      </p>
    </form>
  );
}

function Area({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <textarea
        id={id}
        className="input min-h-20 py-2 font-mono text-sm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={`${id}-h`}
      />
      <p id={`${id}-h`} className="mt-1 text-xs text-ink-3">
        {hint}
      </p>
    </div>
  );
}

/** Runs the same rule engine the widget uses, against a hypothetical visit. Includes draft rules. */
function TestTool({ rules }: { rules: Rule[] }) {
  const [path, setPath] = useState('/');
  const [seconds, setSeconds] = useState(30);
  const [scroll, setScroll] = useState(50);
  const [pagesViewed, setPagesViewed] = useState(1);
  const hit = pickTrigger(
    rules.filter((r) => r.status !== 'disabled'),
    {
      path,
      secondsOnPage: seconds,
      scrollPercent: scroll,
      pagesViewed,
      now: new Date(),
      lastShown: {},
      lastAnyPrompt: null,
    },
  );
  return (
    <section className="card space-y-3 p-4" aria-labelledby="ttest">
      <h3 id="ttest" className="text-sm font-semibold text-ink">
        Test a visit
      </h3>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Page path" required value={path} onChange={(e) => setPath(e.target.value || '/')} />
        <Field
          label="Seconds on page"
          required
          type="number"
          min={0}
          value={seconds}
          onChange={(e) => setSeconds(Number(e.target.value))}
        />
        <Field
          label="Scrolled (%)"
          required
          type="number"
          min={0}
          max={100}
          value={scroll}
          onChange={(e) => setScroll(Number(e.target.value))}
        />
        <Field
          label="Pages viewed"
          required
          type="number"
          min={1}
          value={pagesViewed}
          onChange={(e) => setPagesViewed(Number(e.target.value))}
        />
      </div>
      <p className="text-sm text-ink-2" role="status">
        {hit ? (
          <>
            Shows <strong>{rules.find((r) => r.id === hit.id)?.name}</strong>: “{hit.message}”
            {rules.find((r) => r.id === hit.id)?.status === 'draft' ? ' (draft, not live yet)' : ''}
          </>
        ) : (
          'No message would show for this visit right now.'
        )}
      </p>
    </section>
  );
}
