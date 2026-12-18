'use client';
import { useState } from 'react';
import { AgentBubble, AiBubble, SystemNote, VisitorBubble } from './bubbles';

type State = 'ai_active' | 'waiting_human' | 'human_active' | 'resolved';
const LABEL: Record<State, string> = {
  ai_active: 'AI active',
  waiting_human: 'Waiting for human',
  human_active: 'Human active',
  resolved: 'Resolved',
};

export function HandoffDemo() {
  const [state, setState] = useState<State>('waiting_human');
  const [agentMsgs, setAgentMsgs] = useState<string[]>([]);
  const [blocked, setBlocked] = useState(false);

  const steps: { state: State; action: string; onClick: () => void }[] = [
    { state: 'waiting_human', action: 'Take over conversation', onClick: () => setState('human_active') },
    {
      state: 'human_active',
      action: 'Send reply',
      onClick: () =>
        setAgentMsgs((m) => [
          ...m,
          'Hi Arjun, this is Kavya. The 3 BHK floor plan is on its way to your email. Would Saturday 11 am work for a visit?',
        ]),
    },
    { state: 'human_active', action: 'Resolve', onClick: () => setState('resolved') },
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
      <div className="space-y-4">
        <div className="rounded-xl border border-line p-4">
          <p className="text-sm text-ink-3">Conversation state</p>
          <ol
            className="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold"
            aria-label="Conversation states"
          >
            {(Object.keys(LABEL) as State[]).map((s) => (
              <li
                key={s}
                aria-current={state === s ? 'step' : undefined}
                className={`rounded-full px-3 py-1 ${state === s ? 'bg-blue text-white' : 'bg-bg-soft text-ink-3'}`}
              >
                {LABEL[s]}
              </li>
            ))}
          </ol>
        </div>
        <div className="flex flex-wrap gap-2">
          {state === 'waiting_human' && (
            <button type="button" className="btn-primary" onClick={steps[0]!.onClick}>
              Take over conversation
            </button>
          )}
          {state === 'human_active' && (
            <>
              <button
                type="button"
                className="btn-primary"
                onClick={steps[1]!.onClick}
                disabled={agentMsgs.length > 0}
              >
                Send reply
              </button>
              <button type="button" className="btn-secondary" onClick={() => setBlocked(true)}>
                Let AI answer
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={steps[2]!.onClick}
                disabled={!agentMsgs.length}
              >
                Resolve
              </button>
            </>
          )}
          {state === 'resolved' && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setState('waiting_human');
                setAgentMsgs([]);
                setBlocked(false);
              }}
            >
              Reset demo
            </button>
          )}
        </div>
        {blocked && state === 'human_active' && (
          <p className="rounded-lg border border-warn/30 bg-warn/10 p-3 text-sm text-ink" role="status">
            The AI stays silent while a person owns the chat. An agent must release the conversation first, so
            the visitor never gets two answers.
          </p>
        )}
        <p className="text-sm text-ink-3">
          Ownership changes are transactional. Internal notes stay inside the inbox and are never shown to the
          visitor.
        </p>
      </div>
      <div
        className="card flex h-[400px] flex-col gap-3 overflow-y-auto p-4 shadow-panel"
        role="log"
        aria-live="polite"
        aria-label="Handoff demo conversation"
      >
        <VisitorBubble>Is the 3 BHK in Tower A close to the metro?</VisitorBubble>
        <AiBubble>
          I don’t have verified distance information in the approved content, so I won’t guess. I’ve asked the
          sales team to join.
        </AiBubble>
        <SystemNote>Handoff requested · state: waiting for human</SystemNote>
        {state !== 'waiting_human' && <SystemNote>Kavya (Sales) joined · AI paused</SystemNote>}
        {agentMsgs.map((m, i) => (
          <AgentBubble key={i} name="Kavya">
            {m}
          </AgentBubble>
        ))}
        {state === 'resolved' && (
          <SystemNote>Conversation resolved · transcript and summaries saved to the lead</SystemNote>
        )}
      </div>
    </div>
  );
}
