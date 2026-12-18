import type { ExtractedDoc } from './extract.js';

export interface Chunk {
  ord: number;
  content: string;
  tokenCount: number;
  metadata: { page?: number; heading?: string; url?: string; title?: string };
}

/** Rough token estimate (≈4 chars/token for Latin script; conservative for Indic scripts). */
export const estimateTokens = (s: string) => Math.ceil(s.length / 4);

/**
 * Heading-aware chunking: split into paragraphs, pack new text up to ~`target` chars, prefix the
 * nearest heading so each chunk keeps its context, and carry a short tail of the previous chunk.
 */
export function chunkDocs(docs: ExtractedDoc[], target = 1200, overlap = 150): Chunk[] {
  const out: Chunk[] = [];
  for (const d of docs) {
    let heading: string | undefined;
    let carry = '';
    let buf = '';
    const flush = () => {
      const body = buf.trim();
      buf = '';
      if (!body) return;
      const content = [heading, carry, body].filter(Boolean).join('\n');
      out.push({
        ord: out.length,
        content,
        tokenCount: estimateTokens(content),
        metadata: { page: d.page, heading, url: d.url, title: d.title },
      });
      carry = body.length > overlap ? '…' + body.slice(-overlap).replace(/^\S*\s/, '') : '';
    };
    const add = (piece: string, sep: string) => {
      if (buf.length + piece.length + sep.length > target && buf.trim()) flush();
      buf += (buf ? sep : '') + piece;
    };
    for (const para of d.text.split(/\n{2,}/)) {
      const p = para.trim();
      if (!p) continue;
      const h = p.match(/^#{1,6}\s+(.{2,120})$/);
      if (h) {
        flush();
        carry = '';
        heading = h[1]!.trim();
        continue;
      }
      if (p.length > target) for (const s of p.split(/(?<=[.!?।])\s+/)) add(s, ' ');
      else add(p, '\n\n');
    }
    flush();
  }
  return out;
}
