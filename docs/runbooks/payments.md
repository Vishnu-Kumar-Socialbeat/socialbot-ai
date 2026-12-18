# Payments

Gateway: Razorpay (sandbox until approved for live; live payments need explicit owner approval).
Webhooks are verified (HMAC), deduplicated by event id and reconciled against the gateway when out of order.

**Notice**: `/admin` overview "Failed payment events (7 days)"; client says they paid but the workspace is
pending or past due.

**Check**

1. `select status, event_type, created_at, error from payment_events where tenant_id = '<id>' order by created_at desc limit 20;`
2. Client portal Billing has **Sync with gateway**; it fetches the subscription from Razorpay and applies it.
3. Razorpay dashboard: webhook delivery log for the endpoint `/v1/webhooks/payments`.

**Act**

- Webhook secret mismatch (all events failing signature): rotate per [secrets.md](secrets.md), then ask
  Razorpay to resend, or have clients press Sync.
- Never mark a workspace active by hand without a confirmed gateway payment. If unavoidable (gateway outage,
  confirmed by finance), record the reason in the audit log via `/admin` reactivation.
