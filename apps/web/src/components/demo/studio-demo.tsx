'use client';
import { useId, useState } from 'react';

function contrast(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  return 1.05 / (L + 0.05); // vs white text
}

export function StudioDemo() {
  const ids = { name: useId(), color: useId(), welcome: useId() };
  const [name, setName] = useState('Meadow Assistant');
  const [color, setColor] = useState('#2563EB');
  const [welcome, setWelcome] = useState('Hi! Ask me about products, stores or delivery.');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [position, setPosition] = useState<'right' | 'left'>('right');
  const [radius, setRadius] = useState(16);
  const ratio = contrast(color);
  const dark = theme === 'dark';

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
      <form className="space-y-4" onSubmit={(e) => e.preventDefault()} aria-label="Widget appearance">
        <div>
          <label className="label" htmlFor={ids.name}>
            Assistant name
          </label>
          <input
            id={ids.name}
            className="input"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor={ids.welcome}>
            Welcome message
          </label>
          <input
            id={ids.welcome}
            className="input"
            value={welcome}
            maxLength={120}
            onChange={(e) => setWelcome(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor={ids.color}>
              Brand colour
            </label>
            <div className="flex items-center gap-2">
              <input
                id={ids.color}
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-11 w-14 cursor-pointer rounded-lg border border-line bg-bg p-1"
              />
              <span className="font-mono text-sm text-ink-2">{color.toUpperCase()}</span>
            </div>
            {ratio < 4.5 && (
              <p className="mt-1 text-xs text-warn" role="status">
                White text on this colour is {ratio.toFixed(1)}:1. Aim for 4.5:1.
              </p>
            )}
          </div>
          <div>
            <span className="label">Corner radius</span>
            <input
              type="range"
              min={4}
              max={24}
              value={radius}
              onChange={(e) => setRadius(Number(e.target.value))}
              className="w-full accent-[var(--blue)]"
              aria-label="Corner radius"
            />
          </div>
        </div>
        <fieldset className="grid grid-cols-2 gap-4">
          <div>
            <legend className="label">Theme</legend>
            <div className="flex gap-2">
              {(['light', 'dark'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={theme === t}
                  onClick={() => setTheme(t)}
                  className={`btn flex-1 border ${theme === t ? 'border-blue bg-blue-soft text-blue' : 'border-line text-ink-2'}`}
                >
                  {t[0]!.toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="label">Position</span>
            <div className="flex gap-2">
              {(['left', 'right'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={position === p}
                  onClick={() => setPosition(p)}
                  className={`btn flex-1 border ${position === p ? 'border-blue bg-blue-soft text-blue' : 'border-line text-ink-2'}`}
                >
                  {p[0]!.toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </fieldset>
        <p className="text-xs text-ink-3">
          In the product, changes are saved as a draft, previewed on desktop, tablet and mobile, then
          published or rolled back without reinstalling.
        </p>
      </form>
      <div
        className="relative min-h-[360px] overflow-hidden rounded-2xl border border-line bg-bg-soft p-4"
        aria-label="Live preview"
        role="region"
      >
        <div
          className={`absolute bottom-4 flex w-[min(300px,calc(100%-2rem))] flex-col overflow-hidden shadow-panel ${position === 'right' ? 'right-4' : 'left-4'}`}
          style={{ borderRadius: radius, background: dark ? '#0B1020' : '#fff' }}
        >
          <div className="flex items-center gap-2 px-4 py-3 text-white" style={{ background: color }}>
            <span className="grid size-7 place-items-center rounded-full bg-white/20 text-xs font-bold">
              {name.trim()[0]?.toUpperCase() ?? 'A'}
            </span>
            <p className="truncate text-sm font-semibold">{name || 'Assistant'}</p>
          </div>
          <div className="space-y-2 p-3">
            <p
              className="w-fit max-w-[90%] px-3 py-2 text-sm"
              style={{
                borderRadius: radius * 0.75,
                background: dark ? '#1d2440' : '#F3F4F8',
                color: dark ? '#F4F6FB' : '#0B1020',
              }}
            >
              {welcome || ' '}
            </p>
            <p
              className="ml-auto w-fit max-w-[80%] px-3 py-2 text-sm text-white"
              style={{ borderRadius: radius * 0.75, background: color }}
            >
              Do you deliver on Sundays?
            </p>
          </div>
          <div
            className="m-3 mt-0 flex items-center rounded-full border px-3 py-2 text-xs"
            style={{ borderColor: dark ? '#2b3352' : '#E6E8F0', color: dark ? '#959CB0' : '#636B7E' }}
          >
            Type a message…
          </div>
        </div>
      </div>
    </div>
  );
}
