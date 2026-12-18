import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, hotp, totpAt, verifyTotp } from '../../src/auth/totp.js';

// RFC 4226 Appendix D / RFC 6238 Appendix B test vectors (SHA-1 secret "12345678901234567890").
const rfcSecret = Buffer.from('12345678901234567890');
const b32 = base32Encode(rfcSecret);

describe('totp', () => {
  it('matches the RFC 4226 HOTP vectors', () => {
    expect([0, 1, 2, 9].map((c) => hotp(rfcSecret, c))).toEqual(['755224', '287082', '359152', '520489']);
  });
  it('matches the RFC 6238 TOTP vectors (last 6 digits)', () => {
    expect(totpAt(b32, 59_000)).toBe('287082');
    expect(totpAt(b32, 1111111109_000)).toBe('081804');
    expect(totpAt(b32, 1234567890_000)).toBe('005924');
  });
  it('round-trips base32 and accepts ±1 step only', () => {
    expect(base32Decode(b32)).toEqual(rfcSecret);
    const now = 1_800_000_000_000;
    expect(verifyTotp(b32, totpAt(b32, now - 30_000), now)).not.toBeNull();
    expect(verifyTotp(b32, totpAt(b32, now - 90_000), now)).toBeNull();
    expect(verifyTotp(b32, 'abcdef', now)).toBeNull();
  });
});
