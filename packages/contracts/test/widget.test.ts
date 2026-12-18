import { describe, expect, it } from 'vitest';
import {
  BotAppearance,
  DEFAULT_APPEARANCE,
  Hostname,
  stripSensitiveUrl,
  UpdateDraftRequest,
} from '../src/index.js';

describe('Hostname', () => {
  it('normalises pasted URLs and case', () => {
    expect(Hostname.parse('https://WWW.Example.com/')).toBe('www.example.com');
    expect(Hostname.parse('shop.example.in')).toBe('shop.example.in');
  });
  it('rejects paths, ports, credentials and wildcards', () => {
    for (const v of [
      'example.com/blog',
      'example.com:8080',
      'https://a:b@example.com',
      '*.example.com',
      'exa mple',
    ])
      expect(Hostname.safeParse(v).success, v).toBe(false);
  });
});

describe('stripSensitiveUrl', () => {
  it('keeps utm keys and drops other query values and fragments', () => {
    expect(stripSensitiveUrl('https://x.example/p?email=a@b.c&utm_source=ig&token=1#reset')).toBe(
      'https://x.example/p?utm_source=ig',
    );
    expect(stripSensitiveUrl('javascript:alert(1)')).toBeUndefined();
  });
});

describe('appearance', () => {
  it('default appearance is valid', () => {
    expect(BotAppearance.parse(DEFAULT_APPEARANCE)).toEqual(DEFAULT_APPEARANCE);
  });
  it('draft update accepts partial colours and rejects bad hex', () => {
    expect(UpdateDraftRequest.parse({ appearance: { colors: { primary: '#ABCDEF' } } })).toEqual({
      appearance: { colors: { primary: '#abcdef' } },
    });
    expect(UpdateDraftRequest.safeParse({ appearance: { colors: { primary: 'red' } } }).success).toBe(false);
  });
});
