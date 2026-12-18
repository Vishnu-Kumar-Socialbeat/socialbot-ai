'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Alert, Field } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import { FaqPanel } from './faq-panel';
import { SourcesPanel } from './sources-panel';
import { TestConsole } from './test-console';

export interface Bot {
  id: string;
  publicId: string;
  name: string;
  status: string;
}
type Tab = 'sources' | 'faqs' | 'test';
const TABS: { id: Tab; label: string }[] = [
  { id: 'sources', label: 'Documents & websites' },
  { id: 'faqs', label: 'FAQs' },
  { id: 'test', label: 'Test answers' },
];

export function KnowledgeClient({
  initialBots,
  canManage,
  canCreateBot,
  workspaceActive,
  ai,
}: {
  initialBots: Bot[];
  canManage: boolean;
  canCreateBot: boolean;
  workspaceActive: boolean;
  ai: { answering: boolean; semanticSearch: boolean };
}) {
  const [bots, setBots] = useState(initialBots);
  const [botId, setBotId] = useState(initialBots[0]?.id ?? '');
  const [tab, setTab] = useState<Tab>('sources');
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = canManage && workspaceActive;

  async function create(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const b = await api<Bot>('/bots', { body: { name } });
      setBots((x) => [...x, b]);
      setBotId(b.id);
      setName('');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not create the assistant.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Knowledge & testing</h1>
          <p className="mt-1 text-ink-3">
            What your assistant knows, and how it answers. It only answers from what you add here.
          </p>
        </div>
        {bots.length > 1 && (
          <div className="w-60">
            <label htmlFor="bot" className="label">
              Assistant
            </label>
            <select id="bot" className="input" value={botId} onChange={(e) => setBotId(e.target.value)}>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {!workspaceActive && (
        <Alert tone="info">
          Knowledge is read-only until your workspace has an active plan.{' '}
          <Link href="/app/billing" className="font-medium text-blue underline">
            Go to billing
          </Link>
        </Alert>
      )}

      {bots.length === 0 ? (
        <section className="card max-w-xl p-6" aria-labelledby="first-bot">
          <h2 id="first-bot" className="text-lg font-semibold text-ink">
            Create your first assistant
          </h2>
          <p className="mt-1 text-sm text-ink-3">One assistant per website. You can rename it later.</p>
          {err && (
            <div className="mt-4">
              <Alert>{err}</Alert>
            </div>
          )}
          {canCreateBot && workspaceActive ? (
            <form onSubmit={create} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <Field
                  label="Assistant name"
                  required
                  value={name}
                  minLength={2}
                  maxLength={80}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Main website"
                />
              </div>
              <button className="btn-primary" disabled={busy || name.trim().length < 2}>
                {busy ? 'Creating…' : 'Create assistant'}
              </button>
            </form>
          ) : (
            <p className="mt-4 text-sm text-ink-3">
              {workspaceActive
                ? 'Ask a workspace owner or admin to create one.'
                : 'Activate a plan to create an assistant.'}
            </p>
          )}
        </section>
      ) : (
        <>
          <div
            role="tablist"
            aria-label="Knowledge sections"
            className="flex gap-1 overflow-x-auto border-b border-line"
          >
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={`panel-${t.id}`}
                type="button"
                onClick={() => setTab(t.id)}
                className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium whitespace-nowrap ${tab === t.id ? 'border-blue text-blue' : 'border-transparent text-ink-2 hover:text-ink'}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
            {tab === 'sources' && <SourcesPanel key={botId} botId={botId} editable={editable} />}
            {tab === 'faqs' && <FaqPanel key={botId} botId={botId} editable={editable} />}
            {tab === 'test' && (
              <TestConsole key={botId} botId={botId} ai={ai} workspaceActive={workspaceActive} />
            )}
          </div>
        </>
      )}
    </div>
  );
}
