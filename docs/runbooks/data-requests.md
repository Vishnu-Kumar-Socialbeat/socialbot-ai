# Data requests

All three flows are self-service for the client in **Settings → Your data**. Staff should guide the client
there rather than act for them. Every step is written to the client's audit log.

## Export (owner only)

- Owner clicks **Prepare export**. The worker builds one zip: every workspace table as JSON lines, leads/FAQs/
  dealers/canned replies also as CSV (lead phone/email decrypted), team list, uploaded files and widget images.
  Hashes, tokens, secrets and embeddings are never included.
- The download link works for 7 days (`EXPORT_RETENTION_DAYS`); the maintenance job then deletes the file.
- Limit: original files over 512 MB in total make the export fail with a clear message. Workaround until a
  streaming writer is built: export knowledge files separately.
- Stuck in "Preparing…" for more than 30 minutes: see [queues.md](queues.md), queue `data-exports`.

## Erase one person (owner or admin)

- Enter the phone or email the person gave and a reason. All matching leads (exact match on the per-workspace
  hash), their chats, visitor sessions, summaries and consent records are deleted immediately.
- Only counts are kept (`deletion_requests.result`, audit `privacy.erased`). The reason text is stored in the
  audit metadata, so it must not contain the person's details; the form says so.
- Backups still contain the data until they expire (retention set in the infrastructure milestone). If a
  restore is ever needed, re-run erasures recorded since the backup time (list from `deletion_requests` where
  `scope='person'`).

## Delete a workspace (owner only)

- Requires typing the workspace name and no running paid subscription (cancel in Billing first).
- Scheduled for 7 days later (`WORKSPACE_DELETION_COOLING_OFF_DAYS`); the owner gets an email and can cancel.
- The maintenance job (every 15 minutes) then purges all content and files and removes team access.
  **Kept on purpose:** the workspace row (name, GSTIN, billing address), subscriptions, invoices, payments,
  refunds, usage ledger and audit log, for tax and accounting records (D-034, retention period to be confirmed
  by finance/legal).
- Check a purge: `select status, result, error from deletion_requests where scope='tenant' order by created_at desc limit 5;`
  A failed purge keeps status `scheduled` with an `error` and retries on the next run.
