import { describe, expect, it } from 'vitest';
import { findMetaToken, NetworkDomainProbe, txtValue } from '../../src/domains/verifier.js';
import { signWidgetToken, verifyWidgetToken, type WidgetClaims } from '../../src/widget/widget-token.js';
import { WidgetService } from '../../src/widget/widget.service.js';

const secret = 'x'.repeat(40);
const claims = (e: number): WidgetClaims => ({
  t: 't1',
  b: 'b1',
  s: 's1',
  v: 'v_abc',
  o: 'https://a.example',
  e,
});

describe('widget token', () => {
  it('round-trips and rejects tampering, other secrets and expiry', () => {
    const now = Date.now();
    const tok = signWidgetToken(secret, claims(Math.floor(now / 1000) + 60));
    expect(verifyWidgetToken(secret, tok, now)).toMatchObject({ t: 't1', o: 'https://a.example' });
    const [p, body, sig] = tok.split('.');
    const forged = Buffer.from(JSON.stringify({ ...claims(9e9), t: 't2' })).toString('base64url');
    expect(verifyWidgetToken(secret, `${p}.${forged}.${sig}`, now)).toBeNull();
    expect(verifyWidgetToken('y'.repeat(40), tok, now)).toBeNull();
    expect(verifyWidgetToken(secret, tok, now + 61_000)).toBeNull();
    expect(verifyWidgetToken(secret, `${p}.${body}`, now)).toBeNull();
  });
});

describe('domain verification', () => {
  it('finds the meta tag case-insensitively and ignores others', () => {
    expect(findMetaToken('<head><META NAME="SocialBot-Verification" content=" sbv_1 "></head>')).toBe(
      'sbv_1',
    );
    expect(findMetaToken('<meta name="description" content="sbv_1">')).toBeNull();
  });
  it('matches the DNS TXT record exactly, including split strings', async () => {
    const probe = new NetworkDomainProbe('ua', false, async (name) => {
      expect(name).toBe('_socialbot-challenge.shop.example.in');
      return [['socialbot-verification=', 'sbv_tok'], ['other']];
    });
    expect(await probe.check('shop.example.in', 'dns_txt', 'sbv_tok')).toEqual({ ok: true });
    expect((await probe.check('shop.example.in', 'dns_txt', 'sbv_other')).ok).toBe(false);
    expect(txtValue('a')).toBe('socialbot-verification=a');
  });
  it('refuses to fetch private addresses for file/meta checks', async () => {
    const probe = new NetworkDomainProbe('ua', false);
    const r = await probe.check('127.0.0.1', 'file', 'x');
    expect(r.ok).toBe(false);
  });
});

describe('billable AI session window (BRD §4)', () => {
  const svc = Object.create(WidgetService.prototype) as WidgetService;
  const base = { aiSessionStartedAt: null, aiRepliesInSession: 0, lastMessageAt: null } as never;
  const now = Date.parse('2026-12-18T12:00:00Z');
  const at = (minsAgo: number) => new Date(now - minsAgo * 60_000);
  it('starts at the first answer, then after 30 idle minutes, 24 hours or 30 replies', () => {
    expect(svc.needsNewAiSession(base, now)).toBe(true);
    const s = (o: object) => svc.needsNewAiSession({ ...(base as object), ...o } as never, now);
    expect(s({ aiSessionStartedAt: at(10), aiRepliesInSession: 3, lastMessageAt: at(5) })).toBe(false);
    expect(s({ aiSessionStartedAt: at(60), aiRepliesInSession: 3, lastMessageAt: at(31) })).toBe(true);
    expect(s({ aiSessionStartedAt: at(24 * 60), aiRepliesInSession: 3, lastMessageAt: at(1) })).toBe(true);
    expect(s({ aiSessionStartedAt: at(10), aiRepliesInSession: 30, lastMessageAt: at(1) })).toBe(true);
  });
});
