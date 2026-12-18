import { Inject, Injectable, Optional } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { schema, withScope, withTenant, type DbHandle, type Tx } from '@socialbot/db';
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { AppError } from '../common/app-error.js';
import { sha256 } from '../common/crypto.js';
import type { Logger } from '../common/logger.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { DB, ENV, LOGGER, PAYMENTS } from '../infra/tokens.js';
import { EntitlementsService } from '../tenants/entitlements.service.js';
import type { GatewaySubscription, PaymentGateway } from './gateway.js';
import { mapRzpSubscription } from './razorpay.gateway.js';

type SubStatus = (typeof schema.subscriptionStatus.enumValues)[number];

/** Gateway subscription status → our subscription/tenant status (PRD §4 state set). */
export function mapGatewayStatus(s: string): SubStatus {
  switch (s) {
    case 'active':
      return 'active';
    case 'pending':
      return 'past_due';
    case 'halted':
      return 'grace';
    case 'paused':
      return 'suspended';
    case 'cancelled':
    case 'completed':
    case 'expired':
      return 'cancelled';
    default: // created | authenticated
      return 'pending';
  }
}

export const withGst = (paise: number, bps: number) => paise + Math.round((paise * bps) / 10_000);

interface RzpEvent {
  event: string;
  created_at?: number;
  payload?: {
    subscription?: { entity: Parameters<typeof mapRzpSubscription>[0] };
    payment?: {
      entity: {
        id: string;
        amount: number;
        status: string;
        method?: string;
        fee?: number;
        tax?: number;
        invoice_id?: string | null;
        error_description?: string | null;
      };
    };
    invoice?: {
      entity: {
        id: string;
        subscription_id?: string | null;
        amount: number;
        tax_amount?: number | null;
        status: string;
        short_url?: string | null;
        issued_at?: number | null;
        paid_at?: number | null;
      };
    };
    refund?: { entity: { id: string; payment_id: string; amount: number; status: string } };
  };
}

@Injectable()
export class BillingService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(ENV) private readonly env: ApiEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Optional() @Inject(PAYMENTS) private readonly gateway: PaymentGateway | null,
    private readonly ents: EntitlementsService,
    private readonly audit: AuditService,
  ) {}

  get paymentsEnabled() {
    return !!this.gateway;
  }

  private requireGateway(): PaymentGateway {
    if (!this.gateway) {
      throw new AppError(
        'integration_not_configured',
        'Online payments are not configured yet. Contact us to activate your plan.',
      );
    }
    return this.gateway;
  }

  /** Public plan catalogue with limits. Prices come from the database, never from the client. */
  async listPlans() {
    const plans = await this.dbh.db
      .select()
      .from(schema.plans)
      .where(and(eq(schema.plans.isActive, true), eq(schema.plans.isPublic, true)))
      .orderBy(schema.plans.sortOrder);
    const ents = await this.dbh.db.select().from(schema.planEntitlements);
    return plans.map((p) => {
      const mine = ents.filter((e) => e.planId === p.id);
      return {
        id: p.id,
        name: p.name,
        description: p.description,
        currency: 'INR' as const,
        priceMonthlyPaise: p.priceMonthlyPaise,
        priceAnnualPaise: p.priceAnnualPaise,
        isProposed: p.isProposed,
        isContactSales: p.isContactSales,
        features: p.features,
        gstRateBps: this.env.GST_RATE_BPS,
        limits: Object.fromEntries(
          mine.filter((e) => !e.key.startsWith('feature.')).map((e) => [e.key, e.limitValue]),
        ),
        flags: Object.fromEntries(
          mine.filter((e) => e.key.startsWith('feature.')).map((e) => [e.key.slice(8), e.enabled]),
        ),
      };
    });
  }

  private async gatewayPlanId(
    gw: PaymentGateway,
    plan: typeof schema.plans.$inferSelect,
    interval: 'monthly' | 'annual',
  ) {
    const key = `${gw.name}:${gw.mode}:${interval}`;
    if (plan.gatewayPlanIds[key]) return plan.gatewayPlanIds[key];
    const base = interval === 'monthly' ? plan.priceMonthlyPaise : plan.priceAnnualPaise;
    const created = await gw.createPlan({
      name: `SocialBot AI ${plan.name} (${interval})`,
      amountPaise: withGst(base, this.env.GST_RATE_BPS),
      period: interval === 'monthly' ? 'monthly' : 'yearly',
      notes: {
        plan_id: plan.id,
        interval,
        price_excl_gst_paise: String(base),
        gst_bps: String(this.env.GST_RATE_BPS),
      },
    });
    await this.dbh.db.execute(sql`select set_plan_gateway_id(${plan.id}, ${key}, ${created.id})`);
    // Re-read in case a concurrent request stored a different id first; the first stored id wins.
    const [fresh] = await this.dbh.db.select().from(schema.plans).where(eq(schema.plans.id, plan.id));
    return fresh!.gatewayPlanIds[key]!;
  }

  async checkout(a: AuthContext, planId: string, interval: 'monthly' | 'annual', requestId: string) {
    const gw = this.requireGateway();
    const tenantId = a.tenant!.id;
    const [plan] = await this.dbh.db
      .select()
      .from(schema.plans)
      .where(and(eq(schema.plans.id, planId), eq(schema.plans.isActive, true)));
    if (!plan) throw new AppError('not_found', 'Plan not found.');
    if (plan.isContactSales)
      throw new AppError('conflict', 'This plan is set up with our sales team. Contact us to get started.');

    const existing = await withTenant(this.dbh.db, tenantId, (tx) =>
      tx
        .select()
        .from(schema.subscriptions)
        .where(inArray(schema.subscriptions.status, ['pending', 'active', 'past_due', 'grace']))
        .orderBy(desc(schema.subscriptions.createdAt)),
    );
    if (existing.some((s) => s.status !== 'pending')) {
      throw new AppError('conflict', 'This workspace already has a subscription. Manage it from Billing.');
    }
    // Idempotent: reuse a recent pending checkout for the same plan/interval instead of creating duplicates.
    const reusable = existing.find(
      (s) =>
        s.planId === planId &&
        s.interval === interval &&
        s.gatewayMode === gw.mode &&
        Date.now() - s.createdAt.getTime() < 30 * 60_000,
    );
    const amountPaise = withGst(
      interval === 'monthly' ? plan.priceMonthlyPaise : plan.priceAnnualPaise,
      this.env.GST_RATE_BPS,
    );
    let gatewaySubscriptionId = reusable?.gatewaySubscriptionId ?? null;
    if (!gatewaySubscriptionId) {
      const gPlan = await this.gatewayPlanId(gw, plan, interval);
      const sub = await gw.createSubscription({
        planId: gPlan,
        totalCount: interval === 'monthly' ? 120 : 10,
        notes: { tenant_id: tenantId, plan_id: planId, interval },
      });
      gatewaySubscriptionId = sub.id;
      await withTenant(this.dbh.db, tenantId, async (tx) => {
        await tx.insert(schema.subscriptions).values({
          tenantId,
          planId,
          interval,
          status: 'pending',
          gateway: gw.name,
          gatewayMode: gw.mode,
          gatewaySubscriptionId: sub.id,
          amountPaise,
        });
        await this.audit.record(tx, {
          tenantId,
          actorUserId: a.user.id,
          actorType: 'user',
          action: 'billing.checkout_started',
          metadata: { planId, interval, mode: gw.mode },
          requestId,
        });
      });
    }
    return {
      provider: gw.name,
      mode: gw.mode,
      keyId: gw.publicKeyId,
      subscriptionId: gatewaySubscriptionId,
      amountPaise,
      planName: plan.name,
      prefill: { name: a.user.name, email: a.user.email },
    };
  }

  async status(a: AuthContext) {
    return withTenant(this.dbh.db, a.tenant!.id, async (tx) => {
      const [t] = await tx
        .select({ status: schema.tenants.status, graceUntil: schema.tenants.graceUntil })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, a.tenant!.id));
      const [s] = await tx
        .select()
        .from(schema.subscriptions)
        .orderBy(desc(schema.subscriptions.createdAt))
        .limit(1);
      return {
        paymentsEnabled: this.paymentsEnabled,
        mode: this.gateway?.mode ?? null,
        tenantStatus: t!.status,
        graceUntil: t!.graceUntil?.toISOString() ?? null,
        subscription: s
          ? {
              planId: s.planId,
              interval: s.interval,
              status: s.status,
              amountPaise: s.amountPaise,
              currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
              cancelAtPeriodEnd: s.cancelAtPeriodEnd,
            }
          : null,
      };
    });
  }

  listInvoices(a: AuthContext) {
    return withTenant(this.dbh.db, a.tenant!.id, (tx) =>
      tx
        .select({
          id: schema.invoices.id,
          amountPaise: schema.invoices.amountPaise,
          taxPaise: schema.invoices.taxPaise,
          status: schema.invoices.status,
          issuedAt: schema.invoices.issuedAt,
          paidAt: schema.invoices.paidAt,
          url: schema.invoices.shortUrl,
        })
        .from(schema.invoices)
        .orderBy(desc(schema.invoices.createdAt))
        .limit(100),
    );
  }

  /** Server-to-gateway reconciliation for the current tenant (used after checkout returns, and by the job). */
  async sync(tenantId: string) {
    const gw = this.requireGateway();
    const subs = await withTenant(this.dbh.db, tenantId, (tx) =>
      tx
        .select()
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.gateway, gw.name))
        .orderBy(desc(schema.subscriptions.createdAt))
        .limit(1),
    );
    const s = subs[0];
    if (!s?.gatewaySubscriptionId) return;
    const remote = await gw.fetchSubscription(s.gatewaySubscriptionId);
    await withTenant(this.dbh.db, tenantId, async (tx) => {
      const [locked] = await tx
        .select()
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.id, s.id))
        .for('update');
      await this.applyGatewayState(tx, locked!, remote, null, 'reconcile');
    });
  }

  async cancel(a: AuthContext, requestId: string) {
    const gw = this.requireGateway();
    const tenantId = a.tenant!.id;
    const [s] = await withTenant(this.dbh.db, tenantId, (tx) =>
      tx
        .select()
        .from(schema.subscriptions)
        .where(inArray(schema.subscriptions.status, ['active', 'past_due', 'grace']))
        .limit(1),
    );
    if (!s?.gatewaySubscriptionId) throw new AppError('not_found', 'No active subscription to cancel.');
    await gw.cancelSubscription(s.gatewaySubscriptionId, true);
    await withTenant(this.dbh.db, tenantId, async (tx) => {
      await tx
        .update(schema.subscriptions)
        .set({ cancelAtPeriodEnd: true })
        .where(eq(schema.subscriptions.id, s.id));
      await this.audit.record(tx, {
        tenantId,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'billing.cancel_requested',
        requestId,
      });
    });
  }

  /** Applies authoritative gateway state. Caller holds the subscription row lock. */
  private async applyGatewayState(
    tx: Tx,
    sub: typeof schema.subscriptions.$inferSelect,
    g: GatewaySubscription,
    eventAt: Date | null,
    source: string,
  ) {
    const status = mapGatewayStatus(g.status);
    const graceUntil =
      status === 'grace'
        ? (sub.graceUntil ?? new Date(Date.now() + this.env.BILLING_GRACE_DAYS * 86_400_000))
        : null;
    await tx
      .update(schema.subscriptions)
      .set({
        status,
        currentPeriodStart: g.currentStart ?? sub.currentPeriodStart,
        currentPeriodEnd: g.currentEnd ?? sub.currentPeriodEnd,
        gatewayCustomerId: g.customerId ?? sub.gatewayCustomerId,
        graceUntil,
        cancelledAt: status === 'cancelled' ? (sub.cancelledAt ?? new Date()) : null,
        lastEventAt: eventAt && (!sub.lastEventAt || eventAt > sub.lastEventAt) ? eventAt : sub.lastEventAt,
      })
      .where(eq(schema.subscriptions.id, sub.id));
    // A pending checkout must never downgrade a tenant that is active on another subscription.
    if (status !== 'pending') {
      await tx
        .update(schema.tenants)
        .set({ status, graceUntil, suspendedAt: status === 'suspended' ? new Date() : null })
        .where(eq(schema.tenants.id, sub.tenantId));
    }
    if (status === 'active') await this.ents.materialise(tx, sub.tenantId, sub.planId);
    if (status !== mapGatewayStatus('created') || sub.status !== status) {
      await this.audit.record(tx, {
        tenantId: sub.tenantId,
        actorType: source === 'reconcile' ? 'system' : 'webhook',
        action: 'billing.subscription_state',
        metadata: { from: sub.status, to: status, gatewayStatus: g.status, source },
      });
    }
  }

  /**
   * Webhook entry point. Verifies signature on the raw body, dedupes by event id, applies state transactionally.
   * Returns quickly; throws on processing failure so the gateway retries (the stored event is then reprocessed).
   */
  async handleWebhook(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    eventIdHeader: string | undefined,
  ) {
    const gw = this.requireGateway();
    if (!rawBody || !gw.verifyWebhook(rawBody, signature)) {
      this.log.warn({ hasBody: !!rawBody }, 'payment webhook rejected: invalid signature');
      throw new AppError('bad_request', 'Invalid signature.');
    }
    let evt: RzpEvent;
    try {
      evt = JSON.parse(rawBody.toString('utf8')) as RzpEvent;
    } catch {
      throw new AppError('bad_request', 'Invalid payload.');
    }
    const eventId =
      eventIdHeader && eventIdHeader.length <= 100
        ? eventIdHeader
        : `sha256:${sha256(rawBody.toString('utf8'))}`;
    const eventAt = evt.created_at ? new Date(evt.created_at * 1000) : null;

    const inserted = await this.dbh.db
      .insert(schema.paymentEvents)
      .values({
        gateway: gw.name,
        eventId,
        eventType: evt.event,
        payload: evt as unknown as Record<string, unknown>,
        eventCreatedAt: eventAt,
      })
      .onConflictDoNothing()
      .returning({ id: schema.paymentEvents.id });
    let rowId = inserted[0]?.id;
    if (!rowId) {
      const [prev] = await this.dbh.db
        .select()
        .from(schema.paymentEvents)
        .where(and(eq(schema.paymentEvents.gateway, gw.name), eq(schema.paymentEvents.eventId, eventId)));
      if (prev && (prev.status === 'processed' || prev.status === 'ignored'))
        return { status: 'duplicate' as const };
      rowId = prev!.id; // previously failed: reprocess
    }

    try {
      const { outcome, tenantId } = await this.process(gw, evt, eventAt);
      await this.dbh.db
        .update(schema.paymentEvents)
        .set({ status: outcome, processedAt: new Date(), tenantId: tenantId ?? null, error: null })
        .where(eq(schema.paymentEvents.id, rowId));
      return { status: outcome };
    } catch (err) {
      await this.dbh.db
        .update(schema.paymentEvents)
        .set({ status: 'failed', error: (err as Error).message.slice(0, 500) })
        .where(eq(schema.paymentEvents.id, rowId));
      throw err;
    }
  }

  private async process(
    gw: PaymentGateway,
    evt: RzpEvent,
    eventAt: Date | null,
  ): Promise<{ outcome: 'processed' | 'ignored'; tenantId?: string }> {
    const p = evt.payload ?? {};
    const subEntity = p.subscription?.entity;
    if (evt.event.startsWith('subscription.') && subEntity) {
      const r = await this.dbh.db.execute<{ tenant_id: string; subscription_id: string }>(
        sql`select * from resolve_subscription_tenant(${gw.name}, ${subEntity.id})`,
      );
      const ref = r.rows[0];
      if (!ref) return { outcome: 'ignored' };
      // Network call (only for stale events) happens before the transaction to keep locks short.
      let authoritative: GatewaySubscription | null = null;
      const [peek] = await withTenant(this.dbh.db, ref.tenant_id, (tx) =>
        tx
          .select({ lastEventAt: schema.subscriptions.lastEventAt })
          .from(schema.subscriptions)
          .where(eq(schema.subscriptions.id, ref.subscription_id)),
      );
      const stale = !!(eventAt && peek?.lastEventAt && eventAt < peek.lastEventAt);
      if (stale) authoritative = await gw.fetchSubscription(subEntity.id);

      await withTenant(this.dbh.db, ref.tenant_id, async (tx) => {
        const [sub] = await tx
          .select()
          .from(schema.subscriptions)
          .where(eq(schema.subscriptions.id, ref.subscription_id))
          .for('update');
        await this.applyGatewayState(
          tx,
          sub!,
          authoritative ?? mapRzpSubscription(subEntity),
          eventAt,
          stale ? 'reconcile' : 'webhook',
        );
        const pay = p.payment?.entity;
        if (pay) await this.upsertPayment(tx, gw, ref.tenant_id, ref.subscription_id, pay);
      });
      return { outcome: 'processed', tenantId: ref.tenant_id };
    }
    if (evt.event === 'invoice.paid' && p.invoice?.entity.subscription_id) {
      const inv = p.invoice.entity;
      const r = await this.dbh.db.execute<{ tenant_id: string; subscription_id: string }>(
        sql`select * from resolve_subscription_tenant(${gw.name}, ${inv.subscription_id!})`,
      );
      const ref = r.rows[0];
      if (!ref) return { outcome: 'ignored' };
      await withTenant(this.dbh.db, ref.tenant_id, async (tx) => {
        const values = {
          tenantId: ref.tenant_id,
          subscriptionId: ref.subscription_id,
          gateway: gw.name,
          gatewayInvoiceId: inv.id,
          amountPaise: inv.amount,
          taxPaise: inv.tax_amount ?? 0,
          status: inv.status,
          shortUrl: inv.short_url ?? null,
          issuedAt: inv.issued_at ? new Date(inv.issued_at * 1000) : null,
          paidAt: inv.paid_at ? new Date(inv.paid_at * 1000) : null,
        };
        await tx
          .insert(schema.invoices)
          .values(values)
          .onConflictDoUpdate({
            target: [schema.invoices.gateway, schema.invoices.gatewayInvoiceId],
            set: { status: values.status, paidAt: values.paidAt, shortUrl: values.shortUrl },
          });
        const pay = p.payment?.entity;
        if (pay) await this.upsertPayment(tx, gw, ref.tenant_id, ref.subscription_id, pay);
      });
      return { outcome: 'processed', tenantId: ref.tenant_id };
    }
    if (evt.event.startsWith('refund.') && p.refund) {
      const rf = p.refund.entity;
      const r = await this.dbh.db.execute<{ tenant_id: string; payment_id: string }>(
        sql`select * from resolve_payment_tenant(${gw.name}, ${rf.payment_id})`,
      );
      const ref = r.rows[0];
      if (!ref) return { outcome: 'ignored' };
      await withTenant(this.dbh.db, ref.tenant_id, async (tx) => {
        await tx
          .insert(schema.refunds)
          .values({
            tenantId: ref.tenant_id,
            paymentId: ref.payment_id,
            gateway: gw.name,
            gatewayRefundId: rf.id,
            amountPaise: rf.amount,
            status: rf.status,
          })
          .onConflictDoNothing();
        if (rf.status === 'processed') {
          await tx
            .update(schema.payments)
            .set({ status: 'refunded' })
            .where(eq(schema.payments.id, ref.payment_id));
        }
        await this.audit.record(tx, {
          tenantId: ref.tenant_id,
          actorType: 'webhook',
          action: 'billing.refund',
          metadata: { amountPaise: rf.amount, status: rf.status },
        });
      });
      return { outcome: 'processed', tenantId: ref.tenant_id };
    }
    if (evt.event === 'payment.failed' && p.payment) {
      // Failed payments never activate service. Subscription state follows via subscription.pending/halted.
      const pay = p.payment.entity;
      const r = await this.dbh.db.execute<{ tenant_id: string; payment_id: string }>(
        sql`select * from resolve_payment_tenant(${gw.name}, ${pay.id})`,
      );
      const ref = r.rows[0];
      if (ref) {
        await withTenant(this.dbh.db, ref.tenant_id, (tx) =>
          tx
            .update(schema.payments)
            .set({ status: 'failed', failureReason: pay.error_description ?? null })
            .where(eq(schema.payments.id, ref.payment_id)),
        );
        return { outcome: 'processed', tenantId: ref.tenant_id };
      }
      return { outcome: 'ignored' };
    }
    return { outcome: 'ignored' };
  }

  private async upsertPayment(
    tx: Tx,
    gw: PaymentGateway,
    tenantId: string,
    subscriptionId: string,
    pay: NonNullable<NonNullable<RzpEvent['payload']>['payment']>['entity'],
  ) {
    await tx
      .insert(schema.payments)
      .values({
        tenantId,
        subscriptionId,
        gateway: gw.name,
        gatewayPaymentId: pay.id,
        amountPaise: pay.amount,
        feePaise: pay.fee ?? null,
        taxOnFeePaise: pay.tax ?? null,
        status: pay.status,
        method: pay.method ?? null,
        failureReason: pay.error_description ?? null,
      })
      .onConflictDoUpdate({
        target: [schema.payments.gateway, schema.payments.gatewayPaymentId],
        set: { status: pay.status, feePaise: pay.fee ?? null, taxOnFeePaise: pay.tax ?? null },
      });
  }

  /** Job: suspend tenants whose grace period ended. Read-only export stays available (BRD §3). */
  async expireGracePeriods() {
    const r = await this.dbh.db.execute<{ tenant_id: string }>(
      sql`select tenant_id from tenants_with_expired_grace()`,
    );
    for (const { tenant_id } of r.rows) {
      await withTenant(this.dbh.db, tenant_id, async (tx) => {
        const res = await tx
          .update(schema.tenants)
          .set({ status: 'suspended', suspendedAt: new Date() })
          .where(
            and(
              eq(schema.tenants.id, tenant_id),
              eq(schema.tenants.status, 'grace'),
              gt(sql`now()`, schema.tenants.graceUntil),
            ),
          )
          .returning({ id: schema.tenants.id });
        if (res.length) {
          await tx
            .update(schema.subscriptions)
            .set({ status: 'suspended' })
            .where(eq(schema.subscriptions.status, 'grace'));
          await this.audit.record(tx, {
            tenantId: tenant_id,
            actorType: 'system',
            action: 'billing.suspended_after_grace',
          });
        }
      });
    }
    return r.rows.length;
  }

  /** Exposed for scope-aware callers in other modules. */
  scope<T>(tenantId: string, userId: string | null, fn: (tx: Tx) => Promise<T>) {
    return withScope(this.dbh.db, { tenantId, userId }, fn);
  }
}
