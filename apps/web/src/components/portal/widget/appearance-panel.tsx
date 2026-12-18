'use client';
import { useId, useState, type FormEvent } from 'react';
import type { BotAppearance } from '@socialbot/contracts';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { contrastRatio } from '@/lib/color';

const COLOR_FIELDS: { key: keyof BotAppearance['colors']; label: string }[] = [
  { key: 'primary', label: 'Brand colour' },
  { key: 'primaryText', label: 'Text on brand colour' },
  { key: 'background', label: 'Chat background' },
  { key: 'text', label: 'Chat text' },
  { key: 'botBubble', label: 'Assistant bubble' },
  { key: 'botBubbleText', label: 'Assistant bubble text' },
];
const PAIRS: [keyof BotAppearance['colors'], keyof BotAppearance['colors'], string][] = [
  ['primary', 'primaryText', 'Text on the brand colour'],
  ['background', 'text', 'Chat text'],
  ['botBubble', 'botBubbleText', 'Assistant bubble text'],
];
const FONTS: Record<BotAppearance['fontFamily'], string> = {
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  inter: 'Inter, system-ui, sans-serif',
  'noto-sans': '"Noto Sans", "Noto Sans Tamil", "Noto Sans Devanagari", system-ui, sans-serif',
  serif: 'Georgia, "Noto Serif", serif',
};
const DEVICES = { desktop: 380, tablet: 340, mobile: 300 } as const;

export function AppearancePanel({
  botId,
  initial,
  editable,
  onSaved,
}: {
  botId: string;
  initial: BotAppearance;
  editable: boolean;
  onSaved: () => void;
}) {
  const [a, setA] = useState<BotAppearance>(initial);
  const [saved, setSaved] = useState<BotAppearance>(initial);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [device, setDevice] = useState<keyof typeof DEVICES>('desktop');
  const [dark, setDark] = useState(false);
  const dirty = JSON.stringify(a) !== JSON.stringify(saved);
  const set = <K extends keyof BotAppearance>(k: K, v: BotAppearance[K]) => setA((x) => ({ ...x, [k]: v }));
  const setColor = (k: keyof BotAppearance['colors'], v: string) =>
    setA((x) => ({ ...x, colors: { ...x.colors, [k]: v } }));
  const warnings = PAIRS.filter(([bg, fg]) => {
    const okHex = /^#[0-9a-f]{6}$/i;
    return (
      okHex.test(a.colors[bg]) && okHex.test(a.colors[fg]) && contrastRatio(a.colors[bg], a.colors[fg]) < 4.5
    );
  });

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ config: { appearance: BotAppearance } }>(`/bots/${botId}/draft`, {
        method: 'PATCH',
        body: { appearance: a },
      });
      setA(r.config.appearance);
      setSaved(r.config.appearance);
      setMsg({ tone: 'success', text: 'Draft saved. Publish to show it on your website.' });
      onSaved();
    } catch (err) {
      setMsg({
        tone: 'error',
        text:
          err instanceof ApiError
            ? err.details?.map((d) => d.message).join(' ') || err.message
            : 'Could not save the draft.',
      });
    } finally {
      setBusy(false);
    }
  }

  const p = dark
    ? { ...a.colors, background: '#111827', text: '#f9fafb', botBubble: '#1f2937', botBubbleText: '#f9fafb' }
    : a.colors;

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_420px]">
      <form onSubmit={save} className="min-w-0 space-y-6" aria-describedby="appearance-help">
        <p id="appearance-help" className="text-sm text-ink-3">
          Changes are saved to a draft. Installed websites keep showing the live version until you publish.
        </p>
        <fieldset disabled={!editable} className="min-w-0 grid gap-4 sm:grid-cols-2">
          <legend className="sr-only">Text</legend>
          <Field
            label="Name shown in the chat"
            required
            maxLength={40}
            value={a.displayName}
            onChange={(e) => set('displayName', e.target.value)}
          />
          <Field
            label="Launcher button text"
            maxLength={30}
            value={a.launcherLabel}
            onChange={(e) => set('launcherLabel', e.target.value)}
            hint="Leave empty for an icon-only button."
          />
          <div className="sm:col-span-2">
            <TextArea
              label="Welcome message"
              max={300}
              value={a.welcome}
              onChange={(v) => set('welcome', v)}
            />
          </div>
          <div className="sm:col-span-2">
            <Field
              label="AI disclosure"
              required
              maxLength={120}
              value={a.aiDisclosure}
              onChange={(e) => set('aiDisclosure', e.target.value)}
              hint="Shown under the name so visitors know they are chatting with AI."
            />
          </div>
        </fieldset>

        <fieldset disabled={!editable} className="min-w-0 space-y-3">
          <legend className="text-sm font-semibold text-ink">Colours</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            {COLOR_FIELDS.map((c) => (
              <ColorField
                key={c.key}
                label={c.label}
                value={a.colors[c.key]}
                onChange={(v) => setColor(c.key, v)}
              />
            ))}
          </div>
          {warnings.length > 0 && (
            <Alert tone="info">
              Low contrast: {warnings.map((w) => w[2]).join(', ')} may be hard to read (below WCAG AA 4.5:1).
              The widget switches the text on the brand colour to black or white automatically; other pairs
              are shown as you set them.
            </Alert>
          )}
        </fieldset>

        <fieldset disabled={!editable} className="min-w-0 grid gap-4 sm:grid-cols-2">
          <legend className="sr-only">Layout and type</legend>
          <Select
            label="Theme"
            value={a.theme}
            onChange={(v) => set('theme', v as BotAppearance['theme'])}
            options={{ light: 'Light', dark: 'Dark', auto: "Auto (follows the visitor's device)" }}
          />
          <Select
            label="Position"
            value={a.position}
            onChange={(v) => set('position', v as BotAppearance['position'])}
            options={{ right: 'Bottom right', left: 'Bottom left' }}
          />
          <Select
            label="Font"
            value={a.fontFamily}
            onChange={(v) => set('fontFamily', v as BotAppearance['fontFamily'])}
            options={{
              system: "Visitor's system font",
              inter: 'Inter',
              'noto-sans': 'Noto Sans (Tamil, Hindi ready)',
              serif: 'Serif',
            }}
          />
          <Range
            label="Text size"
            min={13}
            max={18}
            unit="px"
            value={a.fontSize}
            onChange={(v) => set('fontSize', v)}
          />
          <Range
            label="Corner radius"
            min={0}
            max={24}
            unit="px"
            value={a.radius}
            onChange={(v) => set('radius', v)}
          />
        </fieldset>

        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        {editable && (
          <div className="flex gap-2">
            <button className="btn-primary" disabled={busy || !dirty}>
              {busy ? 'Saving…' : 'Save draft'}
            </button>
            <button type="button" className="btn-ghost" disabled={busy || !dirty} onClick={() => setA(saved)}>
              Discard changes
            </button>
          </div>
        )}
      </form>

      <section aria-label="Preview" className="lg:sticky lg:top-6 lg:self-start">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">Preview</h2>
          <div className="flex gap-1" role="group" aria-label="Preview device">
            {(Object.keys(DEVICES) as (keyof typeof DEVICES)[]).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={device === d}
                onClick={() => setDevice(d)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium capitalize ${device === d ? 'bg-blue-soft text-blue' : 'text-ink-2 hover:bg-bg-soft'}`}
              >
                {d}
              </button>
            ))}
            {a.theme !== 'light' && (
              <button
                type="button"
                aria-pressed={dark}
                onClick={() => setDark((x) => !x)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${dark ? 'bg-blue-soft text-blue' : 'text-ink-2 hover:bg-bg-soft'}`}
              >
                Dark
              </button>
            )}
          </div>
        </div>
        <div className="rounded-2xl border border-line bg-bg-soft p-4">
          <div
            className={`flex flex-col overflow-hidden shadow-xl ${a.position === 'left' ? 'mr-auto' : 'ml-auto'}`}
            style={{
              width: DEVICES[device],
              maxWidth: '100%',
              height: 460,
              borderRadius: Math.min(a.radius + 4, 28),
              background: p.background,
              color: p.text,
              fontFamily: FONTS[a.fontFamily],
              fontSize: a.fontSize,
            }}
            aria-hidden="true"
          >
            <div
              style={{
                background: p.primary,
                color:
                  contrastRatio(p.primary, p.primaryText) < 4.5
                    ? contrastRatio(p.primary, '#ffffff') >= contrastRatio(p.primary, '#000000')
                      ? '#fff'
                      : '#000'
                    : p.primaryText,
              }}
              className="px-4 py-3"
            >
              <div className="font-semibold">{a.displayName || 'Assistant'}</div>
              <div className="text-[0.78em] opacity-90">{a.aiDisclosure}</div>
            </div>
            <div className="flex flex-1 flex-col gap-2 overflow-hidden p-4">
              <Bubble bg={p.botBubble} fg={p.botBubbleText} r={a.radius}>
                {a.welcome}
              </Bubble>
              <Bubble bg={p.primary} fg={p.primaryText} r={a.radius} mine>
                When do you deliver?
              </Bubble>
              <Bubble bg={p.botBubble} fg={p.botBubbleText} r={a.radius}>
                Sample answer from your content. [1]
              </Bubble>
            </div>
            <div
              className="border-t px-3 py-2 text-[0.9em] opacity-60"
              style={{ borderColor: `${p.text}22` }}
            >
              Type your message
            </div>
          </div>
          <div className={`mt-3 flex ${a.position === 'left' ? 'justify-start' : 'justify-end'}`}>
            <span
              className="inline-flex min-h-10 items-center rounded-full px-4 text-sm font-semibold shadow"
              style={{ background: a.colors.primary, color: a.colors.primaryText }}
            >
              {a.launcherLabel || '💬'}
            </span>
          </div>
        </div>
        <p className="mt-2 text-xs text-ink-3">Preview of your draft. Sample messages are illustrative.</p>
      </section>
    </div>
  );
}

function Bubble({
  bg,
  fg,
  r,
  mine,
  children,
}: {
  bg: string;
  fg: string;
  r: number;
  mine?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`max-w-[85%] px-3 py-2 ${mine ? 'self-end' : 'self-start'}`}
      style={{ background: bg, color: fg, borderRadius: r }}
    >
      {children}
    </div>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const id = useId();
  const valid = /^#[0-9a-f]{6}$/i.test(value);
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={valid ? value : '#000000'}
          onChange={(e) => onChange(e.target.value)}
          className="h-11 w-12 cursor-pointer rounded-lg border border-line bg-bg p-1"
        />
        <input
          id={id}
          className={`input font-mono ${valid ? '' : 'border-danger'}`}
          value={value}
          maxLength={7}
          onChange={(e) => onChange(e.target.value.trim())}
          aria-invalid={!valid || undefined}
        />
      </div>
    </div>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Record<string, string>;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </div>
  );
}

function Range({
  label,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}: {value}
        {unit}
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-blue"
      />
    </div>
  );
}

function TextArea({
  label,
  value,
  max,
  onChange,
}: {
  label: string;
  value: string;
  max: number;
  onChange: (v: string) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <textarea
        id={id}
        className="input min-h-20 py-2"
        maxLength={max}
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
