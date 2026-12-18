'use client';
import { useEffect, useState } from 'react';
import { DEMO_FILES } from '@/content/demo';

const STAGES = ['queued', 'scanning', 'extracting', 'indexing', 'ready'] as const;
type Stage = (typeof STAGES)[number];
const tone: Record<Stage, string> = {
  queued: 'bg-bg-soft text-ink-3',
  scanning: 'bg-blue-soft text-blue',
  extracting: 'bg-blue-soft text-blue',
  indexing: 'bg-violet-soft text-violet',
  ready: 'bg-success/10 text-success',
};

export function KnowledgeDemo() {
  const [stages, setStages] = useState<Stage[]>(DEMO_FILES.map(() => 'queued'));
  const [running, setRunning] = useState(false);
  const done = stages.every((s) => s === 'ready');

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      setStages((prev) => {
        const next = prev.map((s, i) => {
          const idx = STAGES.indexOf(s);
          // Stagger files so the pipeline is visible.
          return idx < STAGES.length - 1 && Math.random() > 0.25 + i * 0.1 ? STAGES[idx + 1]! : s;
        });
        if (next.every((s) => s === 'ready')) setRunning(false);
        return next;
      });
    }, 450);
    return () => clearInterval(t);
  }, [running]);

  const chunks = DEMO_FILES.reduce((n, f, i) => n + (stages[i] === 'ready' ? f.chunks : 0), 0);
  return (
    <div>
      <ul className="divide-y divide-line rounded-xl border border-line">
        {DEMO_FILES.map((f, i) => (
          <li key={f.name} className="flex items-center gap-3 px-4 py-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-bg-soft font-mono text-[10px] font-semibold text-ink-2">
              {f.kind.split(' ')[0]}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">{f.name}</p>
              <p className="text-xs text-ink-3">
                {f.kind} · {f.size}
              </p>
            </div>
            <span className={`badge ${tone[stages[i]!]}`} aria-live="polite">
              {stages[i]}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-3" aria-live="polite">
          {done
            ? `Index published: ${chunks} passages searchable. Only complete indexes go live.`
            : running
              ? 'Scanning for malware, extracting text, indexing…'
              : 'Files wait in quarantine until scanned.'}
        </p>
        <button
          type="button"
          className="btn-primary"
          onClick={() => {
            setStages(DEMO_FILES.map(() => 'queued'));
            setRunning(true);
          }}
          disabled={running}
        >
          {done ? 'Run again' : running ? 'Processing…' : 'Process files'}
        </button>
      </div>
    </div>
  );
}
