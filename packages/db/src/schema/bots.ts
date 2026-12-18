import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import { createdAt, EMBEDDING_DIMENSIONS, id, ts, tsvector, updatedAt } from './_common.js';
import { tenants, users } from './identity.js';

export const botStatus = pgEnum('bot_status', ['draft', 'live', 'paused', 'archived']);
export const botVersionStatus = pgEnum('bot_version_status', ['draft', 'published', 'archived']);
export const domainStatus = pgEnum('domain_status', ['pending', 'verified', 'failed', 'revoked']);
export const domainVerificationMethod = pgEnum('domain_verification_method', ['dns_txt', 'file', 'meta']);
export const sourceKind = pgEnum('source_kind', ['file', 'url', 'faq']);
export const ingestionStatus = pgEnum('ingestion_status', [
  'queued',
  'scanning',
  'extracting',
  'indexing',
  'ready',
  'failed',
  'archived',
]);

export const bots = pgTable(
  'bots',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** Public, non-secret identifier embedded in snippets (`bot_` + random). */
    publicId: text('public_id').notNull(),
    name: text('name').notNull(),
    status: botStatus('status').notNull().default('draft'),
    publishedVersionId: uuid('published_version_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('bots_public_id_uq').on(t.publicId), index('bots_tenant_idx').on(t.tenantId)],
);

/** Versioned configuration: appearance, behaviour, AI settings. Publish = point bot at a version. */
export const botVersions = pgTable(
  'bot_versions',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    botId: uuid('bot_id')
      .notNull()
      .references(() => bots.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    status: botVersionStatus('status').notNull().default('draft'),
    config: jsonb('config').$type<Record<string, unknown>>().notNull(),
    publishedAt: ts('published_at'),
    publishedBy: uuid('published_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('bot_versions_uq').on(t.botId, t.version),
    index('bot_versions_tenant_idx').on(t.tenantId),
  ],
);

export const domains = pgTable(
  'domains',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    botId: uuid('bot_id').references(() => bots.id, { onDelete: 'cascade' }),
    /** Exact origin host, lower-case, no scheme, e.g. `www.example.com`. */
    hostname: text('hostname').notNull(),
    method: domainVerificationMethod('method').notNull().default('dns_txt'),
    verificationToken: text('verification_token').notNull(),
    status: domainStatus('status').notNull().default('pending'),
    verifiedAt: ts('verified_at'),
    lastCheckedAt: ts('last_checked_at'),
    lastHandshakeAt: ts('last_handshake_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('domains_tenant_host_uq').on(t.tenantId, t.hostname),
    index('domains_host_idx').on(t.hostname),
  ],
);

export const themeAssets = pgTable(
  'theme_assets',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    botId: uuid('bot_id').references(() => bots.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // logo | avatar | font
    storageKey: text('storage_key').notNull(),
    mime: text('mime').notNull(),
    bytes: bigint('bytes', { mode: 'number' }).notNull(),
    sha256: text('sha256').notNull(),
    status: text('status').notNull().default('quarantined'), // quarantined | clean | rejected
    createdAt: createdAt(),
  },
  (t) => [index('theme_assets_tenant_idx').on(t.tenantId)],
);

export const triggerRules = pgTable(
  'trigger_rules',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    botId: uuid('bot_id')
      .notNull()
      .references(() => bots.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    priority: integer('priority').notNull().default(100),
    conditions: jsonb('conditions').$type<Record<string, unknown>>().notNull(),
    message: text('message').notNull(),
    cooldownSeconds: integer('cooldown_seconds').notNull().default(86400),
    status: text('status').notNull().default('draft'), // draft | published | disabled
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('trigger_rules_bot_idx').on(t.tenantId, t.botId)],
);

export const knowledgeSources = pgTable(
  'knowledge_sources',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    botId: uuid('bot_id').references(() => bots.id, { onDelete: 'cascade' }),
    kind: sourceKind('kind').notNull(),
    title: text('title').notNull(),
    url: text('url'),
    crawlScope: jsonb('crawl_scope').$type<{ include: string[]; exclude: string[]; maxPages: number }>(),
    status: ingestionStatus('status').notNull().default('queued'),
    currentVersionId: uuid('current_version_id'),
    deletedAt: ts('deleted_at'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('knowledge_sources_tenant_status_idx').on(t.tenantId, t.status)],
);

export const sourceVersions = pgTable(
  'source_versions',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => knowledgeSources.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    storageKey: text('storage_key'),
    mime: text('mime'),
    bytes: bigint('bytes', { mode: 'number' }),
    sha256: text('sha256'),
    status: ingestionStatus('status').notNull().default('queued'),
    error: text('error'),
    language: text('language'),
    pageCount: integer('page_count'),
    /** Admin-editable extracted text (edits trigger re-index of this version). */
    extractedText: text('extracted_text'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('source_versions_uq').on(t.sourceId, t.version),
    index('source_versions_tenant_idx').on(t.tenantId),
  ],
);

export const documents = pgTable(
  'documents',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    sourceVersionId: uuid('source_version_id')
      .notNull()
      .references(() => sourceVersions.id, { onDelete: 'cascade' }),
    page: integer('page'),
    title: text('title'),
    text: text('text').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('documents_version_idx').on(t.tenantId, t.sourceVersionId)],
);

export const chunks = pgTable(
  'chunks',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    botId: uuid('bot_id').references(() => bots.id, { onDelete: 'cascade' }),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => knowledgeSources.id, { onDelete: 'cascade' }),
    sourceVersionId: uuid('source_version_id')
      .notNull()
      .references(() => sourceVersions.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'cascade' }),
    ord: integer('ord').notNull(),
    content: text('content').notNull(),
    /** 'simple' config: language-neutral, works for EN/HI/TA tokens without stemming. */
    tsv: tsvector('tsv').generatedAlwaysAs(sql`to_tsvector('simple', content)`),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    embeddingModel: text('embedding_model'),
    tokenCount: integer('token_count'),
    /** Only chunks of the published (complete) index are retrievable. */
    active: boolean('active').notNull().default(false),
    metadata: jsonb('metadata')
      .$type<{ page?: number; heading?: string; url?: string; title?: string }>()
      .notNull()
      .default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('chunks_tenant_bot_active_idx').on(t.tenantId, t.botId, t.active),
    index('chunks_tsv_idx').using('gin', t.tsv),
    index('chunks_embedding_hnsw_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
    uniqueIndex('chunks_version_ord_uq').on(t.sourceVersionId, t.ord),
  ],
);

export const ingestionJobs = pgTable(
  'ingestion_jobs',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    sourceVersionId: uuid('source_version_id')
      .notNull()
      .references(() => sourceVersions.id, { onDelete: 'cascade' }),
    stage: ingestionStatus('stage').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    startedAt: ts('started_at'),
    finishedAt: ts('finished_at'),
    createdAt: createdAt(),
  },
  (t) => [index('ingestion_jobs_tenant_stage_idx').on(t.tenantId, t.stage)],
);

export const faqEntries = pgTable(
  'faq_entries',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => knowledgeSources.id, { onDelete: 'cascade' }),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
    language: text('language'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('faq_entries_source_idx').on(t.tenantId, t.sourceId)],
);

export const products = pgTable(
  'products',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    category: text('category'),
    description: text('description'),
    url: text('url'),
    attributes: jsonb('attributes').$type<Record<string, unknown>>().notNull().default({}),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('products_tenant_sku_uq').on(t.tenantId, t.sku)],
);

/** Approved dealer directory. AI may only return rows with approved=true; never invents stock. */
export const dealers = pgTable(
  'dealers',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    address: text('address').notNull(),
    city: text('city').notNull(),
    pinCode: text('pin_code'),
    phone: text('phone'),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    productSkus: text('product_skus')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    availability: jsonb('availability').$type<Record<string, 'in_stock' | 'limited' | 'out_of_stock'>>(),
    approved: boolean('approved').notNull().default(false),
    sourceUpdatedAt: ts('source_updated_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('dealers_tenant_city_idx').on(t.tenantId, sql`lower(${t.city})`),
    index('dealers_tenant_pin_idx').on(t.tenantId, t.pinCode),
  ],
);
