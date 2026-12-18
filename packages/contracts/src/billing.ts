import { z } from 'zod';

export const BillingInterval = z.enum(['monthly', 'annual']);
export const PlanId = z.enum(['starter', 'growth', 'enterprise']);

export const PublicPlan = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  currency: z.literal('INR'),
  priceMonthlyPaise: z.number().int(),
  priceAnnualPaise: z.number().int(),
  isProposed: z.boolean(),
  isContactSales: z.boolean(),
  features: z.array(z.string()),
  limits: z.record(z.string(), z.number().nullable()),
  flags: z.record(z.string(), z.boolean()),
});
export type PublicPlan = z.infer<typeof PublicPlan>;

export const CheckoutRequest = z.object({ planId: PlanId, interval: BillingInterval });
export const CheckoutResponse = z.object({
  provider: z.literal('razorpay'),
  mode: z.enum(['test', 'live']),
  keyId: z.string(),
  subscriptionId: z.string(),
  amountPaise: z.number().int(),
  planName: z.string(),
  prefill: z.object({ name: z.string(), email: z.string() }),
});

export const BillingStatus = z.object({
  paymentsEnabled: z.boolean(),
  mode: z.enum(['test', 'live']).nullable(),
  tenantStatus: z.string(),
  subscription: z
    .object({
      planId: z.string(),
      interval: BillingInterval,
      status: z.string(),
      currentPeriodEnd: z.string().nullable(),
      cancelAtPeriodEnd: z.boolean(),
    })
    .nullable(),
});

export const UsageItem = z.object({
  metric: z.string(),
  used: z.number(),
  limit: z.number().nullable(),
  percent: z.number().nullable(),
  periodStart: z.string(),
  periodEnd: z.string(),
});
