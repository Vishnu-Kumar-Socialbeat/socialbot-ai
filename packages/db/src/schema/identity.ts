import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, ts, updatedAt } from './_common.js';

export const tenantStatus = pgEnum('tenant_status', [
  'pending',
  'active',
  'past_due',
  'grace',
  'suspended',
  'cancelled',
]);
export const platformRole = pgEnum('platform_role', ['none', 'platform_admin', 'finance', 'support']);
export const tenantRole = pgEnum('tenant_role', [
  'owner',
  'admin',
  'supervisor',
  'agent',
  'sales',
  'analyst',
]);
export const membershipStatus = pgEnum('membership_status', ['active', 'disabled']);
export const emailTokenPurpose = pgEnum('email_token_purpose', ['verify_email', 'reset_password']);

/** Global: a person who can sign in. Not tenant-owned (a user may belong to several tenants). */
export const users = pgTable(
  'users',
  {
    id: id(),
    email: text('email').notNull(), // stored lower-cased
    passwordHash: text('password_hash'),
    name: text('name').notNull(),
    phone: text('phone'),
    emailVerifiedAt: ts('email_verified_at'),
    platformRole: platformRole('platform_role').notNull().default('none'),
    /** AES-256-GCM encrypted TOTP secret (base32). Pending until mfaEnabledAt is set. */
    mfaSecretEnc: text('mfa_secret_enc'),
    mfaEnabledAt: ts('mfa_enabled_at'),
    lastLoginAt: ts('last_login_at'),
    disabledAt: ts('disabled_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('users_email_uq').on(sql`lower(${t.email})`)],
);

/** Global: server-side sessions. `id` stores SHA-256 of the cookie token, never the token. */
export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    activeTenantId: uuid('active_tenant_id'),
    csrfSecret: text('csrf_secret').notNull(),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    /** Set when the user passed a TOTP check in this session (required for platform admin routes). */
    mfaVerifiedAt: ts('mfa_verified_at'),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const emailTokens = pgTable(
  'email_tokens',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: emailTokenPurpose('purpose').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('email_tokens_hash_uq').on(t.tokenHash), index('email_tokens_user_idx').on(t.userId)],
);

/** Tenant row. RLS: visible when it is the current tenant or the current user is a member. */
export const tenants = pgTable(
  'tenants',
  {
    id: id(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    website: text('website'),
    industry: text('industry'),
    status: tenantStatus('status').notNull().default('pending'),
    billingAddress: jsonb('billing_address').$type<{
      line1: string;
      line2?: string;
      city: string;
      state: string;
      postalCode: string;
      country: string;
    }>(),
    gstin: text('gstin'),
    graceUntil: ts('grace_until'),
    suspendedAt: ts('suspended_at'),
    /** Content purged after a confirmed workspace deletion; billing records are kept (D-034). */
    deletedAt: ts('deleted_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('tenants_slug_uq').on(t.slug), index('tenants_status_idx').on(t.status)],
);

export const memberships = pgTable(
  'memberships',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: tenantRole('role').notNull(),
    status: membershipStatus('status').notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('memberships_tenant_user_uq').on(t.tenantId, t.userId),
    index('memberships_user_idx').on(t.userId),
  ],
);

export const invitations = pgTable(
  'invitations',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: tenantRole('role').notNull(),
    tokenHash: text('token_hash').notNull(),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: ts('expires_at').notNull(),
    acceptedAt: ts('accepted_at'),
    revokedAt: ts('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('invitations_token_uq').on(t.tokenHash),
    index('invitations_tenant_idx').on(t.tenantId),
  ],
);

export const auditEvents = pgTable(
  'audit_events',
  {
    id: id(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorType: text('actor_type').notNull(), // user | system | webhook | support | visitor
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    ipHash: text('ip_hash'),
    requestId: text('request_id'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_tenant_time_idx').on(t.tenantId, t.createdAt)],
);

export const supportAccessGrants = pgTable(
  'support_access_grants',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** null = any member of the platform support team. */
    supportUserId: uuid('support_user_id').references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    reason: text('reason').notNull(),
    scope: text('scope').notNull().default('metadata'),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [index('support_grants_tenant_idx').on(t.tenantId)],
);

export const featureFlags = pgTable(
  'feature_flags',
  {
    id: id(),
    key: text('key').notNull(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('feature_flags_key_tenant_uq').on(
      t.key,
      sql`coalesce(${t.tenantId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
    ),
  ],
);

export const deletionRequests = pgTable(
  'deletion_requests',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(), // tenant | lead | visitor | source
    targetId: text('target_id'),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('pending'), // pending | scheduled | cancelled | completed | failed
    /** Workspace deletions run after a cooling-off period; erasures run at once. */
    executeAfter: ts('execute_after'),
    /** Counts only (rows and files removed); never the erased values. */
    result: jsonb('result').$type<Record<string, number>>(),
    error: text('error'),
    completedAt: ts('completed_at'),
    createdAt: createdAt(),
  },
  (t) => [index('deletion_requests_tenant_idx').on(t.tenantId, t.status)],
);

export const exportJobs = pgTable(
  'export_jobs',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('pending'), // pending | running | ready | failed | expired
    storageKey: text('storage_key'),
    sizeBytes: integer('size_bytes'),
    counts: jsonb('counts').$type<Record<string, number>>(),
    error: text('error'),
    expiresAt: ts('expires_at'),
    downloadedAt: ts('downloaded_at'),
    completedAt: ts('completed_at'),
    createdAt: createdAt(),
  },
  (t) => [index('export_jobs_tenant_idx').on(t.tenantId, t.createdAt)],
);
