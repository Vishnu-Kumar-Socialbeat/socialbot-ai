import type { ReactNode } from 'react';

export function VisitorBubble({ children }: { children: ReactNode }) {
  return (
    <div className="anim-rise flex justify-end">
      <p className="max-w-[85%] rounded-2xl rounded-br-md bg-blue px-3.5 py-2 text-sm leading-relaxed text-white">
        {children}
      </p>
    </div>
  );
}

export function AiBubble({
  children,
  citation,
  label = 'AI',
}: {
  children: ReactNode;
  citation?: string;
  label?: string;
}) {
  return (
    <div className="anim-rise flex flex-col items-start gap-1">
      <span className="badge-ai">
        <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10">
          <path d="M5 0l1.2 3.8L10 5 6.2 6.2 5 10 3.8 6.2 0 5l3.8-1.2z" fill="currentColor" />
        </svg>
        {label}
      </span>
      <div className="max-w-[90%] rounded-2xl rounded-tl-md border border-violet/15 bg-violet-soft px-3.5 py-2 text-sm leading-relaxed text-ink">
        {children}
        {citation && (
          <p className="mt-1.5 flex items-center gap-1 text-xs text-ink-3">
            <svg
              aria-hidden="true"
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <path d="M14 2v6h6" />
            </svg>
            Source: {citation}
          </p>
        )}
      </div>
    </div>
  );
}

export function AgentBubble({ children, name }: { children: ReactNode; name: string }) {
  return (
    <div className="anim-rise flex flex-col items-start gap-1">
      <span className="badge bg-blue-soft text-blue">{name} · Team</span>
      <p className="max-w-[90%] rounded-2xl rounded-tl-md border border-blue/15 bg-blue-soft px-3.5 py-2 text-sm leading-relaxed text-ink">
        {children}
      </p>
    </div>
  );
}

export function SystemNote({ children }: { children: ReactNode }) {
  return <p className="anim-rise text-center text-xs text-ink-3">{children}</p>;
}

export function Typing() {
  return (
    <div className="flex items-center gap-1 px-1 py-2" role="status" aria-label="Assistant is typing">
      <span className="typing-dot size-1.5 rounded-full bg-violet" />
      <span className="typing-dot size-1.5 rounded-full bg-violet" />
      <span className="typing-dot size-1.5 rounded-full bg-violet" />
    </div>
  );
}
