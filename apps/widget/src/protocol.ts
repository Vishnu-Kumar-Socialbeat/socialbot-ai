/**
 * postMessage protocol between the loader (customer page) and the chat frame (widget origin).
 * Every message carries `sb: 1`; receivers also check `event.origin` and `event.source`.
 */
export interface Appearance {
  displayName: string;
  welcome: string;
  launcherLabel: string;
  theme: 'light' | 'dark' | 'auto';
  colors: {
    primary: string;
    primaryText: string;
    background: string;
    text: string;
    botBubble: string;
    botBubbleText: string;
  };
  radius: number;
  position: 'right' | 'left';
  fontFamily: 'system' | 'inter' | 'noto-sans' | 'serif';
  fontSize: number;
  aiDisclosure: string;
  logoAssetId?: string | null;
  avatarAssetId?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const assetRef = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && UUID.test(v));

/** Public URL of an uploaded logo/avatar, or null. Ids are validated so nothing else can be injected into the path. */
export function assetUrl(apiOrigin: string, bot: string, id: string | null | undefined): string | null {
  if (!id || !UUID.test(id) || !/^bot_[A-Za-z0-9_-]{8,40}$/.test(bot)) return null;
  return `${apiOrigin}/v1/widget/assets/${bot}/${id}`;
}

export interface PageInfo {
  url?: string;
  title?: string;
}

export type ParentToFrame =
  | {
      sb: 1;
      type: 'init';
      bot: string;
      token: string;
      apiOrigin: string;
      appearance: Appearance;
      conversationId: string | null;
      page: PageInfo;
      /** Products for "Find a dealer"; absent/null when the workspace has no approved dealers. */
      dealerProducts?: string[] | null;
    }
  | { sb: 1; type: 'token'; token: string }
  | { sb: 1; type: 'page'; page: PageInfo }
  | { sb: 1; type: 'opened' };

export type FrameToParent =
  | { sb: 1; type: 'ready' }
  | { sb: 1; type: 'close' }
  | { sb: 1; type: 'refresh' }
  | { sb: 1; type: 'conversation'; id: string }
  | { sb: 1; type: 'unread' };

const HEX = /^#[0-9a-f]{6}$/i;
const str = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;

export function isAppearance(a: unknown): a is Appearance {
  if (!a || typeof a !== 'object') return false;
  const x = a as Appearance;
  return (
    str(x.displayName, 40) &&
    str(x.welcome, 300) &&
    str(x.launcherLabel, 30) &&
    ['light', 'dark', 'auto'].includes(x.theme) &&
    ['right', 'left'].includes(x.position) &&
    ['system', 'inter', 'noto-sans', 'serif'].includes(x.fontFamily) &&
    typeof x.radius === 'number' &&
    typeof x.fontSize === 'number' &&
    str(x.aiDisclosure, 120) &&
    assetRef(x.logoAssetId) &&
    assetRef(x.avatarAssetId) &&
    !!x.colors &&
    Object.values(x.colors).every((c) => typeof c === 'string' && HEX.test(c))
  );
}

const page = (p: unknown): p is PageInfo =>
  !!p &&
  typeof p === 'object' &&
  str((p as PageInfo).url ?? '', 2000) &&
  str((p as PageInfo).title ?? '', 300);

export function parseParentMessage(d: unknown): ParentToFrame | null {
  if (!d || typeof d !== 'object' || (d as { sb?: unknown }).sb !== 1) return null;
  const m = d as ParentToFrame;
  switch (m.type) {
    case 'init':
      return str(m.bot, 60) &&
        str(m.token, 4000) &&
        typeof m.apiOrigin === 'string' &&
        /^https?:\/\/[^/]+$/.test(m.apiOrigin) &&
        isAppearance(m.appearance) &&
        (m.conversationId === null || /^[0-9a-f-]{36}$/.test(m.conversationId)) &&
        page(m.page) &&
        (m.dealerProducts == null ||
          (Array.isArray(m.dealerProducts) &&
            m.dealerProducts.length <= 100 &&
            m.dealerProducts.every((x) => str(x, 60))))
        ? m
        : null;
    case 'token':
      return str(m.token, 4000) ? m : null;
    case 'page':
      return page(m.page) ? m : null;
    case 'opened':
      return m;
    default:
      return null;
  }
}

export function parseFrameMessage(d: unknown): FrameToParent | null {
  if (!d || typeof d !== 'object' || (d as { sb?: unknown }).sb !== 1) return null;
  const m = d as FrameToParent;
  if (m.type === 'conversation') return /^[0-9a-f-]{36}$/.test(m.id) ? m : null;
  return ['ready', 'close', 'refresh', 'unread'].includes(m.type) ? m : null;
}

/** Reads the (unverified) origin claim from a widget token so the frame can match it to the parent. */
export function tokenOrigin(token: string): string | null {
  try {
    const body = token.split('.')[1] ?? '';
    const json = atob(body.replace(/-/g, '+').replace(/_/g, '/'));
    const o = (JSON.parse(json) as { o?: unknown }).o;
    return typeof o === 'string' ? o : null;
  } catch {
    return null;
  }
}

/** Light/dark palette. Custom colours apply to light; dark keeps the brand primary on dark surfaces. */
export function palette(a: Appearance, prefersDark: boolean) {
  const dark = a.theme === 'dark' || (a.theme === 'auto' && prefersDark);
  return dark
    ? { ...a.colors, background: '#111827', text: '#f9fafb', botBubble: '#1f2937', botBubbleText: '#f9fafb' }
    : a.colors;
}

export const FONT_STACKS: Record<Appearance['fontFamily'], string> = {
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif',
  inter: 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  'noto-sans': '"Noto Sans", "Noto Sans Tamil", "Noto Sans Devanagari", system-ui, sans-serif',
  serif: 'Georgia, "Noto Serif", "Times New Roman", serif',
};

/** WCAG relative-luminance contrast ratio between two hex colours. */
export function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

/** Mirror of CONSENT_NOTICE in @socialbot/contracts (kept zod-free for the bundle; a unit test keeps them equal). */
export const CONSENT_NOTICE = {
  version: 'widget-consent-2026-12-v1',
  serviceFollowup: 'You may contact me about this request.',
  marketing: 'Send me offers and updates. I can opt out any time.',
} as const;
