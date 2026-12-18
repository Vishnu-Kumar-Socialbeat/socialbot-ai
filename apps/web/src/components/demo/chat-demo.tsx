'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { INDUSTRIES, type Industry } from '@/content/demo';
import { AiBubble, Typing, VisitorBubble } from './bubbles';
import { demoReply, type DemoReply } from './engine';

type Msg = { from: 'visitor'; text: string } | { from: 'ai'; reply: DemoReply };

export function ChatDemo() {
  const inputId = useId();
  const [industry, setIndustry] = useState<Industry>('dairy');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const ind = INDUSTRIES[industry];

  const pickIndustry = (i: Industry) => {
    setIndustry(i);
    setMsgs([]);
  };
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' });
  }, [msgs, typing]);

  const ask = (q: string) => {
    const question = q.trim().slice(0, 300);
    if (!question || typing) return;
    setMsgs((m) => [...m, { from: 'visitor', text: question }]);
    setText('');
    setTyping(true);
    setTimeout(() => {
      setMsgs((m) => [...m, { from: 'ai', reply: demoReply(industry, question) }]);
      setTyping(false);
    }, 700);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
      <div>
        <p className="label">Choose a demo business</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Demo business">
          {Object.values(INDUSTRIES).map((i) => (
            <button
              key={i.id}
              type="button"
              role="radio"
              aria-checked={industry === i.id}
              onClick={() => pickIndustry(i.id)}
              className={`rounded-full border px-3.5 py-1.5 text-sm font-medium ${industry === i.id ? 'border-blue bg-blue-soft text-blue' : 'border-line text-ink-2 hover:text-ink'}`}
            >
              {i.label}
            </button>
          ))}
        </div>
        <div className="mt-5 rounded-xl border border-line bg-bg-soft p-4 text-sm">
          <p className="font-medium text-ink">Page context the assistant sees</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-ink-2">
            <dt className="text-ink-3">URL</dt>
            <dd className="truncate font-mono text-xs leading-5">{ind.page.url}</dd>
            <dt className="text-ink-3">Title</dt>
            <dd>{ind.page.title}</dd>
          </dl>
          <p className="mt-3 text-ink-3">
            Approved sources: {ind.knowledge.map((k) => k.title).join(', ')}
            {ind.dealers ? ', dealer directory' : ''}.
          </p>
        </div>
        <p className="mt-4 text-sm text-ink-3">
          Try one of the suggestions, or ask something that isn’t in the sources to see the assistant decline
          and offer a human.
        </p>
      </div>
      <div className="card flex h-[440px] flex-col overflow-hidden shadow-panel">
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <span className="grid size-7 place-items-center rounded-full bg-[linear-gradient(135deg,#2563EB,#7C3AED)] text-xs font-bold text-white">
            {ind.brand[0]}
          </span>
          <div className="leading-tight">
            <p className="text-sm font-semibold text-ink">{ind.brand}</p>
            <p className="text-[11px] text-ink-3">Demo · answers only from approved sources</p>
          </div>
        </div>
        <div
          ref={log}
          className="flex flex-1 flex-col gap-3 overflow-y-auto p-4"
          role="log"
          aria-live="polite"
          aria-label="Demo conversation"
        >
          <AiBubble>{ind.proactive}</AiBubble>
          {msgs.map((m, i) =>
            m.from === 'visitor' ? (
              <VisitorBubble key={i}>{m.text}</VisitorBubble>
            ) : (
              <AiBubble
                key={i}
                citation={m.reply.citation ?? (m.reply.dealers ? 'Approved dealer directory' : undefined)}
              >
                {m.reply.text}
                {m.reply.dealers && (
                  <ul className="mt-2 space-y-1.5">
                    {m.reply.dealers.map((d) => (
                      <li key={d.name} className="rounded-lg bg-bg px-2.5 py-1.5 text-xs">
                        <span className="font-semibold text-ink">{d.name}</span> · {d.area} ·{' '}
                        <span className="text-ink-3">{d.updated}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </AiBubble>
            ),
          )}
          {typing && <Typing />}
        </div>
        {msgs.length === 0 && (
          <div className="flex flex-wrap gap-2 px-4 pb-2">
            {ind.suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => ask(s)}
                className="rounded-full border border-line px-3 py-1.5 text-left text-xs text-ink-2 hover:border-blue hover:text-blue"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        <form
          className="flex gap-2 border-t border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            ask(text);
          }}
        >
          <label htmlFor={inputId} className="sr-only">
            Your question
          </label>
          <input
            id={inputId}
            className="input"
            placeholder="Ask a question…"
            value={text}
            maxLength={300}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
          />
          <button type="submit" className="btn-primary px-4" disabled={!text.trim() || typing}>
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
