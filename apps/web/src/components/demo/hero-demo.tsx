'use client';
import { useEffect, useState } from 'react';
import { AiBubble, Typing, VisitorBubble } from './bubbles';
import { useReducedMotion } from './use-reduced-motion';

const LAST = 8;

/** Looping product sequence: page → proactive prompt → grounded answer → consented callback → lead. Fictional data. */
export function HeroDemo() {
  const reduced = useReducedMotion();
  const [step, setStep] = useState(0);
  const [userPaused, setUserPaused] = useState(false);
  const [hovering, setHovering] = useState(false);
  const paused = userPaused || hovering;
  const shown = reduced ? LAST : step;

  useEffect(() => {
    if (reduced || paused) return;
    const t = setTimeout(() => setStep((s) => (s >= LAST + 2 ? 0 : s + 1)), step === 0 ? 900 : 1500);
    return () => clearTimeout(t);
  }, [step, paused, reduced]);

  return (
    <div className="relative" onMouseEnter={() => setHovering(true)} onMouseLeave={() => setHovering(false)}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-8 -z-10 rounded-[40px] bg-[radial-gradient(60%_60%_at_70%_30%,rgb(124_58_237/0.14),transparent),radial-gradient(50%_50%_at_20%_80%,rgb(37_99_235/0.14),transparent)]"
      />
      {/* Browser frame */}
      <div
        className="card overflow-hidden shadow-panel"
        role="img"
        aria-label="Animated demo: a visitor on a product page asks where to buy milk, the AI lists approved stores with a source, the visitor requests a callback, and a scored lead appears in the dashboard."
      >
        <div className="flex items-center gap-2 border-b border-line bg-bg-soft px-4 py-2.5">
          <span className="size-2.5 rounded-full bg-[#ff5f57]" />
          <span className="size-2.5 rounded-full bg-[#febc2e]" />
          <span className="size-2.5 rounded-full bg-[#28c840]" />
          <span className="ml-3 truncate rounded-md bg-bg px-3 py-1 font-mono text-[11px] text-ink-3">
            meadowfresh.example/products/toned-milk
          </span>
        </div>
        <div className="relative grid min-h-[420px] grid-cols-1 sm:grid-cols-[1fr_300px]">
          {/* Fictional product page */}
          <div className="hidden p-6 sm:block" aria-hidden="true">
            <div className="h-36 rounded-xl bg-[linear-gradient(135deg,#eaf1ff,#f3edff)]" />
            <div className="mt-5 h-4 w-2/3 rounded bg-line" />
            <div className="mt-3 h-3 w-full rounded bg-bg-soft" />
            <div className="mt-2 h-3 w-5/6 rounded bg-bg-soft" />
            <div className="mt-2 h-3 w-4/6 rounded bg-bg-soft" />
            <div className="mt-6 h-10 w-32 rounded-lg bg-ink/90" />
          </div>
          {/* Widget */}
          <div className="flex flex-col border-line sm:border-l">
            <div className="flex items-center gap-2 bg-[#0B1020] px-4 py-3 text-white">
              <span className="grid size-7 place-items-center rounded-full bg-[linear-gradient(135deg,#2563EB,#7C3AED)] text-xs font-bold">
                M
              </span>
              <div className="leading-tight">
                <p className="text-sm font-semibold">Meadow Assistant</p>
                <p className="text-[11px] text-white/70">AI assistant · team online</p>
              </div>
            </div>
            <div className="flex flex-1 flex-col gap-3 overflow-hidden p-3" aria-hidden="true">
              {shown >= 1 && (
                <AiBubble>Looking for Meadowfresh milk near you? I can check stores by PIN code.</AiBubble>
              )}
              {shown >= 2 && <VisitorBubble>Where can I buy toned milk near 600020?</VisitorBubble>}
              {shown === 3 && <Typing />}
              {shown >= 4 && (
                <AiBubble citation="Approved dealer directory">
                  Example Mart, Adyar has it listed (updated 2 days ago). Please call ahead to confirm stock.
                </AiBubble>
              )}
              {shown >= 5 && <VisitorBubble>Can someone call me about a daily subscription?</VisitorBubble>}
              {shown >= 6 && (
                <AiBubble>
                  Sure. I’ll pass your number to the team only for this callback. ✓ Consent noted.
                </AiBubble>
              )}
            </div>
          </div>
        </div>
      </div>
      {/* Lead card */}
      <div
        className={`card absolute -bottom-6 left-2 w-[min(320px,85%)] p-4 shadow-panel transition-all duration-500 sm:-left-6 ${shown >= 7 ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0'}`}
        aria-hidden="true"
      >
        <div className="flex items-center justify-between">
          <span className="badge bg-blue-soft text-blue">New lead · L-1042</span>
          <span className="text-xs font-semibold text-success">Intent 100</span>
        </div>
        <p className="mt-2 text-sm font-semibold text-ink">Priya S. · Chennai 600020</p>
        <p className="mt-1 text-sm leading-snug text-ink-2">
          Wants a daily 2-litre supply in Adyar; asked for a callback about subscriptions.
        </p>
        <div className="mt-3 flex gap-1.5 text-[11px] text-ink-3">
          <span className="rounded-full border border-line px-2 py-0.5">Callback +40</span>
          <span className="rounded-full border border-line px-2 py-0.5">Purchase intent +30</span>
        </div>
      </div>
      {!reduced && (
        <button
          type="button"
          onClick={() => setUserPaused((p) => !p)}
          className="absolute top-2 right-2 z-10 rounded-full border border-line bg-bg/90 px-3 py-1 text-xs font-medium text-ink-2 hover:text-ink"
          aria-label={userPaused ? 'Play demo animation' : 'Pause demo animation'}
        >
          {userPaused ? 'Play' : 'Pause'}
        </button>
      )}
    </div>
  );
}
