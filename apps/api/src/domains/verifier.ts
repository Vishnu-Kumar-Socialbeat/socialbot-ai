import { promises as dns } from 'node:dns';
import { parse as parseHtml } from 'node-html-parser';
import { fetch } from 'undici';
import { readCapped } from '../knowledge/crawler.js';
import { assertFetchableUrl, BlockedUrlError, guardedAgent } from '../knowledge/ssrf.js';

export type VerificationMethod = 'dns_txt' | 'file' | 'meta';

export const TXT_PREFIX = '_socialbot-challenge';
export const FILE_PATH = '/.well-known/socialbot-verification.txt';
export const META_NAME = 'socialbot-verification';
export const txtValue = (token: string) => `socialbot-verification=${token}`;

export interface VerificationResult {
  ok: boolean;
  /** Shown to the customer when the check fails. Plain language, no internals. */
  reason?: string;
}

/** Proves control of a hostname. Injectable so tests can replace network access. */
export interface DomainProbe {
  check(hostname: string, method: VerificationMethod, token: string): Promise<VerificationResult>;
}

export function findMetaToken(html: string): string | null {
  const root = parseHtml(html);
  for (const m of root.querySelectorAll('meta')) {
    if ((m.getAttribute('name') ?? '').toLowerCase() === META_NAME)
      return (m.getAttribute('content') ?? '').trim();
  }
  return null;
}

export class NetworkDomainProbe implements DomainProbe {
  constructor(
    private readonly userAgent: string,
    private readonly allowPrivate: boolean,
    private readonly resolveTxt: (name: string) => Promise<string[][]> = (n) => dns.resolveTxt(n),
  ) {}

  async check(hostname: string, method: VerificationMethod, token: string): Promise<VerificationResult> {
    try {
      if (method === 'dns_txt') {
        const records = await this.resolveTxt(`${TXT_PREFIX}.${hostname}`).catch(() => [] as string[][]);
        const found = records.map((r) => r.join('').trim()).includes(txtValue(token));
        return found
          ? { ok: true }
          : {
              ok: false,
              reason: `We could not find the TXT record on ${TXT_PREFIX}.${hostname}. DNS changes can take up to an hour.`,
            };
      }
      const url = method === 'file' ? `https://${hostname}${FILE_PATH}` : `https://${hostname}/`;
      const body = await this.fetchText(url, method === 'file' ? 4096 : 1024 * 1024);
      if (body === null) return { ok: false, reason: `We could not load ${url}.` };
      const found = method === 'file' ? body.trim() === token : findMetaToken(body) === token;
      return found
        ? { ok: true }
        : {
            ok: false,
            reason:
              method === 'file'
                ? `The file at ${url} does not contain the verification code.`
                : `The home page does not contain the verification meta tag.`,
          };
    } catch (e) {
      return {
        ok: false,
        reason: e instanceof BlockedUrlError ? e.message : 'The check could not be completed.',
      };
    }
  }

  /** Same-host only, no redirects to other hosts, SSRF-guarded at connect time. */
  private async fetchText(raw: string, maxBytes: number): Promise<string | null> {
    const agent = guardedAgent(this.allowPrivate);
    try {
      let current = assertFetchableUrl(raw, this.allowPrivate);
      const host = current.host;
      for (let hop = 0; hop < 4; hop++) {
        const res = await fetch(current, {
          redirect: 'manual',
          headers: { 'user-agent': this.userAgent },
          signal: AbortSignal.timeout(10_000),
          dispatcher: agent,
        });
        const loc = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && loc) {
          await res.body?.cancel();
          const next = new URL(loc, current);
          if (next.host !== host) return null;
          current = assertFetchableUrl(next.href, this.allowPrivate);
          continue;
        }
        if (!res.ok || !res.body) {
          await res.body?.cancel();
          return null;
        }
        return await readCapped(res, maxBytes);
      }
      return null;
    } finally {
      await agent.close();
    }
  }
}
