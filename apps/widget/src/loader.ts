/**
 * SocialBot website loader. Install with:
 *   <script async src="https://<widget-origin>/loader.js" data-bot="bot_…"></script>
 *
 * Runs on the customer's page: asks the API for a session (the browser's Origin header proves which
 * site is calling), draws the launcher in a shadow root (style isolation), and opens the chat in a sandboxed
 * iframe served from the widget origin. Only the short-lived session token crosses into the frame.
 */
import { pickTrigger, type PublicTrigger } from '@socialbot/contracts/triggers';
import {
  assetUrl,
  parseFrameMessage,
  type Appearance,
  type PageInfo,
  type ParentToFrame,
} from './protocol.js';

declare const __API_ORIGIN__: string;

interface SessionResponse {
  token: string;
  expiresAt: string;
  visitorId: string;
  appearance: Appearance;
  triggers?: PublicTrigger[];
  dealerLookup?: { products: string[] } | null;
  frameOrigin: string;
}

interface SocialBotApi {
  open(): void;
  close(): void;
  setPageContext(page?: PageInfo): void;
  destroy(): void;
}

declare global {
  interface Window {
    SocialBot?: SocialBotApi;
  }
}

(() => {
  const script = document.currentScript as HTMLScriptElement | null;
  const bot = script?.dataset.bot ?? '';
  if (!/^bot_[A-Za-z0-9_-]{8,40}$/.test(bot) || window.SocialBot) return;
  const apiOrigin = __API_ORIGIN__;
  const store = safeStorage();
  const vKey = 'socialbot:visitor';
  const cKey = `socialbot:conversation:${bot}`;

  let session: SessionResponse | null = null;
  let host: HTMLElement | null = null;
  let launcher: HTMLButtonElement | null = null;
  let panel: HTMLDivElement | null = null;
  let frame: HTMLIFrameElement | null = null;
  let frameReady = false;
  let isOpen = false;
  let lastFocus: Element | null = null;
  const restoreHistory: (() => void)[] = [];
  let prompt: HTMLDivElement | null = null;
  let pageStart = Date.now();
  let maxScroll = 0;
  let triggerTimer: number | undefined;
  const pagesKey = 'socialbot:pages';
  const shownKey = `socialbot:prompts:${bot}`;

  const currentPage = (): PageInfo => ({
    url: location.href.slice(0, 2000),
    title: document.title.slice(0, 300),
  });

  async function startSession(): Promise<SessionResponse | null> {
    try {
      const res = await fetch(`${apiOrigin}/v1/widget/session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'omit',
        body: JSON.stringify({
          bot,
          visitorId: store.get(vKey) ?? undefined,
          page: currentPage(),
          language: navigator.language?.slice(0, 35),
        }),
      });
      if (!res.ok) return null; // not installed on a verified domain, paused, or plan inactive: stay invisible
      const s = (await res.json()) as SessionResponse;
      store.set(vKey, s.visitorId);
      return s;
    } catch {
      return null;
    }
  }

  function post(msg: ParentToFrame) {
    if (frame?.contentWindow && session) frame.contentWindow.postMessage(msg, session.frameOrigin);
  }

  function render(a: Appearance) {
    host = document.createElement('div');
    host.setAttribute('data-socialbot', '');
    const root = host.attachShadow({ mode: 'open' });
    const side = a.position === 'left' ? 'left' : 'right';
    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; }
      .launcher { position: fixed; ${side}: max(16px, env(safe-area-inset-${side})); bottom: max(16px, env(safe-area-inset-bottom));
        z-index: 2147483000; display: inline-flex; align-items: center; gap: 8px; min-height: 48px; padding: 0 18px;
        border: 0; border-radius: 999px; background: ${a.colors.primary}; color: ${a.colors.primaryText};
        font: 600 15px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; cursor: pointer;
        box-shadow: 0 6px 24px rgba(0,0,0,.18); }
      .launcher:focus-visible { outline: 3px solid ${a.colors.primary}; outline-offset: 3px; }
      .launcher svg { width: 20px; height: 20px; flex: none; }
      .launcher .avatar { width: 28px; height: 28px; margin: -4px 0; border-radius: 50%; object-fit: cover; flex: none; }
      .launcher[aria-expanded="true"] { display: none; }
      .panel { position: fixed; ${side}: 16px; bottom: 16px; z-index: 2147483001; width: 380px; height: min(640px, calc(100vh - 32px));
        border-radius: ${Math.min(a.radius + 4, 28)}px; overflow: hidden; box-shadow: 0 12px 48px rgba(0,0,0,.25);
        background: ${a.colors.background}; display: none; }
      .panel.open { display: block; }
      .panel iframe { width: 100%; height: 100%; border: 0; display: block; }
      .prompt { position: fixed; ${side}: max(16px, env(safe-area-inset-${side})); bottom: calc(max(16px, env(safe-area-inset-bottom)) + 60px);
        z-index: 2147483000; max-width: min(280px, calc(100vw - 32px)); padding: 12px 36px 12px 14px; border-radius: 14px;
        background: ${a.colors.background}; color: ${a.colors.text}; box-shadow: 0 6px 24px rgba(0,0,0,.18);
        font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; cursor: pointer; text-align: left; border: 0; }
      .prompt small { display: block; margin-top: 4px; font-size: 11px; opacity: .7; }
      .prompt .x { position: absolute; top: 4px; ${side === 'right' ? 'right' : 'left'}: 4px; width: 28px; height: 28px; border: 0; border-radius: 8px;
        background: transparent; color: inherit; font-size: 18px; line-height: 1; cursor: pointer; }
      .prompt:focus-within, .prompt .x:focus-visible { outline: 3px solid ${a.colors.primary}; outline-offset: 2px; }
      @media (max-width: 640px) {
        .prompt { max-width: min(240px, calc(100vw - 32px)); }
        .panel { inset: 0; width: 100%; height: 100%; height: 100dvh; border-radius: 0; }
      }
      @media (prefers-reduced-motion: no-preference) {
        .panel.open { animation: sb-in .18s ease-out; }
        @keyframes sb-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
      }`;
    launcher = document.createElement('button');
    launcher.type = 'button';
    launcher.className = 'launcher';
    launcher.setAttribute('aria-haspopup', 'dialog');
    launcher.setAttribute('aria-expanded', 'false');
    launcher.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>';
    const avatar = assetUrl(apiOrigin, bot, a.avatarAssetId);
    if (avatar) {
      const img = document.createElement('img');
      img.src = avatar;
      img.alt = '';
      img.className = 'avatar';
      img.decoding = 'async';
      img.addEventListener('load', () => launcher?.querySelector('svg')?.remove());
      img.addEventListener('error', () => img.remove());
      launcher.prepend(img);
    }
    const label = document.createElement('span');
    label.textContent = a.launcherLabel || 'Chat';
    launcher.append(label);
    if (!a.launcherLabel) launcher.setAttribute('aria-label', `Chat with ${a.displayName}`);
    launcher.addEventListener('click', open);

    panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', `Chat with ${a.displayName}`);
    root.append(style, launcher, panel);
    document.body.append(host);
    shadow = root;
  }

  /* ---------------- proactive prompts (rules are evaluated locally; nothing is sent until the visitor chats) */
  let shadow: ShadowRoot | null = null;
  function readShown(): Record<string, number> {
    try {
      return JSON.parse(store.get(shownKey) ?? '{}') as Record<string, number>;
    } catch {
      return {};
    }
  }
  function markShown(id: string) {
    const m = readShown();
    m[id] = Date.now();
    m._any = Date.now();
    store.set(shownKey, JSON.stringify(m));
  }
  function hidePrompt() {
    prompt?.remove();
    prompt = null;
  }
  function evaluateTriggers() {
    const rules = session?.triggers ?? [];
    if (!rules.length || isOpen || prompt || !shadow || !session) return;
    const shown = readShown();
    const t = pickTrigger(rules, {
      path: location.pathname,
      secondsOnPage: (Date.now() - pageStart) / 1000,
      scrollPercent: maxScroll,
      pagesViewed: Number(store.get(pagesKey) ?? '1'),
      now: new Date(),
      lastShown: shown,
      lastAnyPrompt: shown._any ?? null,
    });
    if (!t) return;
    markShown(t.id);
    prompt = document.createElement('div');
    prompt.className = 'prompt';
    prompt.setAttribute('role', 'status');
    const open_ = document.createElement('button');
    open_.type = 'button';
    open_.style.cssText = 'all:unset;cursor:pointer;display:block';
    open_.textContent = t.message;
    const note = document.createElement('small');
    note.textContent = `${session.appearance.displayName} · AI assistant`;
    open_.append(note);
    open_.addEventListener('click', () => {
      hidePrompt();
      open();
    });
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'x';
    x.setAttribute('aria-label', 'Dismiss message');
    x.textContent = '×';
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      hidePrompt();
    });
    prompt.append(open_, x);
    shadow.append(prompt);
  }
  function onScroll() {
    const h = document.documentElement.scrollHeight - innerHeight;
    maxScroll = Math.max(maxScroll, h > 0 ? Math.round((scrollY / h) * 100) : 100);
  }
  function startTriggers() {
    if (!session?.triggers?.length) return;
    addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    triggerTimer = window.setInterval(evaluateTriggers, 1000);
  }
  function newPageView() {
    store.set(pagesKey, String(Number(store.get(pagesKey) ?? '0') + 1));
    pageStart = Date.now();
    maxScroll = 0;
    hidePrompt();
  }

  function ensureFrame() {
    if (frame || !panel || !session) return;
    frame = document.createElement('iframe');
    frame.title = `Chat with ${session.appearance.displayName}`;
    // Separate origin, so allow-same-origin only lets the frame use its own origin (needed for fetch/CORS).
    frame.setAttribute(
      'sandbox',
      'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox',
    );
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.src = `${session.frameOrigin}/frame.html`;
    panel.append(frame);
  }

  function open() {
    if (!session || !panel || !launcher) return;
    hidePrompt();
    // Inside our shadow root the page only sees the host as active; return focus to the launcher then.
    lastFocus = document.activeElement === host ? launcher : document.activeElement;
    ensureFrame();
    panel.classList.add('open');
    launcher.setAttribute('aria-expanded', 'true');
    isOpen = true;
    if (frameReady) {
      post({ sb: 1, type: 'opened' });
      frame?.focus();
    }
  }

  function close() {
    if (!panel || !launcher) return;
    panel.classList.remove('open');
    launcher.setAttribute('aria-expanded', 'false');
    isOpen = false;
    (lastFocus instanceof HTMLElement ? lastFocus : launcher).focus();
  }

  async function onMessage(e: MessageEvent) {
    if (!session || !frame || e.source !== frame.contentWindow || e.origin !== session.frameOrigin) return;
    const m = parseFrameMessage(e.data);
    if (!m) return;
    if (m.type === 'ready') {
      frameReady = true;
      post({
        sb: 1,
        type: 'init',
        bot,
        token: session.token,
        apiOrigin,
        appearance: session.appearance,
        conversationId: store.get(cKey),
        page: currentPage(),
        dealerProducts: session.dealerLookup?.products ?? null,
      });
      if (isOpen) {
        post({ sb: 1, type: 'opened' });
        frame.focus();
      }
    } else if (m.type === 'close') close();
    else if (m.type === 'conversation') store.set(cKey, m.id);
    else if (m.type === 'refresh') {
      const s = await startSession();
      if (s) {
        session = { ...s, frameOrigin: session.frameOrigin };
        post({ sb: 1, type: 'token', token: s.token });
      }
    }
  }

  /** Single-page apps: tell the frame about route changes (URL is sanitised again server-side). */
  function watchNavigation() {
    let lastPath = location.pathname;
    const notify = () =>
      setTimeout(() => {
        if (location.pathname !== lastPath) {
          lastPath = location.pathname;
          newPageView();
        }
        post({ sb: 1, type: 'page', page: currentPage() });
      }, 0);
    for (const k of ['pushState', 'replaceState'] as const) {
      const orig = history[k];
      history[k] = function (this: History, ...args: Parameters<History['pushState']>) {
        const r = orig.apply(this, args);
        notify();
        return r;
      };
      restoreHistory.push(() => (history[k] = orig));
    }
    addEventListener('popstate', notify);
    restoreHistory.push(() => removeEventListener('popstate', notify));
  }

  window.SocialBot = {
    open,
    close,
    setPageContext(page) {
      post({ sb: 1, type: 'page', page: page ?? currentPage() });
    },
    destroy() {
      removeEventListener('message', onMessage);
      removeEventListener('scroll', onScroll);
      clearInterval(triggerTimer);
      restoreHistory.forEach((f) => f());
      host?.remove();
      host = launcher = panel = frame = null;
      session = null;
      delete window.SocialBot;
    },
  };

  const boot = async () => {
    session = await startSession();
    if (!session) return;
    addEventListener('message', onMessage);
    newPageView();
    render(session.appearance);
    watchNavigation();
    startTriggers();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void boot());
  else void boot();

  function safeStorage() {
    // Per-tab storage: no consent needed and nothing persists after the tab closes.
    return {
      get(k: string) {
        try {
          return sessionStorage.getItem(k);
        } catch {
          return null;
        }
      },
      set(k: string, v: string) {
        try {
          sessionStorage.setItem(k, v);
        } catch {
          /* storage blocked: chat still works for this page view */
        }
      },
    };
  }
})();
