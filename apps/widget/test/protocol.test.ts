import { describe, expect, it } from 'vitest';
import {
  assetUrl,
  isAppearance,
  contrast,
  parseFrameMessage,
  parseParentMessage,
  palette,
  tokenOrigin,
  type Appearance,
} from '../src/protocol.js';

const appearance: Appearance = {
  displayName: 'Meadow',
  welcome: 'Hi',
  launcherLabel: 'Chat',
  theme: 'auto',
  colors: {
    primary: '#2563eb',
    primaryText: '#ffffff',
    background: '#ffffff',
    text: '#111827',
    botBubble: '#f3f4f6',
    botBubbleText: '#111827',
  },
  radius: 14,
  position: 'right',
  fontFamily: 'system',
  fontSize: 15,
  aiDisclosure: 'AI assistant',
};
const token = (o: string) => `wst1.${Buffer.from(JSON.stringify({ o })).toString('base64url')}.sig`;

describe('postMessage schema', () => {
  const init = {
    sb: 1,
    type: 'init',
    bot: 'bot_x',
    token: token('https://a.example'),
    apiOrigin: 'https://api.example',
    appearance,
    conversationId: null,
    page: { url: 'https://a.example/' },
  };
  it('accepts a well-formed init and rejects tampered ones', () => {
    expect(parseParentMessage(init)).not.toBeNull();
    expect(parseParentMessage({ ...init, sb: 2 })).toBeNull();
    expect(parseParentMessage({ ...init, apiOrigin: 'https://api.example/evil?x' })).toBeNull();
    expect(
      parseParentMessage({
        ...init,
        appearance: { ...appearance, colors: { ...appearance.colors, primary: 'red;}' } },
      }),
    ).toBeNull();
    expect(parseParentMessage({ ...init, conversationId: '../../x' })).toBeNull();
    expect(parseParentMessage({ sb: 1, type: 'eval', code: 'alert(1)' })).toBeNull();
  });
  it('validates frame → parent messages', () => {
    expect(parseFrameMessage({ sb: 1, type: 'close' })).toEqual({ sb: 1, type: 'close' });
    expect(parseFrameMessage({ sb: 1, type: 'conversation', id: 'not-a-uuid' })).toBeNull();
    expect(parseFrameMessage('close')).toBeNull();
  });
  it('reads the origin claim from a token', () => {
    expect(tokenOrigin(token('https://a.example'))).toBe('https://a.example');
    expect(tokenOrigin('garbage')).toBeNull();
  });
});

describe('theme', () => {
  it('uses dark surfaces in dark/auto mode and keeps the brand colour', () => {
    expect(palette(appearance, true).background).toBe('#111827');
    expect(palette(appearance, true).primary).toBe('#2563eb');
    expect(palette({ ...appearance, theme: 'light' }, true).background).toBe('#ffffff');
  });
  it('computes WCAG contrast', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrast('#2563eb', '#ffffff')).toBeGreaterThan(4.5);
  });
});

describe('asset urls', () => {
  it('builds only validated public image urls', () => {
    const id = '3f2b8c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
    expect(assetUrl('https://api.example', 'bot_abcdefgh12', id)).toBe(
      `https://api.example/v1/widget/assets/bot_abcdefgh12/${id}`,
    );
    expect(assetUrl('https://api.example', 'bot_abcdefgh12', '../../etc')).toBeNull();
    expect(assetUrl('https://api.example', 'bot_abcdefgh12', null)).toBeNull();
    expect(isAppearance({ ...appearance, logoAssetId: 'javascript:alert(1)' })).toBe(false);
    expect(isAppearance({ ...appearance, logoAssetId: id, avatarAssetId: null })).toBe(true);
  });
});

describe('consent notice', () => {
  it('matches the server contract word for word', async () => {
    const { CONSENT_NOTICE } = await import('../src/protocol.js');
    const { CONSENT_NOTICE: server } = await import('@socialbot/contracts');
    expect(CONSENT_NOTICE).toEqual(server);
  });
});
