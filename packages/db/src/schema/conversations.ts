import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, createdAt, id, ts, updatedAt } from './_common.js';
import { tenants, users } from './identity.js';
import { bots } from './bots.js';

export const conversationState = pgEnum('conversation_state', [
  'new',
  'ai_active',
  'waiting_human',
  'human_active',
  'resolved',
  'reopened',
]);
export const messageAuthor = pgEnum('message_author', ['visitor', 'ai', 'agent', 'system']);
export const leadStatus = pgEnum('lead_status', ['new', 'contacted', 'qualified', 'converted', 'closed']);
export const summaryKind = pgEnum('summary_kind', ['short', 'detailed']);
export const summaryStatus = pgEnum('summary_status', ['pending', 'ready', 'failed']);
export const consentPurpose = pgEnum('consent_purpose', ['service_followup', 'marketing']);

export const visitorSessions = pgTable(
  'visitor_sessions',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    botId: uuid('bot_id')
      .notNull()
      .references(() => bots.id, { onDelete: 'cascade' }),
    /** Random id stored in the widget (consented storage) or per-tab. Not a fingerprint. */
    visitorId: text('visitor_id').notNull(),
    origin: text('origin').notNull(),
    pageUrl: text('page_url'),
    pageTitle: text('page_title'),
    pageContext: jsonb('page_context').$type<Record<string, unknown>>().notNull().default({}),
    utm: jsonb('utm').$type<Record<string, string>>().notNull().default({}),
    language: text('language'),
    ipHash: text('ip_hash'),
    userAgentHash: text('user_agent_hash'),
    startedAt: createdAt(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
  },
  (t) => [index('visitor_sessions_tenant_bot_idx').on(t.tenantId, t.botId, t.startedAt)],
);

export const conversations = pgTable(
  'conversations',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    botId: uuid('bot_id')
      .notNull()
      .references(() => bots.id, { onDelete: 'cascade' }),
    visitorSessionId: uuid('visitor_session_id').references(() => visitorSessions.id, {
      onDelete: 'set null',
    }),
    state: conversationState('state').notNull().default('new'),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, { onDelete: 'set null' }),
    language: text('language'),
    lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
    lastMessageAt: ts('last_message_at'),
    /** Billable AI session window (BRD §4): started at first successful AI answer. */
    aiSessionStartedAt: ts('ai_session_started_at'),
    aiRepliesInSession: integer('ai_replies_in_session').notNull().default(0),
    unreadForAgents: integer('unread_for_agents').notNull().default(0),
    blocked: boolean('blocked').notNull().default(false),
    /** Set when the visitor asks for a person; cleared when someone takes over. Drives the inbox SLA timer. */
    waitingSince: ts('waiting_since'),
    resolvedAt: ts('resolved_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('conversations_tenant_state_idx').on(t.tenantId, t.state, t.lastMessageAt),
    index('conversations_assignee_idx').on(t.tenantId, t.assignedUserId),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    /** Client-generated id for dedupe on reconnect/retry. */
    clientId: text('client_id'),
    author: messageAuthor('author').notNull(),
    authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    citations:
      jsonb('citations').$type<
        { n: number; chunkId: string; title: string; url: string | null; page: number | null }[]
      >(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('messages_conv_seq_uq').on(t.conversationId, t.seq),
    uniqueIndex('messages_conv_client_uq').on(t.conversationId, t.clientId),
    index('messages_tenant_time_idx').on(t.tenantId, t.createdAt),
  ],
);

export const assignments = pgTable(
  'assignments',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'set null' }),
    assignedAt: createdAt(),
    releasedAt: ts('released_at'),
  },
  (t) => [index('assignments_conv_idx').on(t.tenantId, t.conversationId)],
);

/** Never exposed to visitor endpoints. */
export const internalNotes = pgTable(
  'internal_notes',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('internal_notes_conv_idx').on(t.tenantId, t.conversationId)],
);

export const tags = pgTable(
  'tags',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('tags_tenant_name_uq').on(t.tenantId, t.name)],
);

export const conversationTags = pgTable(
  'conversation_tags',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.tagId] })],
);

export const cannedReplies = pgTable(
  'canned_replies',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    shortcut: text('shortcut').notNull(),
    body: text('body').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('canned_replies_tenant_shortcut_uq').on(t.tenantId, t.shortcut)],
);

export const leads = pgTable(
  'leads',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    botId: uuid('bot_id').references(() => bots.id, { onDelete: 'set null' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    name: text('name'),
    /** AES-256-GCM encrypted contact fields; *_hash = HMAC-SHA256 for tenant-scoped dedupe/search. */
    phoneEnc: bytea('phone_enc'),
    phoneHash: text('phone_hash'),
    emailEnc: bytea('email_enc'),
    emailHash: text('email_hash'),
    city: text('city'),
    area: text('area'),
    pinCode: text('pin_code'),
    productInterest: text('product_interest'),
    sourceUrl: text('source_url'),
    utm: jsonb('utm').$type<Record<string, string>>().notNull().default({}),
    intentScore: integer('intent_score').notNull().default(0),
    intentRationale: jsonb('intent_rationale')
      .$type<{ signal: string; points: number }[]>()
      .notNull()
      .default([]),
    status: leadStatus('status').notNull().default('new'),
    ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    callbackRequested: boolean('callback_requested').notNull().default(false),
    duplicateOfId: uuid('duplicate_of_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('leads_tenant_status_idx').on(t.tenantId, t.status, t.createdAt),
    index('leads_tenant_phone_hash_idx').on(t.tenantId, t.phoneHash),
    index('leads_tenant_email_hash_idx').on(t.tenantId, t.emailHash),
  ],
);

export const leadSummaries = pgTable(
  'lead_summaries',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    kind: summaryKind('kind').notNull(),
    status: summaryStatus('status').notNull().default('pending'),
    content: text('content'),
    structured: jsonb('structured').$type<Record<string, unknown>>(),
    model: text('model'),
    version: integer('version').notNull().default(1),
    editedBy: uuid('edited_by').references(() => users.id, { onDelete: 'set null' }),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('lead_summaries_uq').on(t.leadId, t.kind, t.version)],
);

/** Append-only consent log. Current consent = latest event per (subject, purpose, channel). */
export const consentEvents = pgTable(
  'consent_events',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    visitorSessionId: uuid('visitor_session_id').references(() => visitorSessions.id, {
      onDelete: 'set null',
    }),
    purpose: consentPurpose('purpose').notNull(),
    channel: text('channel').notNull(), // email | phone | sms | whatsapp | any
    granted: boolean('granted').notNull(),
    noticeVersion: text('notice_version').notNull(),
    source: text('source').notNull(), // widget | agent | import | api
    createdAt: createdAt(),
  },
  (t) => [index('consent_events_lead_idx').on(t.tenantId, t.leadId, t.createdAt)],
);

export const integrations = pgTable(
  'integrations',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // webhook | hubspot | zoho | ...
    configEnc: bytea('config_enc'),
    status: text('status').notNull().default('disabled'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('integrations_tenant_idx').on(t.tenantId)],
);

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    integrationId: uuid('integration_id')
      .notNull()
      .references(() => integrations.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    attempt: integer('attempt').notNull().default(0),
    status: text('status').notNull().default('pending'), // pending | delivered | failed | dead
    responseCode: integer('response_code'),
    nextAttemptAt: ts('next_attempt_at'),
    createdAt: createdAt(),
  },
  (t) => [index('webhook_deliveries_status_idx').on(t.status, t.nextAttemptAt)],
);
