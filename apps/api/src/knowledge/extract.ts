import { fileTypeFromBuffer } from 'file-type';
import { parse as parseHtml, type HTMLElement } from 'node-html-parser';

export interface ExtractedDoc {
  page?: number;
  title?: string;
  url?: string;
  text: string;
}

export class ExtractionError extends Error {}

/** Allowed upload types, decided by magic bytes, never by the client's filename or Content-Type. */
export type UploadKind = 'pdf' | 'docx' | 'text' | 'image';
const MIME: Record<UploadKind, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  text: 'text/plain',
  image: 'image/*',
};

export async function sniff(data: Buffer, filename: string): Promise<{ kind: UploadKind; mime: string }> {
  const ft = await fileTypeFromBuffer(data);
  if (ft?.mime === 'application/pdf') return { kind: 'pdf', mime: ft.mime };
  if (ft?.mime === MIME.docx) return { kind: 'docx', mime: ft.mime };
  if (ft && ['image/png', 'image/jpeg', 'image/webp'].includes(ft.mime))
    return { kind: 'image', mime: ft.mime };
  if (!ft && /\.(md|markdown|txt|csv)$/i.test(filename) && isUtf8Text(data))
    return {
      kind: 'text',
      mime: /\.csv$/i.test(filename) ? 'text/csv' : /\.txt$/i.test(filename) ? 'text/plain' : 'text/markdown',
    };
  throw new ExtractionError('Unsupported file. Upload a PDF, Word (.docx), Markdown, text or CSV file.');
}

function isUtf8Text(data: Buffer) {
  if (data.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(data);
    return true;
  } catch {
    return false;
  }
}

export const normalise = (t: string) =>
  t
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\f\v\u00a0]+/g, ' ')
    .replace(/[ ]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export async function extractFile(kind: UploadKind, data: Buffer): Promise<ExtractedDoc[]> {
  switch (kind) {
    case 'pdf': {
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(data));
      const { text } = await extractText(pdf, { mergePages: false });
      return (text as string[])
        .map((t, i) => ({ page: i + 1, text: normalise(t) }))
        .filter((d) => d.text.length > 0);
    }
    case 'docx': {
      const mammoth = await import('mammoth');
      const { value } = await mammoth.extractRawText({ buffer: data });
      const text = normalise(value);
      return text ? [{ text }] : [];
    }
    case 'text': {
      const text = normalise(data.toString('utf8'));
      return text ? [{ text }] : [];
    }
    case 'image':
      throw new ExtractionError(
        'Images need OCR, which is not enabled on this workspace yet. Upload a text-based PDF or document instead.',
      );
  }
}

const DROP =
  'script,style,noscript,template,svg,iframe,nav,header,footer,form,aside,[aria-hidden="true"],[hidden]';

/** Readable text + same-site links from an HTML page. Prefers <main>/<article> when present. */
export function extractHtml(
  html: string,
  pageUrl: URL,
): { title: string; text: string; links: URL[]; noindex: boolean } {
  const root = parseHtml(html, {
    comment: false,
    blockTextElements: { script: false, style: false, noscript: false, pre: true },
  });
  const title = normalise(root.querySelector('title')?.text ?? '') || pageUrl.pathname;
  const robots = root.querySelector('meta[name="robots"]')?.getAttribute('content') ?? '';
  const links: URL[] = [];
  for (const a of root.querySelectorAll('a[href]')) {
    try {
      const u = new URL(a.getAttribute('href')!, pageUrl);
      u.hash = '';
      if (u.host === pageUrl.host && (u.protocol === 'https:' || u.protocol === 'http:')) links.push(u);
    } catch {
      /* ignore bad hrefs */
    }
  }
  const body: HTMLElement =
    root.querySelector('main') ?? root.querySelector('article') ?? root.querySelector('body') ?? root;
  body.querySelectorAll(DROP).forEach((n) => n.remove());
  body.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => h.insertAdjacentHTML('beforebegin', '\n\n# '));
  body
    .querySelectorAll('p,div,section,li,br,tr,h1,h2,h3,h4,h5,h6,table,ul,ol,dl,dt,dd,blockquote,pre')
    .forEach((n) => n.insertAdjacentHTML('afterend', '\n'));
  return { title, text: normalise(decodeEntities(body.text)), links, noindex: /noindex/i.test(robots) };
}

function decodeEntities(s: string) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)));
}
