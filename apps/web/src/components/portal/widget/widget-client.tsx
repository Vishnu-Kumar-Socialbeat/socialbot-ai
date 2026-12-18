'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { BotAppearance } from '@socialbot/contracts';
import { Alert } from '@/components/ui/form';
import { api, ApiError } from '@/lib/api-client';
import type { Bot } from '../knowledge/knowledge-client';
import { AppearancePanel } from './appearance-panel';
import { TriggersPanel } from './triggers-panel';
import { DomainsPanel } from './domains-panel';
import { InstallPanel } from './install-panel';

export interface DraftState {
  bot: { id: string; publicId: string; name: string; status: string };
  draft: { id: string; version: number; config: { appearance: BotAppearance } };
  publishedVersionId: string | null;
  hasUnpublishedChanges: boolean;
}
interface Version {
  id: string;
  version: number;
  status: string;
  publishedAt: string | null;
  live: boolean;
}

type Tab = 'appearance' | 'domains' | 'triggers' | 'install';
const TABS: { id: Tab; label: string }[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'domains', label: 'Domains' },
  { id: 'triggers', label: 'Proactive messages' },
  { id: 'install', label: 'Install' },
];

export function WidgetClient({
  bots,
  canManage,
  canManageDomains,
  workspaceActive,
  widgetOrigin,
}: {
  bots: Bot[];
  canManage: boolean;
  canManageDomains: boolean;
  workspaceActive: boolean;
  widgetOrigin: string | null;
}) {
  const [botId, setBotId] = useState(bots[0]?.id ?? '');
  const [tab, setTab] = useState<Tab>('appearance');
  const [state, setState] = useState<DraftState | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = canManage && workspaceActive;

  const load = useCallback(async (id: string) => {
    const [d, v] = await Promise.all([
      api<DraftState>(`/bots/${id}/draft`),
      api<Version[]>(`/bots/${id}/versions`),
    ]);
    return { d, v };
  }, []);

  useEffect(() => {
    if (!botId) return;
    let live = true;
    load(botId)
      .then(({ d, v }) => {
        if (!live) return;
        setState(d);
        setVersions(v);
      })
      .catch(
        (e) => live && setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not load.' }),
      );
    return () => {
      live = false;
    };
  }, [botId, load]);

  async function refresh() {
    const { d, v } = await load(botId);
    setState(d);
    setVersions(v);
  }

  async function publish() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ version: number }>(`/bots/${botId}/publish`, { method: 'POST' });
      await refresh();
      setMsg({
        tone: 'success',
        text: `Version ${r.version} is live. Installed sites update within a minute.`,
      });
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not publish.' });
    } finally {
      setBusy(false);
    }
  }

  async function rollback(v: Version) {
    if (!window.confirm(`Make version ${v.version} live again? Your current draft is kept.`)) return;
    setBusy(true);
    setMsg(null);
    try {
      await api(`/bots/${botId}/rollback`, { body: { versionId: v.id } });
      await refresh();
      setMsg({ tone: 'success', text: `Version ${v.version} is live again.` });
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not roll back.' });
    } finally {
      setBusy(false);
    }
  }

  if (!bots.length)
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Website widget</h1>
        <p className="text-ink-2">
          Create an assistant first in{' '}
          <Link href="/app/knowledge" className="font-medium text-blue underline">
            Knowledge & testing
          </Link>
          , then come back to style and install it.
        </p>
      </div>
    );

  const live = versions.find((v) => v.live);
  const previous = versions.filter((v) => !v.live && v.publishedAt);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Website widget</h1>
          <p className="mt-1 text-ink-3">
            Style the chat, verify your domains and install it on your website.
          </p>
        </div>
        {bots.length > 1 && (
          <div className="w-60">
            <label htmlFor="wbot" className="label">
              Assistant
            </label>
            <select id="wbot" className="input" value={botId} onChange={(e) => setBotId(e.target.value)}>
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
          The widget is read-only and hidden on websites until your workspace has an active plan.{' '}
          <Link href="/app/billing" className="font-medium text-blue underline">
            Go to billing
          </Link>
        </Alert>
      )}

      <section className="card flex flex-wrap items-center justify-between gap-4 p-4" aria-label="Publishing">
        <div className="text-sm">
          <p className="font-medium text-ink">
            {live ? `Live: version ${live.version}` : 'Not published yet'}
            {state?.hasUnpublishedChanges && (
              <span className="ml-2 badge bg-warning/15 text-ink">Unpublished changes</span>
            )}
          </p>
          <p className="text-ink-3">
            {live
              ? 'Visitors see the live version. Edits stay in the draft until you publish.'
              : 'The widget stays hidden on websites until you publish.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editable && previous.length > 0 && (
            <select
              aria-label="Roll back to an earlier version"
              className="input w-auto"
              value=""
              disabled={busy}
              onChange={(e) => {
                const v = previous.find((p) => p.id === e.target.value);
                if (v) void rollback(v);
              }}
            >
              <option value="">Roll back…</option>
              {previous.map((v) => (
                <option key={v.id} value={v.id}>
                  Version {v.version}
                </option>
              ))}
            </select>
          )}
          {editable && (
            <button
              className="btn-primary"
              onClick={publish}
              disabled={busy || (!!live && !state?.hasUnpublishedChanges)}
            >
              {busy ? 'Publishing…' : 'Publish'}
            </button>
          )}
        </div>
      </section>

      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}

      <div
        role="tablist"
        aria-label="Widget sections"
        className="flex gap-1 overflow-x-auto border-b border-line"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`wtab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`wpanel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-4 py-3 text-sm font-medium whitespace-nowrap ${tab === t.id ? 'border-blue text-blue' : 'border-transparent text-ink-2 hover:text-ink'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`wpanel-${tab}`} aria-labelledby={`wtab-${tab}`}>
        {!state ? (
          <p className="text-ink-3">Loading…</p>
        ) : tab === 'appearance' ? (
          <AppearancePanel
            key={state.draft.id}
            botId={botId}
            initial={state.draft.config.appearance}
            editable={editable}
            onSaved={() => void refresh()}
          />
        ) : tab === 'domains' ? (
          <DomainsPanel botId={botId} editable={canManageDomains && workspaceActive} />
        ) : tab === 'triggers' ? (
          <TriggersPanel key={botId} botId={botId} editable={editable} />
        ) : (
          <InstallPanel publicId={state.bot.publicId} widgetOrigin={widgetOrigin} published={!!live} />
        )}
      </div>
    </div>
  );
}
