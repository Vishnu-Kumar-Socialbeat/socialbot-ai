import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { schema, withScope, type DbHandle, type Tx } from '@socialbot/db';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { BotsService } from '../bots/bots.service.js';
import { AppError } from '../common/app-error.js';
import { createHash } from 'node:crypto';
import { DB, ENV } from '../infra/tokens.js';
import { StorageService } from '../storage/storage.service.js';
import { EntitlementsService } from '../tenants/entitlements.service.js';
import { ExtractionError, sniff } from './extract.js';
import { IngestionQueue } from './ingestion.queue.js';
import { RetrievalService } from './retrieval.service.js';
import { assertFetchableUrl, BlockedUrlError } from './ssrf.js';

const FAQ_TITLE = 'FAQs';

@Injectable()
export class KnowledgeService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(ENV) private readonly env: ApiEnv,
    private readonly bots: BotsService,
    private readonly ents: EntitlementsService,
    private readonly storage: StorageService,
    private readonly queue: IngestionQueue,
    private readonly retrieval: RetrievalService,
    private readonly audit: AuditService,
  ) {}

  private scope<T>(a: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }
  private t = (a: AuthContext) => a.tenant!.id;

  /** Bytes used by the live version of every non-deleted source (a gauge, not a monthly counter). */
  async storageUsed(tx: Tx, tenantId: string) {
    const {
      rows: [r],
    } = await tx.execute<{ n: string | null }>(sql`
      select coalesce(sum(v.bytes), 0)::bigint as n
      from knowledge_sources s
      join source_versions v on v.source_id = s.id
      where s.tenant_id = ${tenantId} and s.deleted_at is null
        and v.id = coalesce(s.current_version_id, (select id from source_versions where source_id = s.id order by version desc limit 1))`);
    return Number(r?.n ?? 0);
  }

  private async assertStorage(tx: Tx, tenantId: string, add: number) {
    const limit = await this.ents.limit(tx, tenantId, 'storage_bytes');
    if (limit === undefined) throw new AppError('payment_required', 'Activate a plan to add knowledge.');
    if (limit !== null && (await this.storageUsed(tx, tenantId)) + add > limit)
      throw new AppError(
        'quota_exceeded',
        'This upload would exceed your plan’s knowledge storage. Delete unused sources or upgrade.',
      );
  }

  list(a: AuthContext, botId: string) {
    return this.scope(a, async (tx) => {
      await this.bots.assertBot(tx, this.t(a), botId);
      const s = schema.knowledgeSources;
      const v = schema.sourceVersions;
      return tx
        .select({
          id: s.id,
          kind: s.kind,
          title: s.title,
          url: s.url,
          status: s.status,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          version: v.version,
          bytes: v.bytes,
          pageCount: v.pageCount,
          error: v.error,
          chunks: sql<number>`(select count(*)::int from chunks c where c.source_id = ${s.id} and c.active)`,
        })
        .from(s)
        .leftJoin(
          v,
          eq(
            v.id,
            sql`coalesce(${s.currentVersionId}, (select id from source_versions sv where sv.source_id = ${s.id} order by version desc limit 1))`,
          ),
        )
        .where(and(eq(s.tenantId, this.t(a)), eq(s.botId, botId), isNull(s.deletedAt)))
        .orderBy(desc(s.createdAt));
    });
  }

  detail(a: AuthContext, id: string) {
    return this.scope(a, async (tx) => {
      const src = await this.source(tx, this.t(a), id);
      const versions = await tx
        .select({
          id: schema.sourceVersions.id,
          version: schema.sourceVersions.version,
          status: schema.sourceVersions.status,
          error: schema.sourceVersions.error,
          bytes: schema.sourceVersions.bytes,
          pageCount: schema.sourceVersions.pageCount,
          mime: schema.sourceVersions.mime,
          createdAt: schema.sourceVersions.createdAt,
        })
        .from(schema.sourceVersions)
        .where(eq(schema.sourceVersions.sourceId, id))
        .orderBy(desc(schema.sourceVersions.version));
      const latest = versions[0];
      const [text] = latest
        ? await tx
            .select({ t: schema.sourceVersions.extractedText })
            .from(schema.sourceVersions)
            .where(eq(schema.sourceVersions.id, latest.id))
        : [];
      const faqs =
        src.kind === 'faq'
          ? await tx
              .select({
                id: schema.faqEntries.id,
                question: schema.faqEntries.question,
                answer: schema.faqEntries.answer,
                updatedAt: schema.faqEntries.updatedAt,
              })
              .from(schema.faqEntries)
              .where(eq(schema.faqEntries.sourceId, id))
              .orderBy(schema.faqEntries.createdAt)
          : [];
      return {
        source: {
          id: src.id,
          kind: src.kind,
          title: src.title,
          url: src.url,
          status: src.status,
          botId: src.botId,
        },
        versions,
        extractedText: text?.t ?? null,
        faqs,
      };
    });
  }

  private async source(tx: Tx, tenantId: string, id: string) {
    const [s] = await tx
      .select()
      .from(schema.knowledgeSources)
      .where(
        and(
          eq(schema.knowledgeSources.id, id),
          eq(schema.knowledgeSources.tenantId, tenantId),
          isNull(schema.knowledgeSources.deletedAt),
        ),
      );
    if (!s) throw new AppError('not_found', 'Source not found.');
    return s;
  }

  private async newVersion(
    tx: Tx,
    tenantId: string,
    sourceId: string,
    extra: Partial<typeof schema.sourceVersions.$inferInsert> = {},
  ) {
    const [{ n }] = (await tx
      .select({ n: sql<number>`coalesce(max(version), 0)::int` })
      .from(schema.sourceVersions)
      .where(eq(schema.sourceVersions.sourceId, sourceId))) as [{ n: number }];
    const [v] = await tx
      .insert(schema.sourceVersions)
      .values({ tenantId, sourceId, version: n + 1, status: 'queued', ...extra })
      .returning({ id: schema.sourceVersions.id, version: schema.sourceVersions.version });
    await tx.insert(schema.ingestionJobs).values({ tenantId, sourceVersionId: v!.id, stage: 'queued' });
    return v!;
  }

  async upload(
    a: AuthContext,
    botId: string,
    file: { originalname: string; buffer: Buffer; size: number },
    requestId: string,
  ) {
    if (!file?.buffer?.length)
      throw new AppError('validation_failed', 'Choose a file to upload.', [
        { path: 'file', message: 'Required' },
      ]);
    if (file.size > this.env.UPLOAD_MAX_BYTES)
      throw new AppError(
        'validation_failed',
        `Files can be up to ${Math.round(this.env.UPLOAD_MAX_BYTES / 1024 / 1024)} MB.`,
      );
    let type: Awaited<ReturnType<typeof sniff>>;
    try {
      type = await sniff(file.buffer, file.originalname);
    } catch (e) {
      throw new AppError(
        'validation_failed',
        e instanceof ExtractionError ? e.message : 'Unsupported file.',
        [{ path: 'file', message: 'Unsupported type' }],
      );
    }
    if (type.kind === 'image')
      throw new AppError(
        'feature_disabled',
        'Images need OCR, which is not enabled yet. Upload a text-based PDF or document instead.',
      );
    const title = file.originalname.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 160) || 'Document';
    const digest = createHash('sha256').update(file.buffer).digest('hex');
    const result = await this.scope(a, async (tx) => {
      await this.bots.assertBot(tx, this.t(a), botId);
      await this.assertStorage(tx, this.t(a), file.size);
      const [src] = await tx
        .insert(schema.knowledgeSources)
        .values({ tenantId: this.t(a), botId, kind: 'file', title, status: 'queued', createdBy: a.user.id })
        .returning();
      const key = `${this.t(a)}/${src!.id}/v1`;
      const v = await this.newVersion(tx, this.t(a), src!.id, {
        storageKey: key,
        mime: type.mime,
        bytes: file.size,
        sha256: digest,
      });
      await this.storage.put('quarantine', key, file.buffer);
      await this.audit.record(tx, {
        tenantId: this.t(a),
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'knowledge.uploaded',
        targetType: 'knowledge_source',
        targetId: src!.id,
        metadata: { mime: type.mime, bytes: file.size },
        requestId,
      });
      return { id: src!.id, versionId: v.id };
    });
    await this.queue.enqueue({ tenantId: this.t(a), versionId: result.versionId, mode: 'full' });
    return { id: result.id, status: 'queued' as const };
  }

  async addUrl(
    a: AuthContext,
    botId: string,
    input: { url: string; maxPages?: number; include?: string[]; exclude?: string[] },
    requestId: string,
  ) {
    let u: URL;
    try {
      u = assertFetchableUrl(input.url, this.env.CRAWL_ALLOW_PRIVATE);
    } catch (e) {
      throw new AppError('validation_failed', e instanceof BlockedUrlError ? e.message : 'Invalid URL.', [
        { path: 'url', message: e instanceof Error ? e.message : 'Invalid' },
      ]);
    }
    const maxPages = Math.min(input.maxPages ?? this.env.CRAWL_MAX_PAGES, this.env.CRAWL_MAX_PAGES);
    const result = await this.scope(a, async (tx) => {
      await this.bots.assertBot(tx, this.t(a), botId);
      await this.assertStorage(tx, this.t(a), 0);
      const [src] = await tx
        .insert(schema.knowledgeSources)
        .values({
          tenantId: this.t(a),
          botId,
          kind: 'url',
          title: u.host + (u.pathname === '/' ? '' : u.pathname),
          url: u.href,
          crawlScope: { include: input.include ?? [], exclude: input.exclude ?? [], maxPages },
          status: 'queued',
          createdBy: a.user.id,
        })
        .returning();
      const v = await this.newVersion(tx, this.t(a), src!.id);
      await this.audit.record(tx, {
        tenantId: this.t(a),
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'knowledge.url_added',
        targetType: 'knowledge_source',
        targetId: src!.id,
        metadata: { host: u.host, maxPages },
        requestId,
      });
      return { id: src!.id, versionId: v.id };
    });
    await this.queue.enqueue({ tenantId: this.t(a), versionId: result.versionId, mode: 'full' });
    return { id: result.id, status: 'queued' as const };
  }

  /** Re-crawl a URL source or re-process a file (new version for URLs; same bytes for files). */
  async reindex(a: AuthContext, id: string, requestId: string) {
    const r = await this.scope(a, async (tx) => {
      const src = await this.source(tx, this.t(a), id);
      if (src.kind === 'faq')
        return { versionId: await this.faqVersion(tx, this.t(a), src.id), mode: 'full' as const };
      if (src.kind === 'url' && !src.url) throw new AppError('conflict', 'This source has no URL.');
      const [latest] = await tx
        .select()
        .from(schema.sourceVersions)
        .where(eq(schema.sourceVersions.sourceId, id))
        .orderBy(desc(schema.sourceVersions.version))
        .limit(1);
      if (src.kind === 'file') {
        await tx
          .update(schema.ingestionJobs)
          .set({ stage: 'queued' })
          .where(eq(schema.ingestionJobs.sourceVersionId, latest!.id));
        return { versionId: latest!.id, mode: 'full' as const };
      }
      const v = await this.newVersion(tx, this.t(a), id);
      await this.audit.record(tx, {
        tenantId: this.t(a),
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'knowledge.reindexed',
        targetType: 'knowledge_source',
        targetId: id,
        requestId,
      });
      return { versionId: v.id, mode: 'full' as const };
    });
    if (r.versionId) await this.queue.enqueue({ tenantId: this.t(a), versionId: r.versionId, mode: r.mode });
    return { status: 'queued' as const };
  }

  /** Admin correction of extracted text; re-indexes from the corrected text. */
  async editText(a: AuthContext, id: string, text: string, requestId: string) {
    const r = await this.scope(a, async (tx) => {
      const src = await this.source(tx, this.t(a), id);
      if (src.kind === 'faq') throw new AppError('bad_request', 'Edit FAQ entries individually.');
      if (!src.currentVersionId)
        throw new AppError('conflict', 'Wait for processing to finish before editing the text.');
      await tx
        .update(schema.sourceVersions)
        .set({ extractedText: text, bytes: Buffer.byteLength(text) })
        .where(eq(schema.sourceVersions.id, src.currentVersionId));
      await this.audit.record(tx, {
        tenantId: this.t(a),
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'knowledge.text_edited',
        targetType: 'knowledge_source',
        targetId: id,
        requestId,
      });
      return src.currentVersionId;
    });
    await this.queue.enqueue({ tenantId: this.t(a), versionId: r, mode: 'text' });
    return { status: 'queued' as const };
  }

  async remove(a: AuthContext, id: string, requestId: string) {
    const keys = await this.scope(a, async (tx) => {
      const src = await this.source(tx, this.t(a), id);
      const versions = await tx
        .select({ id: schema.sourceVersions.id, key: schema.sourceVersions.storageKey })
        .from(schema.sourceVersions)
        .where(eq(schema.sourceVersions.sourceId, id));
      // Content is deleted now (answers stop using it immediately); the source row stays as a tombstone for audit.
      await tx.delete(schema.chunks).where(eq(schema.chunks.sourceId, id));
      for (const v of versions)
        await tx.delete(schema.documents).where(eq(schema.documents.sourceVersionId, v.id));
      await tx
        .update(schema.sourceVersions)
        .set({ extractedText: null, status: 'archived' })
        .where(eq(schema.sourceVersions.sourceId, id));
      await tx.delete(schema.faqEntries).where(eq(schema.faqEntries.sourceId, id));
      await tx
        .update(schema.knowledgeSources)
        .set({ deletedAt: new Date(), status: 'archived' })
        .where(eq(schema.knowledgeSources.id, id));
      await this.audit.record(tx, {
        tenantId: this.t(a),
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'knowledge.deleted',
        targetType: 'knowledge_source',
        targetId: id,
        metadata: { kind: src.kind },
        requestId,
      });
      return versions.map((v) => v.key).filter((k): k is string => !!k);
    });
    await Promise.all(keys.map((k) => this.storage.remove(k)));
    return { status: 'ok' as const };
  }

  // ---- FAQs: one FAQ source per assistant; each change re-indexes it (small, fast). ----

  private async faqSource(tx: Tx, tenantId: string, botId: string, userId: string) {
    const [existing] = await tx
      .select()
      .from(schema.knowledgeSources)
      .where(
        and(
          eq(schema.knowledgeSources.tenantId, tenantId),
          eq(schema.knowledgeSources.botId, botId),
          eq(schema.knowledgeSources.kind, 'faq'),
          isNull(schema.knowledgeSources.deletedAt),
        ),
      );
    if (existing) return existing;
    const [s] = await tx
      .insert(schema.knowledgeSources)
      .values({ tenantId, botId, kind: 'faq', title: FAQ_TITLE, status: 'ready', createdBy: userId })
      .returning();
    return s!;
  }

  private async faqVersion(tx: Tx, tenantId: string, sourceId: string) {
    const [{ n, bytes }] = (await tx
      .select({
        n: sql<number>`count(*)::int`,
        bytes: sql<number>`coalesce(sum(octet_length(question) + octet_length(answer)), 0)::int`,
      })
      .from(schema.faqEntries)
      .where(eq(schema.faqEntries.sourceId, sourceId))) as [{ n: number; bytes: number }];
    const v = await this.newVersion(tx, tenantId, sourceId, { bytes, mime: 'application/x-faq' });
    if (n === 0) {
      // Nothing to index: retire the old content immediately.
      await tx.update(schema.chunks).set({ active: false }).where(eq(schema.chunks.sourceId, sourceId));
      await tx
        .update(schema.sourceVersions)
        .set({ status: 'ready' })
        .where(eq(schema.sourceVersions.id, v.id));
      await tx
        .update(schema.ingestionJobs)
        .set({ stage: 'ready', finishedAt: new Date() })
        .where(eq(schema.ingestionJobs.sourceVersionId, v.id));
      await tx
        .update(schema.knowledgeSources)
        .set({ currentVersionId: v.id, status: 'ready' })
        .where(eq(schema.knowledgeSources.id, sourceId));
      return null;
    }
    return v.id;
  }

  async upsertFaq(
    a: AuthContext,
    botId: string,
    input: { id?: string; question: string; answer: string },
    requestId: string,
  ) {
    const r = await this.scope(a, async (tx) => {
      await this.bots.assertBot(tx, this.t(a), botId);
      await this.assertStorage(tx, this.t(a), Buffer.byteLength(input.question + input.answer));
      const src = await this.faqSource(tx, this.t(a), botId, a.user.id);
      let id = input.id;
      if (id) {
        const [row] = await tx
          .update(schema.faqEntries)
          .set({ question: input.question, answer: input.answer })
          .where(and(eq(schema.faqEntries.id, id), eq(schema.faqEntries.sourceId, src.id)))
          .returning({ id: schema.faqEntries.id });
        if (!row) throw new AppError('not_found', 'FAQ not found.');
      } else {
        const [{ n }] = (await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(schema.faqEntries)
          .where(eq(schema.faqEntries.sourceId, src.id))) as [{ n: number }];
        if (n >= 500) throw new AppError('quota_exceeded', 'An assistant can have up to 500 FAQs.');
        const [row] = await tx
          .insert(schema.faqEntries)
          .values({ tenantId: this.t(a), sourceId: src.id, question: input.question, answer: input.answer })
          .returning({ id: schema.faqEntries.id });
        id = row!.id;
      }
      await this.audit.record(tx, {
        tenantId: this.t(a),
        actorUserId: a.user.id,
        actorType: 'user',
        action: input.id ? 'faq.updated' : 'faq.created',
        targetType: 'faq_entry',
        targetId: id,
        requestId,
      });
      return { id: id!, versionId: await this.faqVersion(tx, this.t(a), src.id) };
    });
    if (r.versionId) await this.queue.enqueue({ tenantId: this.t(a), versionId: r.versionId, mode: 'full' });
    return { id: r.id };
  }

  async deleteFaq(a: AuthContext, id: string, requestId: string) {
    const versionId = await this.scope(a, async (tx) => {
      const [row] = await tx
        .delete(schema.faqEntries)
        .where(and(eq(schema.faqEntries.id, id), eq(schema.faqEntries.tenantId, this.t(a))))
        .returning({ sourceId: schema.faqEntries.sourceId });
      if (!row) throw new AppError('not_found', 'FAQ not found.');
      await this.audit.record(tx, {
        tenantId: this.t(a),
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'faq.deleted',
        targetType: 'faq_entry',
        targetId: id,
        requestId,
      });
      return this.faqVersion(tx, this.t(a), row.sourceId);
    });
    if (versionId) await this.queue.enqueue({ tenantId: this.t(a), versionId, mode: 'full' });
    return { status: 'ok' as const };
  }

  search(a: AuthContext, botId: string, query: string) {
    return this.scope(a, async (tx) => {
      await this.bots.assertBot(tx, this.t(a), botId);
      return {
        semantic: this.retrieval.semanticEnabled,
        results: await this.retrieval.search(tx, this.t(a), botId, query, 8),
      };
    });
  }
}
