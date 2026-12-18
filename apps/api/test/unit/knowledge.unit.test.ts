import { describe, expect, it } from 'vitest';
import { chunkDocs } from '../../src/knowledge/chunk.js';
import { extractHtml, sniff, ExtractionError } from '../../src/knowledge/extract.js';
import { toOrQuery } from '../../src/knowledge/retrieval.service.js';
import {
  assertFetchableUrl,
  BlockedUrlError,
  guardedAgent,
  isPublicAddress,
} from '../../src/knowledge/ssrf.js';
import { createServer } from 'node:http';
import { fetch } from 'undici';

describe('SSRF guard', () => {
  it.each([
    'http://127.0.0.1/',
    'http://10.0.0.5/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://100.64.0.1/',
    'http://0.0.0.0/',
    'http://localhost/',
    'http://metadata.google.internal/',
    'ftp://example.com/',
    'file:///etc/passwd',
    'https://user:pass@example.com/',
    'https://example.com:8443/',
  ])('blocks %s', (u) => {
    expect(() => assertFetchableUrl(u)).toThrow(BlockedUrlError);
  });

  it('allows public https URLs', () => {
    expect(assertFetchableUrl('https://example.com/help').host).toBe('example.com');
  });

  it('classifies addresses', () => {
    expect(isPublicAddress('8.8.8.8')).toBe(true);
    expect(isPublicAddress('172.16.3.4')).toBe(false);
    expect(isPublicAddress('fd00::1')).toBe(false);
    expect(isPublicAddress('not-an-ip')).toBe(false);
  });

  it('blocks at connect time when a hostname resolves to a private address (DNS rebinding defence)', async () => {
    const srv = createServer((_, res) => res.end('secret')).listen(0);
    const port = (srv.address() as { port: number }).port;
    const agent = guardedAgent(false);
    await expect(fetch(`http://localhost:${port}/`, { dispatcher: agent })).rejects.toThrow();
    const open = guardedAgent(true);
    const ok = await fetch(`http://localhost:${port}/`, { dispatcher: open });
    expect(await ok.text()).toBe('secret');
    await Promise.all([agent.close(), open.close()]);
    srv.close();
  });
});

describe('file sniffing (magic bytes, not filename)', () => {
  it('accepts a PDF regardless of extension', async () => {
    expect((await sniff(Buffer.from('%PDF-1.4\n%âãÏÓ\n1 0 obj\n'), 'renamed.txt')).kind).toBe('pdf');
  });
  it('accepts UTF-8 markdown and Tamil text', async () => {
    expect((await sniff(Buffer.from('# Delivery\nவிநியோகம் நேரம்'), 'faq.md')).kind).toBe('text');
  });
  it('rejects executables named .md and binary junk', async () => {
    await expect(
      sniff(Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff'), 'notes.md'),
    ).rejects.toThrow(ExtractionError);
    await expect(sniff(Buffer.from([0, 1, 2, 3, 0, 255]), 'x.txt')).rejects.toThrow(ExtractionError);
  });
});

describe('HTML extraction', () => {
  it('keeps main content, drops scripts/nav, collects same-host links and honours noindex', () => {
    const html = `<html><head><title>Delivery | Acme</title></head><body>
      <nav><a href="/a">Nav link</a></nav><script>alert(1)</script>
      <main><h2>Delivery hours</h2><p>We deliver 7am&nbsp;to 9pm.</p><a href="/b#x">B</a><a href="https://other.example/c">C</a></main>
      <footer>Footer</footer></body></html>`;
    const r = extractHtml(html, new URL('https://shop.example/help'));
    expect(r.title).toBe('Delivery | Acme');
    expect(r.text).toContain('# Delivery hours');
    expect(r.text).toContain('We deliver 7am to 9pm.');
    expect(r.text).not.toContain('alert');
    expect(r.text).not.toContain('Footer');
    // Nav links are kept for discovery; other hosts and fragments are not.
    expect(r.links.map((l) => l.href)).toEqual(['https://shop.example/a', 'https://shop.example/b']);
    expect(
      extractHtml('<meta name="robots" content="noindex"><p>x</p>', new URL('https://a.example/')).noindex,
    ).toBe(true);
  });
});

describe('chunking', () => {
  it('packs paragraphs, carries the heading, and never emits empty chunks', () => {
    const para = 'Fresh milk is delivered every morning before 7am in Chennai. '.repeat(10);
    const chunks = chunkDocs(
      [
        {
          text: `# Delivery\n\n${para}\n\n${para}\n\n${para}\n\n# Returns\n\nReturns are accepted within 24 hours of delivery for damaged packs.`,
          page: 2,
        },
      ],
      800,
      100,
    );
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((c) => c.content.trim().length > 0)).toBe(true);
    expect(chunks[0]!.content.startsWith('Delivery')).toBe(true);
    const ret = chunks.find((c) => c.content.includes('Returns are accepted'))!;
    expect(ret.metadata.heading).toBe('Returns');
    expect(ret.metadata.page).toBe(2);
    expect(chunks.map((c) => c.ord)).toEqual(chunks.map((_, i) => i));
  });
});

describe('keyword query', () => {
  it('ORs meaningful terms, drops stopwords and quotes safely', () => {
    expect(toOrQuery('What are your delivery hours?')).toBe("'delivery' | 'hours'");
    expect(toOrQuery("it's O'Reilly")).toBe("'reilly'");
    expect(toOrQuery('டெலிவரி நேரம்')).toBe("'டெலிவரி' | 'நேரம்'");
    expect(toOrQuery('?? !!')).toBeNull();
  });
});
