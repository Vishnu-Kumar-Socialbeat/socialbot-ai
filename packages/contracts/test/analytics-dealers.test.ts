import { describe, expect, it } from 'vitest';
import {
  AnalyticsQuery,
  conversionRate,
  daysBetween,
  DealerLookupQuery,
  parseDealerCsv,
} from '../src/index.js';

describe('analytics helpers', () => {
  it('conversion is leads over eligible sessions, one decimal, null without sessions', () => {
    expect(conversionRate(3, 40)).toBe(7.5);
    expect(conversionRate(1, 3)).toBe(33.3);
    expect(conversionRate(2, 0)).toBeNull();
  });
  it('lists inclusive days', () => {
    expect(daysBetween('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });
  it('rejects reversed and over-long ranges', () => {
    expect(AnalyticsQuery.safeParse({ from: '2026-12-10', to: '2026-12-01' }).success).toBe(false);
    expect(AnalyticsQuery.safeParse({ from: '2025-01-01', to: '2026-12-01' }).success).toBe(false);
    expect(AnalyticsQuery.safeParse({ from: '2026-12-01', to: '2026-12-01' }).success).toBe(true);
  });
});

describe('dealer import', () => {
  it('parses quoted fields, products and approval; reports bad rows by line', () => {
    const csv = [
      'Name,Address,City,PIN_Code,Phone,Products,Approved,Updated_On',
      '"Sri Murugan Stores","12, Gandhi Road",Chennai,600017,+91 44 2434 0000,Milk|Curd,yes,2026-12-01',
      'Bad,,Chennai,12,,,,',
      '',
      'Anand Dairy,"4 ""Main"" St",Madurai,,,,no,',
    ].join('\r\n');
    const r = parseDealerCsv(csv);
    expect(r.dealers).toHaveLength(2);
    expect(r.dealers[0]).toMatchObject({
      name: 'Sri Murugan Stores',
      address: '12, Gandhi Road',
      pinCode: '600017',
      products: ['Milk', 'Curd'],
      approved: true,
      sourceUpdatedAt: '2026-12-01',
    });
    expect(r.dealers[1]).toMatchObject({ address: '4 "Main" St', approved: false, pinCode: null });
    expect(r.errors).toEqual([{ line: 3, message: expect.stringContaining('address') }]);
  });
  it('needs the required columns', () => {
    expect(parseDealerCsv('name,city\nA,B').errors[0]!.message).toBe('Missing column: address');
  });
  it('lookup needs a typed city or PIN', () => {
    expect(DealerLookupQuery.safeParse({ product: 'Milk' }).success).toBe(false);
    expect(DealerLookupQuery.safeParse({ pin: '600017' }).success).toBe(true);
  });
});
