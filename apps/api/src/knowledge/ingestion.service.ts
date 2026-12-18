import { Inject, Injectable, Optional } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { schema, withTenant, type DbHandle, type Tx } from '@socialbot/db';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { Embedder } from '../ai/embeddings.js';
import type { Logger } from '../common/logger.js';
import { DB, EMBEDDER, ENV, LOGGER, SCANNER } from '../infra/tokens.js';
import { StorageService } from '../storage/storage.service.js';
import { chunkDocs, type Chunk } from './chunk.js';
import { crawl } from './crawler.js';
import { extractFile, ExtractionError, sniff, type ExtractedDoc } from './extract.js';
import type { MalwareScanner } from './scanner.js';

type Stage = 'scanning' | 'extracting' | 'indexing' | 'ready' | 'failed';
export class PermanentIngestionError extends Error {}

const EMBED_BATCH = 64;

/**
 * Ingestion pipeline for one source version: scan → extract → chunk → embed → atomic activation.
 * Re-runnable: each run clears this version's documents/chunks first. Old versions stay active
 * until the new one is fully indexed, so answers never see a half-built index.
 */
@Injectable()
export class IngestionService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(ENV) private readonly env: ApiEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(SCANNER) private readonly scanner: MalwareScanner,
    @Optional() @Inject(EMBEDDER) private readonly embedder: Embedder | null,
    private readonly storage: StorageService,
  ) {}

  private tx<T>(tenantId: string, fn: (tx: Tx) => Promise<T>) {
    return withTenant(this.dbh.db, tenantId, fn);
  }

  private async stage(tenantId: string, versionId: string, stage: Stage, error?: string) {
    await this.tx(tenantId, async (tx) => {
      await tx
        .update(schema.sourceVersions)
        .set({ status: stage, error: error ?? null })
        .where(eq(schema.sourceVersions.id, versionId));
      await tx
        .update(schema.ingestionJobs)
        .set({
          stage,
          lastError: error ?? null,
          ...(stage === 'scanning'
            ? { startedAt: new Date(), attempts: sql`${schema.ingestionJobs.attempts} + 1` }
            : {}),
          ...(stage === 'ready' || stage === 'failed' ? { finishedAt: new Date() } : {}),
        })
        .where(eq(schema.ingestionJobs.sourceVersionId, versionId));
      const [v] = await tx
        .select({ sourceId: schema.sourceVersions.sourceId })
        .from(schema.sourceVersions)
        .where(eq(schema.sourceVersions.id, versionId));
      // The source shows the in-flight state unless an older version is already serving answers.
      await tx
        .update(schema.knowledgeSources)
        .set({ status: stage })
        .where(
          and(
            eq(schema.knowledgeSources.id, v!.sourceId),
            stage === 'failed' || stage === 'ready'
              ? sql`true`
              : sql`${schema.knowledgeSources.currentVersionId} is null`,
          ),
        );
    });
  }

  /** Entry point used by the queue worker (and inline mode). Returns false on a permanent failure. */
  async process(tenantId: string, versionId: string, mode: 'full' | 'text' = 'full'): Promise<boolean> {
    const [ctx] = await this.tx(tenantId, (tx) =>
      tx
        .select({ v: schema.sourceVersions, s: schema.knowledgeSources })
        .from(schema.sourceVersions)
        .innerJoin(schema.knowledgeSources, eq(schema.knowledgeSources.id, schema.sourceVersions.sourceId))
        .where(eq(schema.sourceVersions.id, versionId)),
    );
    if (!ctx || ctx.s.deletedAt) return true; // deleted meanwhile: nothing to do
    try {
      await this.stage(tenantId, versionId, 'scanning');
      let docs: ExtractedDoc[];
      let bytes = ctx.v.bytes ?? 0;
      if (mode === 'text' && ctx.v.extractedText != null) {
        // Admin-edited text: re-index from the corrected text.
        docs = [{ text: ctx.v.extractedText }];
      } else if (ctx.s.kind === 'file') {
        const data = await this.storage
          .get('quarantine', ctx.v.storageKey!)
          .catch(() => this.storage.get('clean', ctx.v.storageKey!));
        const scan = await this.scanner.scan(data);
        if (!scan.clean) {
          await this.storage.remove(ctx.v.storageKey!);
          throw new PermanentIngestionError(
            `The file was rejected by the malware scanner (${scan.signature ?? 'threat found'}).`,
          );
        }
        await this.storage.promote(ctx.v.storageKey!).catch(() => undefined);
        await this.stage(tenantId, versionId, 'extracting');
        const { kind } = await sniff(data, ctx.s.title);
        docs = await extractFile(kind, data);
      } else if (ctx.s.kind === 'url') {
        await this.stage(tenantId, versionId, 'extracting');
        const scope = ctx.s.crawlScope ?? { include: [], exclude: [], maxPages: this.env.CRAWL_MAX_PAGES };
        const res = await crawl({
          start: ctx.s.url!,
          include: scope.include,
          exclude: scope.exclude,
          maxPages: Math.min(scope.maxPages, this.env.CRAWL_MAX_PAGES),
          userAgent: this.env.CRAWL_USER_AGENT,
          allowPrivate: this.env.CRAWL_ALLOW_PRIVATE,
        });
        docs = res.docs;
        bytes = docs.reduce((n, d) => n + Buffer.byteLength(d.text), 0);
        if (!docs.length)
          throw new PermanentIngestionError(
            res.skipped[0]?.reason
              ? `No pages could be read: ${res.skipped[0].reason}.`
              : 'No readable pages were found at this address.',
          );
      } else {
        docs = await this.faqDocs(tenantId, ctx.s.id);
      }
      if (!docs.length || docs.every((d) => !d.text.trim()))
        throw new PermanentIngestionError(
          'No readable text was found. Scanned documents need OCR, which is not enabled yet.',
        );

      await this.stage(tenantId, versionId, 'indexing');
      const chunks =
        ctx.s.kind === 'faq'
          ? docs.map((d, i): Chunk => ({
              ord: i,
              content: d.text,
              tokenCount: Math.ceil(d.text.length / 4),
              metadata: { title: d.title },
            }))
          : chunkDocs(docs);
      const vectors = await this.embedAll(chunks.map((c) => c.content));

      await this.tx(tenantId, async (tx) => {
        await tx.delete(schema.chunks).where(eq(schema.chunks.sourceVersionId, versionId));
        await tx.delete(schema.documents).where(eq(schema.documents.sourceVersionId, versionId));
        await tx.insert(schema.documents).values(
          docs.map((d) => ({
            tenantId,
            sourceVersionId: versionId,
            page: d.page ?? null,
            title: d.title ?? d.url ?? null,
            text: d.text,
          })),
        );
        for (let i = 0; i < chunks.length; i += 200) {
          await tx.insert(schema.chunks).values(
            chunks.slice(i, i + 200).map((c, j) => ({
              tenantId,
              botId: ctx.s.botId,
              sourceId: ctx.s.id,
              sourceVersionId: versionId,
              ord: c.ord,
              content: c.content,
              tokenCount: c.tokenCount,
              metadata: c.metadata,
              embedding: vectors?.[i + j] ?? null,
              embeddingModel: vectors ? this.embedder!.model : null,
              active: false,
            })),
          );
        }
        // Atomic switch: this version becomes the only active one for the source.
        await tx
          .update(schema.chunks)
          .set({ active: false })
          .where(and(eq(schema.chunks.sourceId, ctx.s.id), ne(schema.chunks.sourceVersionId, versionId)));
        await tx
          .update(schema.chunks)
          .set({ active: true })
          .where(eq(schema.chunks.sourceVersionId, versionId));
        await tx
          .update(schema.sourceVersions)
          .set({
            bytes,
            pageCount: docs.length,
            ...(mode === 'full'
              ? {
                  extractedText: docs
                    .map((d) => (d.url ? `# ${d.title ?? d.url}\n${d.url}\n\n${d.text}` : d.text))
                    .join('\n\n'),
                }
              : {}),
          })
          .where(eq(schema.sourceVersions.id, versionId));
        await tx
          .update(schema.knowledgeSources)
          .set({ currentVersionId: versionId })
          .where(eq(schema.knowledgeSources.id, ctx.s.id));
      });
      await this.stage(tenantId, versionId, 'ready');
      this.log.info({ tenantId, versionId, chunks: chunks.length, semantic: !!vectors }, 'knowledge.indexed');
      return true;
    } catch (e) {
      const permanent = e instanceof PermanentIngestionError || e instanceof ExtractionError;
      const message = permanent ? (e as Error).message : 'Processing failed. We will retry automatically.';
      if (!permanent) this.log.error({ err: e, tenantId, versionId }, 'knowledge.ingest_failed');
      await this.stage(tenantId, versionId, 'failed', message);
      if (!permanent) throw e; // let the queue retry with backoff
      return false;
    }
  }

  private async embedAll(texts: string[]): Promise<number[][] | null> {
    if (!this.embedder || !texts.length) return null;
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH)
      out.push(...(await this.embedder.embed(texts.slice(i, i + EMBED_BATCH), 'document')));
    return out;
  }

  private faqDocs(tenantId: string, sourceId: string): Promise<ExtractedDoc[]> {
    return this.tx(tenantId, async (tx) => {
      const rows = await tx
        .select({ q: schema.faqEntries.question, a: schema.faqEntries.answer })
        .from(schema.faqEntries)
        .where(and(eq(schema.faqEntries.tenantId, tenantId), eq(schema.faqEntries.sourceId, sourceId)))
        .orderBy(schema.faqEntries.createdAt);
      return rows.map((r) => ({ title: r.q, text: `Q: ${r.q}\nA: ${r.a}` }));
    });
  }
}
