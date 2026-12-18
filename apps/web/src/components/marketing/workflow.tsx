'use client';
import { useRef, useState, type KeyboardEvent } from 'react';
import { ChatDemo } from '@/components/demo/chat-demo';
import { HandoffDemo } from '@/components/demo/handoff-demo';
import { InstallDemo } from '@/components/demo/install-demo';
import { KnowledgeDemo } from '@/components/demo/knowledge-demo';
import { LeadsDemo } from '@/components/demo/leads-demo';
import { StudioDemo } from '@/components/demo/studio-demo';

const STEPS = [
  {
    key: 'knowledge',
    title: 'Add your knowledge',
    blurb:
      'Upload PDFs, Word files, Markdown, images and FAQs, or approve pages to crawl. Files are scanned before anything is indexed.',
    Demo: KnowledgeDemo,
  },
  {
    key: 'brand',
    title: 'Match your brand',
    blurb:
      'Set the name, colours, theme, corner radius and launcher position. Contrast warnings keep it readable.',
    Demo: StudioDemo,
  },
  {
    key: 'install',
    title: 'Install once',
    blurb: 'One async script on any site. Later changes publish without touching your code again.',
    Demo: InstallDemo,
  },
  {
    key: 'answer',
    title: 'Answer with sources',
    blurb:
      'The assistant reads the page context, answers only from approved content and says so when it does not know.',
    Demo: ChatDemo,
  },
  {
    key: 'handoff',
    title: 'Hand off to people',
    blurb: 'Your team takes over in the live inbox. The AI stops until the chat is released.',
    Demo: HandoffDemo,
  },
  {
    key: 'leads',
    title: 'Work the leads',
    blurb:
      'Every enquiry lands with the full transcript, a one-line and a detailed summary, an explained score and consent.',
    Demo: LeadsDemo,
  },
];

export function Workflow() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent) => {
    const dir =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const i = e.key === 'Home' ? 0 : STEPS.length - 1;
      setActive(i);
      tabs.current[i]?.focus();
    }
    if (!dir) return;
    e.preventDefault();
    const i = (active + dir + STEPS.length) % STEPS.length;
    setActive(i);
    tabs.current[i]?.focus();
  };
  const step = STEPS[active]!;
  const Demo = step.Demo;
  return (
    <div className="grid gap-8 lg:grid-cols-[320px_1fr]">
      <div
        role="tablist"
        aria-label="How SocialBot AI works"
        aria-orientation="vertical"
        className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0"
        onKeyDown={onKey}
      >
        {STEPS.map((s, i) => (
          <button
            key={s.key}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            role="tab"
            type="button"
            id={`wf-tab-${s.key}`}
            aria-selected={active === i}
            aria-controls={`wf-panel-${s.key}`}
            tabIndex={active === i ? 0 : -1}
            onClick={() => setActive(i)}
            className={`group flex min-w-[220px] shrink-0 items-start gap-3 rounded-2xl border p-4 text-left transition-colors lg:min-w-0 ${active === i ? 'border-blue bg-blue-soft' : 'border-line hover:bg-bg-soft'}`}
          >
            <span
              className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold ${active === i ? 'bg-blue text-white' : 'bg-bg-soft text-ink-2'}`}
            >
              {i + 1}
            </span>
            <span>
              <span className="block font-semibold text-ink">{s.title}</span>
              <span className="mt-0.5 hidden text-sm leading-snug text-ink-3 lg:block">{s.blurb}</span>
            </span>
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`wf-panel-${step.key}`}
        aria-labelledby={`wf-tab-${step.key}`}
        className="card min-w-0 p-5 sm:p-7"
        tabIndex={0}
      >
        <p className="text-sm text-ink-2 lg:hidden">{step.blurb}</p>
        <div className="mb-4 flex items-center justify-between gap-3 lg:mb-6">
          <h3 className="text-xl font-semibold text-ink">
            {active + 1}. {step.title}
          </h3>
          <span className="badge bg-bg-soft text-ink-3">Interactive demo · fictional data</span>
        </div>
        <Demo key={step.key} />
      </div>
    </div>
  );
}
