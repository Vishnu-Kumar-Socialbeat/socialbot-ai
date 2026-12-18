import { describe, expect, it } from 'vitest';
import {
  csvCell,
  hasPurchaseIntent,
  normalizePhone,
  scoreLead,
  WidgetLeadRequest,
  CONSENT_NOTICE,
} from '../src/leads.js';

describe('leads helpers', () => {
  it('normalises phone numbers', () => {
    expect(normalizePhone('98765 43210')).toBe('+919876543210');
    expect(normalizePhone('09876543210')).toBe('+919876543210');
    expect(normalizePhone('91-98765-43210')).toBe('+919876543210');
    expect(normalizePhone('+44 20 7946 0958')).toBe('+442079460958');
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('5876543210')).toBeNull();
  });
  it('scores transparently and caps at 100', () => {
    expect(scoreLead({ callback: true, purchaseIntent: true, product: true, contact: true }).score).toBe(100);
    const s = scoreLead({ callback: false, purchaseIntent: false, product: true, contact: true });
    expect(s).toEqual({
      score: 30,
      rationale: [
        { signal: 'Named a product', points: 15 },
        { signal: 'Shared contact details', points: 15 },
      ],
    });
  });
  it('detects explicit purchase intent only', () => {
    expect(hasPurchaseIntent('What is the price of the 1L pack?')).toBe(true);
    expect(hasPurchaseIntent('mujhe ek pack lena hai')).toBe(true);
    expect(hasPurchaseIntent('evvalavu aagum?')).toBe(true);
    expect(hasPurchaseIntent('What time do you deliver?')).toBe(false);
  });
  it('neutralises spreadsheet formulas', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell('+91987')).toBe("'+91987");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('Priya, Chennai')).toBe('"Priya, Chennai"');
    expect(csvCell(null)).toBe('');
  });
  it('validates widget leads', () => {
    const base = {
      consent: { serviceFollowup: true, marketing: false },
      noticeVersion: CONSENT_NOTICE.version,
    };
    expect(WidgetLeadRequest.safeParse({ ...base, name: 'Priya' }).success).toBe(false);
    expect(
      WidgetLeadRequest.safeParse({
        ...base,
        callback: true,
        consent: { serviceFollowup: false, marketing: true },
        phone: '9876543210',
      }).success,
    ).toBe(false);
    const ok = WidgetLeadRequest.parse({
      ...base,
      callback: true,
      phone: '98765 43210',
      email: '',
      pinCode: '600042',
    });
    expect(ok).toMatchObject({ phone: '+919876543210', email: undefined, pinCode: '600042', callback: true });
    expect(WidgetLeadRequest.safeParse({ ...base, phone: '9876543210', noticeVersion: 'old' }).success).toBe(
      false,
    );
  });
});
