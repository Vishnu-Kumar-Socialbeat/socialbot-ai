import { describe, expect, it } from 'vitest';
import { can, Gstin, RegisterRequest } from '../src/index.js';

const base = {
  companyName: 'Acme Foods',
  website: 'acme.example',
  industry: 'FMCG',
  name: 'Asha',
  email: '  Asha@Acme.Example ',
  password: 'correct-horse-9',
  acceptTerms: true,
};

describe('RegisterRequest', () => {
  it('normalises email and website', () => {
    const r = RegisterRequest.parse(base);
    expect(r.email).toBe('asha@acme.example');
    expect(r.website).toBe('https://acme.example');
  });
  it('rejects filled honeypot', () => {
    expect(RegisterRequest.safeParse({ ...base, website2: 'spam' }).success).toBe(false);
  });
  it('rejects weak passwords and javascript: URLs', () => {
    expect(RegisterRequest.safeParse({ ...base, password: 'short' }).success).toBe(false);
    expect(RegisterRequest.safeParse({ ...base, website: 'javascript:alert(1)' }).success).toBe(false);
  });
  it('requires accepting terms', () => {
    expect(RegisterRequest.safeParse({ ...base, acceptTerms: false }).success).toBe(false);
  });
});

describe('Gstin', () => {
  it('accepts a correctly formatted GSTIN and rejects junk', () => {
    expect(Gstin.safeParse('33AAAAA0000A1Z5').success).toBe(true);
    expect(Gstin.safeParse('12345').success).toBe(false);
  });
});

describe('permissions', () => {
  it('limits billing management to owners', () => {
    expect(can('owner', 'billing.manage')).toBe(true);
    expect(can('admin', 'billing.manage')).toBe(false);
    expect(can('agent', 'leads.export')).toBe(false);
    expect(can(null, 'tenant.read')).toBe(false);
  });
});
