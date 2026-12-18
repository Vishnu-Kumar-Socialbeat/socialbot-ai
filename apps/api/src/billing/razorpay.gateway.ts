import { createHmac } from 'node:crypto';
import { safeEqual } from '../common/crypto.js';
import { AppError } from '../common/app-error.js';
import type { GatewaySubscription, PaymentGateway } from './gateway.js';

interface RzpSubscription {
  id: string;
  status: string;
  plan_id: string;
  current_start: number | null;
  current_end: number | null;
  customer_id: string | null;
}

const toDate = (s: number | null) => (s ? new Date(s * 1000) : null);
export const mapRzpSubscription = (s: RzpSubscription): GatewaySubscription => ({
  id: s.id,
  status: s.status,
  planId: s.plan_id,
  currentStart: toDate(s.current_start),
  currentEnd: toDate(s.current_end),
  customerId: s.customer_id ?? null,
});

/**
 * Razorpay REST adapter (Subscriptions API). Uses Basic auth with key id/secret.
 * Webhook verification: HMAC-SHA256 hex of the raw body with the webhook secret, header X-Razorpay-Signature.
 * Endpoint shapes follow Razorpay public docs; verify in sandbox before go-live (docs/BILLING.md).
 */
export class RazorpayGateway implements PaymentGateway {
  readonly name = 'razorpay' as const;

  constructor(
    private readonly cfg: {
      keyId: string;
      keySecret: string;
      webhookSecret: string;
      mode: 'test' | 'live';
      apiBase: string;
    },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get mode() {
    return this.cfg.mode;
  }
  get publicKeyId() {
    return this.cfg.keyId;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.cfg.apiBase}${path}`, {
      method,
      headers: {
        authorization: `Basic ${Buffer.from(`${this.cfg.keyId}:${this.cfg.keySecret}`).toString('base64')}`,
        'content-type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      // Never surface provider error text to clients; caller logs status only.
      throw new AppError('internal_error', `Payment provider request failed (${res.status}).`);
    }
    return (await res.json()) as T;
  }

  async createPlan(input: {
    name: string;
    amountPaise: number;
    period: 'monthly' | 'yearly';
    notes: Record<string, string>;
  }) {
    const r = await this.call<{ id: string }>('POST', '/plans', {
      period: input.period,
      interval: 1,
      item: { name: input.name, amount: input.amountPaise, currency: 'INR' },
      notes: input.notes,
    });
    return { id: r.id };
  }

  async createSubscription(input: { planId: string; totalCount: number; notes: Record<string, string> }) {
    return mapRzpSubscription(
      await this.call<RzpSubscription>('POST', '/subscriptions', {
        plan_id: input.planId,
        total_count: input.totalCount,
        customer_notify: 1,
        notes: input.notes,
      }),
    );
  }

  async fetchSubscription(id: string) {
    return mapRzpSubscription(
      await this.call<RzpSubscription>('GET', `/subscriptions/${encodeURIComponent(id)}`),
    );
  }

  async cancelSubscription(id: string, atCycleEnd: boolean) {
    return mapRzpSubscription(
      await this.call<RzpSubscription>('POST', `/subscriptions/${encodeURIComponent(id)}/cancel`, {
        cancel_at_cycle_end: atCycleEnd ? 1 : 0,
      }),
    );
  }

  verifyWebhook(rawBody: Buffer, signature: string | undefined) {
    if (!signature) return false;
    const expected = createHmac('sha256', this.cfg.webhookSecret).update(rawBody).digest('hex');
    return safeEqual(expected, signature);
  }
}
