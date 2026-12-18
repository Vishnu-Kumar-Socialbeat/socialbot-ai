import { describe, expect, it } from 'vitest';
import {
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
