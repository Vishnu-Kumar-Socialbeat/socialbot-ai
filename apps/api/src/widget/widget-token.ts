import { createHmac } from 'node:crypto';
import { safeEqual } from '../common/crypto.js';

/** Claims carried by a widget session token. Short-lived and scoped to one bot, origin and visitor session. */
export interface WidgetClaims {
  /** tenant id */
  t: string;
  /** bot id */
  b: string;
  /** visitor_sessions.id */
  s: string;
  /** visitor id (random, per tab or consented storage) */
  v: string;
  /** customer page origin the session was issued for */
  o: string;
  /** expiry, seconds since epoch */
  e: number;
}

export const WIDGET_TOKEN_TTL_SECONDS = 15 * 60;

const key = (secret: string) => createHmac('sha256', secret).update('socialbot-widget-token-v1').digest();
const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url');

export function signWidgetToken(secret: string, claims: WidgetClaims): string {
  const body = b64(JSON.stringify(claims));
  const sig = createHmac('sha256', key(secret)).update(body).digest('base64url');
  return `wst1.${body}.${sig}`;
}

/** Returns claims when the signature is valid and the token has not expired; otherwise null. */
export function verifyWidgetToken(secret: string, token: string, now = Date.now()): WidgetClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'wst1') return null;
  const expected = createHmac('sha256', key(secret)).update(parts[1]!).digest('base64url');
  if (!safeEqual(expected, parts[2]!)) return null;
  try {
    const c = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as WidgetClaims;
    if (typeof c.e !== 'number' || c.e * 1000 <= now) return null;
    if (![c.t, c.b, c.s, c.v, c.o].every((x) => typeof x === 'string' && x.length > 0)) return null;
    return c;
  } catch {
    return null;
  }
}
