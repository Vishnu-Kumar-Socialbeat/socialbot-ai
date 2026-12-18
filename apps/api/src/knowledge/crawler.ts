import { fetch, type Response } from 'undici';
import { assertFetchableUrl, BlockedUrlError, guardedAgent } from './ssrf.js';
import { extractHtml, type ExtractedDoc } from './extract.js';

export interface CrawlOptions {
  start: string;
  include: string[];
  exclude: string[];
  maxPages: number;
  userAgent: string;
  allowPrivate: boolean;
  maxBytesPerPage?: number;
}
export interface CrawlResult {
  docs: ExtractedDoc[];
  skipped: { url: string; reason: string }[];
}

const MAX_REDIRECTS = 5;

/** Same-host, robots-aware, SSRF-guarded crawler. Text only; no scripts executed. */
export async function crawl(o: CrawlOptions): Promise<CrawlResult> {
  const start = assertFetchableUrl(o.start, o.allowPrivate);
  const agent = guardedAgent(o.allowPrivate);
  const maxBytes = o.maxBytesPerPage ?? 3 * 1024 * 1024;
  const docs: ExtractedDoc[] = [];
  const skipped: CrawlResult['skipped'] = [];
  try {
    const disallow = await robotsRules(start, o.userAgent, agent);
    const allowed = (u: URL) =>
      u.host === start.host &&
      !disallow.some((p) => u.pathname.startsWith(p)) &&
      (o.include.length === 0 || o.include.some((p) => u.pathname.startsWith(p))) &&
      !o.exclude.some((p) => u.pathname.startsWith(p)) &&
      !/\.(jpg|jpeg|png|gif|webp|svg|ico|css|js|zip|mp4|mp3|woff2?|ttf|xml|json)$/i.test(u.pathname);

    const queue: URL[] = [start];
    const seen = new Set<string>([key(start)]);
    while (queue.length && docs.length < o.maxPages) {
      const url = queue.shift()!;
      if (!allowed(url) && url !== start) {
        skipped.push({ url: url.href, reason: 'Excluded by robots.txt or crawl rules' });
        continue;
      }
      try {
        const page = await fetchPage(url, o, agent, maxBytes);
        if (!page) {
          skipped.push({ url: url.href, reason: 'Not an HTML page' });
          continue;
        }
        const { title, text, links, noindex } = extractHtml(page.html, page.finalUrl);
        if (noindex) skipped.push({ url: url.href, reason: 'Page asks not to be indexed' });
        else if (text.length >= 40) docs.push({ url: page.finalUrl.href, title, text });
        for (const l of links) {
          const k = key(l);
          if (!seen.has(k) && seen.size < o.maxPages * 10) {
            seen.add(k);
            if (allowed(l)) queue.push(l);
          }
        }
      } catch (e) {
        skipped.push({
          url: url.href,
          reason: e instanceof BlockedUrlError ? e.message : 'Could not be fetched',
        });
      }
    }
  } finally {
    await agent.close();
  }
  return { docs, skipped };
}

const key = (u: URL) => `${u.host}${u.pathname.replace(/\/$/, '')}${u.search}`;

async function fetchPage(
  url: URL,
  o: CrawlOptions,
  agent: ReturnType<typeof guardedAgent>,
  maxBytes: number,
) {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertFetchableUrl(current.href, o.allowPrivate);
    const res = await fetch(current, {
      redirect: 'manual',
      headers: { 'user-agent': o.userAgent, accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(15_000),
      dispatcher: agent,
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel();
      const next = new URL(res.headers.get('location')!, current);
      if (next.host !== url.host) throw new BlockedUrlError('Redirects to another site are not followed');
      current = next;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`HTTP ${res.status}`);
    }
    if (!/text\/html|application\/xhtml\+xml/i.test(res.headers.get('content-type') ?? '')) {
      await res.body?.cancel();
      return null;
    }
    const html = await readCapped(res, maxBytes);
    return { html, finalUrl: current };
  }
  throw new BlockedUrlError('Too many redirects');
}

export async function readCapped(res: Response, max: number) {
  const reader = res.body!.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      break;
    }
    parts.push(value);
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(parts));
}

/** Minimal robots.txt: Disallow lines for `*` or our user agent. Missing robots.txt = everything allowed. */
async function robotsRules(
  start: URL,
  ua: string,
  agent: ReturnType<typeof guardedAgent>,
): Promise<string[]> {
  try {
    const res = await fetch(new URL('/robots.txt', start), {
      redirect: 'follow',
      headers: { 'user-agent': ua },
      signal: AbortSignal.timeout(8000),
      dispatcher: agent,
    });
    if (!res.ok) return [];
    const txt = (await res.text()).slice(0, 200_000);
    const rules: string[] = [];
    let applies = false;
    const name = ua.split('/')[0]!.toLowerCase();
    for (const line of txt.split(/\r?\n/)) {
      const [k, ...rest] = line.split('#')[0]!.split(':');
      const v = rest.join(':').trim();
      const field = k?.trim().toLowerCase();
      if (field === 'user-agent') applies = v === '*' || v.toLowerCase() === name;
      else if (field === 'disallow' && applies && v) rules.push(v.replace(/\*.*$/, ''));
    }
    return rules;
  } catch {
    return [];
  }
}
