/** Provider-agnostic payment gateway port. Implemented by Razorpay (real) and a fake (tests only). */
export interface GatewaySubscription {
  id: string;
  status: string; // created | authenticated | active | pending | halted | cancelled | completed | expired | paused
  planId: string;
  currentStart: Date | null;
  currentEnd: Date | null;
  customerId: string | null;
}

export interface PaymentGateway {
  readonly name: 'razorpay';
  readonly mode: 'test' | 'live';
  readonly publicKeyId: string;
  createPlan(input: {
    name: string;
    amountPaise: number;
    period: 'monthly' | 'yearly';
    notes: Record<string, string>;
  }): Promise<{ id: string }>;
  createSubscription(input: {
    planId: string;
    totalCount: number;
    notes: Record<string, string>;
  }): Promise<GatewaySubscription>;
  fetchSubscription(id: string): Promise<GatewaySubscription>;
  cancelSubscription(id: string, atCycleEnd: boolean): Promise<GatewaySubscription>;
  /** Verifies the webhook signature over the exact raw request body. */
  verifyWebhook(rawBody: Buffer, signature: string | undefined): boolean;
}
