import {
  bigint,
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
import { tenants } from './identity.js';

export const billingInterval = pgEnum('billing_interval', ['monthly', 'annual']);
export const subscriptionStatus = pgEnum('subscription_status', [
  'pending',
  'active',
  'past_due',
  'grace',
  'suspended',
  'cancelled',
]);
export const usageMetric = pgEnum('usage_metric', [
  'ai_sessions',
  'ai_tokens',
  'ocr_pages',
  'storage_bytes',
  'leads',
  'websites',
  'seats',
]);

/** Global catalogue. Prices in paise, INR, excluding GST. Editable server-side; `isProposed` until approved (D-008). */
export const plans = pgTable('plans', {
  id: text('id').primaryKey(), // 'starter' | 'growth' | 'enterprise'
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  currency: text('currency').notNull().default('INR'),
  priceMonthlyPaise: bigint('price_monthly_paise', { mode: 'number' }).notNull(),
  priceAnnualPaise: bigint('price_annual_paise', { mode: 'number' }).notNull(),
  isProposed: boolean('is_proposed').notNull().default(true),
  isPublic: boolean('is_public').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  /** "starting at" pricing (enterprise) – checkout requires sales contact. */
  isContactSales: boolean('is_contact_sales').notNull().default(false),
  gatewayPlanIds: jsonb('gateway_plan_ids').$type<Record<string, string>>().notNull().default({}),
  features: jsonb('features').$type<string[]>().notNull().default([]),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Global: plan allowances. `limitValue` null = contractual / fair use. */
export const planEntitlements = pgTable(
  'plan_entitlements',
  {
    id: id(),
    planId: text('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    key: text('key').notNull(), // usage metric or feature key e.g. 'feature.ocr', 'retention_days'
    limitValue: bigint('limit_value', { mode: 'number' }),
    enabled: boolean('enabled').notNull().default(true),
    note: text('note'),
  },
  (t) => [uniqueIndex('plan_entitlements_uq').on(t.planId, t.key)],
);

/** Tenant-owned: entitlements materialised at activation (allows per-tenant overrides). */
export const tenantEntitlements = pgTable(
  'tenant_entitlements',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    limitValue: bigint('limit_value', { mode: 'number' }),
    enabled: boolean('enabled').notNull().default(true),
    source: text('source').notNull().default('plan'), // plan | override
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('tenant_entitlements_uq').on(t.tenantId, t.key)],
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    planId: text('plan_id')
      .notNull()
      .references(() => plans.id),
    interval: billingInterval('interval').notNull(),
    status: subscriptionStatus('status').notNull().default('pending'),
    gateway: text('gateway').notNull(),
    gatewayMode: text('gateway_mode').notNull(), // test | live
    gatewaySubscriptionId: text('gateway_subscription_id'),
    gatewayCustomerId: text('gateway_customer_id'),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    currentPeriodStart: ts('current_period_start'),
    currentPeriodEnd: ts('current_period_end'),
    graceUntil: ts('grace_until'),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    cancelledAt: ts('cancelled_at'),
    /** Last gateway event timestamp applied; used to ignore stale out-of-order events. */
    lastEventAt: ts('last_event_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('subscriptions_gateway_id_uq').on(t.gateway, t.gatewaySubscriptionId),
    index('subscriptions_tenant_status_idx').on(t.tenantId, t.status),
  ],
);

export const invoices = pgTable(
  'invoices',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    subscriptionId: uuid('subscription_id').references(() => subscriptions.id),
    gateway: text('gateway').notNull(),
    gatewayInvoiceId: text('gateway_invoice_id').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    taxPaise: bigint('tax_paise', { mode: 'number' }).notNull().default(0),
    currency: text('currency').notNull().default('INR'),
    status: text('status').notNull(), // issued | paid | partially_paid | cancelled | expired
    issuedAt: ts('issued_at'),
    paidAt: ts('paid_at'),
    shortUrl: text('short_url'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('invoices_gateway_uq').on(t.gateway, t.gatewayInvoiceId),
    index('invoices_tenant_idx').on(t.tenantId),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    invoiceId: uuid('invoice_id').references(() => invoices.id),
    subscriptionId: uuid('subscription_id').references(() => subscriptions.id),
    gateway: text('gateway').notNull(),
    gatewayPaymentId: text('gateway_payment_id').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    feePaise: bigint('fee_paise', { mode: 'number' }),
    taxOnFeePaise: bigint('tax_on_fee_paise', { mode: 'number' }),
    status: text('status').notNull(), // authorized | captured | failed | refunded
    method: text('method'),
    failureReason: text('failure_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('payments_gateway_uq').on(t.gateway, t.gatewayPaymentId),
    index('payments_tenant_idx').on(t.tenantId),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    gateway: text('gateway').notNull(),
    gatewayRefundId: text('gateway_refund_id').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    status: text('status').notNull(),
    creditNoteRef: text('credit_note_ref'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('refunds_gateway_uq').on(t.gateway, t.gatewayRefundId)],
);

/** Platform-owned: raw webhook log. Unique (gateway, event_id) is the replay guard. */
export const paymentEvents = pgTable(
  'payment_events',
  {
    id: id(),
    gateway: text('gateway').notNull(),
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    eventCreatedAt: ts('event_created_at'),
    receivedAt: createdAt(),
    processedAt: ts('processed_at'),
    status: text('status').notNull().default('received'), // received | processed | ignored | failed
    error: text('error'),
  },
  (t) => [
    uniqueIndex('payment_events_uq').on(t.gateway, t.eventId),
    index('payment_events_status_idx').on(t.status),
  ],
);

/** Tenant-owned counter row per metric/period. Locked FOR UPDATE for atomic quota checks. */
export const usageCounters = pgTable(
  'usage_counters',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    metric: usageMetric('metric').notNull(),
    periodStart: ts('period_start').notNull(),
    periodEnd: ts('period_end').notNull(),
    used: bigint('used', { mode: 'number' }).notNull().default(0),
    warned80At: ts('warned_80_at'),
    warned100At: ts('warned_100_at'),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('usage_counters_uq').on(t.tenantId, t.metric, t.periodStart)],
);

/** Tenant-owned, append-only usage ledger. Idempotent on (tenant, idempotency_key). */
export const usageLedger = pgTable(
  'usage_ledger',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    metric: usageMetric('metric').notNull(),
    quantity: bigint('quantity', { mode: 'number' }).notNull(),
    periodStart: ts('period_start').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    refType: text('ref_type'),
    refId: text('ref_id'),
    /** Estimated provider cost in micro-INR for unit economics. */
    costMicros: bigint('cost_micros', { mode: 'number' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('usage_ledger_idem_uq').on(t.tenantId, t.idempotencyKey),
    index('usage_ledger_tenant_metric_idx').on(t.tenantId, t.metric, t.createdAt),
  ],
);
