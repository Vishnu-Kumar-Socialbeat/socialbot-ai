import { describe, expect, it } from 'vitest';
import { pickTrigger, TriggerRuleRequest, type PublicTrigger, type TriggerContext } from '../src/index.js';

const rule = (
  id: string,
  over: Partial<PublicTrigger['conditions']> = {},
  priority = 100,
): PublicTrigger => ({
  id,
  message: `m-${id}`,
  priority,
  cooldownSeconds: 3600,
  conditions: {
    pages: [],
    delaySeconds: 0,
    scrollPercent: 0,
    minPagesViewed: 1,
    businessHours: null,
    ...over,
  },
});
// Thursday 2026-12-17 10:30 in India (05:00 UTC).
const ctx = (over: Partial<TriggerContext> = {}): TriggerContext => ({
  path: '/products/milk',
  secondsOnPage: 20,
  scrollPercent: 50,
  pagesViewed: 2,
  now: new Date('2026-12-17T05:00:00Z'),
  lastShown: {},
  lastAnyPrompt: null,
  ...over,
});

describe('pickTrigger', () => {
  it('matches exact and prefix paths, trailing slashes ignored', () => {
    expect(pickTrigger([rule('a', { pages: [{ match: 'prefix', path: '/products/' }] })], ctx())?.id).toBe(
      'a',
    );
    expect(pickTrigger([rule('a', { pages: [{ match: 'exact', path: '/products' }] })], ctx())).toBeNull();
    expect(
      pickTrigger([rule('a', { pages: [{ match: 'exact', path: '/products/milk/' }] })], ctx())?.id,
    ).toBe('a');
  });
  it('waits for delay, scroll depth and pages viewed', () => {
    expect(pickTrigger([rule('a', { delaySeconds: 30 })], ctx())).toBeNull();
    expect(pickTrigger([rule('a', { scrollPercent: 60 })], ctx())).toBeNull();
    expect(pickTrigger([rule('a', { minPagesViewed: 3 })], ctx())).toBeNull();
  });
  it('honours business hours in the business time zone', () => {
    const bh = { timezone: 'Asia/Kolkata', days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' };
    expect(pickTrigger([rule('a', { businessHours: bh })], ctx())?.id).toBe('a');
    expect(pickTrigger([rule('a', { businessHours: { ...bh, start: '11:00' } })], ctx())).toBeNull();
    expect(pickTrigger([rule('a', { businessHours: { ...bh, days: [0, 6] } })], ctx())).toBeNull();
    expect(pickTrigger([rule('a', { businessHours: { ...bh, timezone: 'Not/AZone' } })], ctx())).toBeNull();
  });
  it('picks the highest priority, respects cooldown and global spacing', () => {
    const rules = [rule('low', {}, 10), rule('high', {}, 500)];
    expect(pickTrigger(rules, ctx())?.id).toBe('high');
    const now = ctx().now.getTime();
    expect(pickTrigger(rules, ctx({ lastShown: { high: now - 60_000 } }))?.id).toBe('low');
    expect(pickTrigger(rules, ctx({ lastAnyPrompt: now - 60_000 }))).toBeNull();
  });
});

describe('TriggerRuleRequest', () => {
  it('validates paths, hours and time zones', () => {
    const base = {
      name: 'Product help',
      message: 'Questions about this product?',
      conditions: {
        pages: [{ match: 'prefix', path: '/products' }],
        delaySeconds: 10,
        scrollPercent: 0,
        minPagesViewed: 1,
        businessHours: null,
      },
    };
    expect(TriggerRuleRequest.parse(base)).toMatchObject({
      priority: 100,
      cooldownSeconds: 86400,
      status: 'draft',
    });
    expect(
      TriggerRuleRequest.safeParse({
        ...base,
        conditions: { ...base.conditions, pages: [{ match: 'prefix', path: 'products?x=1' }] },
      }).success,
    ).toBe(false);
    const bh = { timezone: 'Asia/Kolkata', days: [1], start: '18:00', end: '09:00' };
    expect(
      TriggerRuleRequest.safeParse({ ...base, conditions: { ...base.conditions, businessHours: bh } })
        .success,
    ).toBe(false);
    expect(TriggerRuleRequest.safeParse({ ...base, cooldownSeconds: 10 }).success).toBe(false);
  });
});
