# Billing (Razorpay, test mode first)

Status: adapter implemented and tested against an in-memory simulator of the Razorpay endpoints. **Not yet verified against a real Razorpay test account** (credentials not supplied).

## Flow

1. `POST /v1/billing/checkout {planId, interval}` (owner only). Server reads price from `plans`, adds GST, creates (or reuses) the Razorpay plan and a subscription. Returns `keyId` + `subscriptionId` for Razorpay Checkout.
2. Browser completes Checkout. **The browser result is never trusted.** The portal calls `POST /v1/billing/sync`, which fetches the subscription from Razorpay server-side.
3. Razorpay webhooks to `POST /v1/webhooks/payments` (HMAC-SHA256 of the raw body, header `X-Razorpay-Signature`; event id `X-Razorpay-Event-Id`). Events are stored once (`payment_events` unique), then applied.

## State mapping

| Razorpay subscription status                                                                    | Our status (subscription + tenant)               |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| created, authenticated                                                                          | pending (tenant unchanged)                       |
| active                                                                                          | active (entitlements materialised)               |
| pending                                                                                         | past_due                                         |
| halted                                                                                          | grace (grace_until = now + `BILLING_GRACE_DAYS`) |
| paused                                                                                          | suspended                                        |
| cancelled, completed, expired                                                                   | cancelled                                        |
| Grace expiry → suspended via `BillingService.expireGracePeriods()` (scheduled job, see worker). |

## Handled events

`subscription.*`, `invoice.paid`, `refund.*`, `payment.failed`. Others are stored and marked `ignored`.

## Setup for a Razorpay test account

1. Create test API keys; set `PAYMENTS_PROVIDER=razorpay`, `PAYMENTS_MODE=test`, `RAZORPAY_KEY_ID=rzp_test_…`, `RAZORPAY_KEY_SECRET`.
2. Add a webhook to `${API_ORIGIN}/v1/webhooks/payments` with a secret → `RAZORPAY_WEBHOOK_SECRET`. Subscribe to subscription._, invoice.paid, payment.failed, refund._.
3. Enable Subscriptions on the account. Run checkout from the portal; plans are created automatically.
   Live mode is blocked unless `APP_ENV=production`, and needs explicit owner approval.

## Tested (apps/api/test/integration/billing.test.ts)

Plans API; disabled-gateway behaviour; server price + GST; idempotent checkout reuse; client price ignored; contact-sales plan; bad signature rejected and not stored; activation only via verified webhook; duplicate event no-op; out-of-order event reconciled via gateway fetch; renewal; past_due; grace; suspension after grace; end-of-cycle cancel; refund; unknown subscription ignored; concurrent quota (20 parallel, limit 5 → exactly 5); idempotent usage keys.
