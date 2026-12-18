import { Inject, Injectable, Optional } from '@nestjs/common';
import { schema, type Tx } from '@socialbot/db';
import { and, eq, sql } from 'drizzle-orm';
import type { Embedder } from '../ai/embeddings.js';
import type { ApiEnv } from '@socialbot/config';
import { EMBEDDER, ENV } from '../infra/tokens.js';

export interface RetrievedChunk {
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  content: string;
  url: string | null;
  page: number | null;
  heading: string | null;
  score: number;
  via: ('keyword' | 'semantic')[];
}

// Small English stop-list; Indic-script tokens are kept as-is ('simple' config has no stemming).
const STOP = new Set(
  'a an and are as at be but by can do does for from have how i if in is it me my of on or our so than that the their them then there these they this to us was we what when where which who why will with you your'.split(
    ' ',
  ),
);

/** Builds an OR tsquery from free text so a question matches chunks that contain any of its terms. */
export function toOrQuery(q: string): string | null {
  const terms = Array.from(
    new Set(
      (q.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((t) => t.length > 1 && !STOP.has(t)),
    ),
  ).slice(0, 24);
  return terms.length ? terms.map((t) => `'${t.replace(/'/g, "''")}'`).join(' | ') : null;
}

const RRF_K = 60;

/**
 * Hybrid retrieval over the bot's ACTIVE chunks only (tenant-scoped by RLS and by explicit filters):
 * keyword search (Postgres FTS) + semantic search (pgvector cosine, when embeddings are configured),
 * fused with Reciprocal Rank Fusion.
 */
@Injectable()
export class RetrievalService {
  constructor(
    @Optional() @Inject(EMBEDDER) private readonly embedder: Embedder | null,
    @Inject(ENV) private readonly env: ApiEnv,
  ) {}

  get semanticEnabled() {
    return !!this.embedder;
  }

  async search(tx: Tx, tenantId: string, botId: string, query: string, limit = 6): Promise<RetrievedChunk[]> {
    const c = schema.chunks;
    const s = schema.knowledgeSources;
    const scope = and(
      eq(c.tenantId, tenantId),
      eq(c.botId, botId),
      eq(c.active, true),
      sql`${s.deletedAt} is null`,
    );
    const ranks = new Map<string, { rank: number; via: Set<'keyword' | 'semantic'> }>();
    const bump = (id: string, pos: number, via: 'keyword' | 'semantic') => {
      const r = ranks.get(id) ?? { rank: 0, via: new Set() };
      r.rank += 1 / (RRF_K + pos + 1);
      r.via.add(via);
      ranks.set(id, r);
    };

    const tsq = toOrQuery(query);
    if (tsq) {
      const kw = await tx
        .select({ id: c.id })
        .from(c)
        .innerJoin(s, eq(s.id, c.sourceId))
        .where(and(scope, sql`${c.tsv} @@ to_tsquery('simple', ${tsq})`))
        .orderBy(sql`ts_rank_cd(${c.tsv}, to_tsquery('simple', ${tsq})) desc`)
        .limit(20);
      kw.forEach((r, i) => bump(r.id, i, 'keyword'));
    }

    if (this.embedder) {
      const [vec] = await this.embedder.embed([query], 'query');
      const lit = `[${vec!.join(',')}]`;
      const sem = await tx
        .select({ id: c.id })
        .from(c)
        .innerJoin(s, eq(s.id, c.sourceId))
        .where(
          and(
            scope,
            sql`${c.embedding} is not null`,
            eq(c.embeddingModel, this.embedder.model),
            sql`(${c.embedding} <=> ${lit}::vector) < ${this.env.AI_SEMANTIC_MAX_DISTANCE}`,
          ),
        )
        .orderBy(sql`${c.embedding} <=> ${lit}::vector`)
        .limit(20);
      sem.forEach((r, i) => bump(r.id, i, 'semantic'));
    }

    const top = [...ranks.entries()].sort((a, b) => b[1].rank - a[1].rank).slice(0, limit);
    if (!top.length) return [];
    const rows = await tx
      .select({
        id: c.id,
        sourceId: c.sourceId,
        title: s.title,
        content: c.content,
        metadata: c.metadata,
        sourceUrl: s.url,
      })
      .from(c)
      .innerJoin(s, eq(s.id, c.sourceId))
      .where(and(scope, sql`${c.id} in ${top.map(([id]) => id)}`));
    const byId = new Map(rows.map((r) => [r.id, r]));
    return top
      .filter(([id]) => byId.has(id))
      .map(([id, r]) => {
        const row = byId.get(id)!;
        return {
          chunkId: id,
          sourceId: row.sourceId,
          sourceTitle: row.metadata.title ?? row.title,
          content: row.content,
          url: row.metadata.url ?? row.sourceUrl ?? null,
          page: row.metadata.page ?? null,
          heading: row.metadata.heading ?? null,
          score: Number(r.rank.toFixed(5)),
          via: [...r.via],
        };
      });
  }
}
