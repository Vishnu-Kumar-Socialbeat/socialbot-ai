# Incident response

**Severity**

- **SEV1**: widget not answering for many clients, data exposed across workspaces, payments charged wrongly.
- **SEV2**: one feature down for many clients (inbox live updates, uploads, exports), or one large client fully down.
- **SEV3**: degraded or single-client issue with a workaround.

**First 15 minutes**

1. Name an incident lead and open a channel/thread. Write down the start time (IST).
2. Check `GET /v1/health/ready` on the API. It reports database and Redis.
3. Open the admin console overview (`/admin`): failed knowledge jobs, failed payment events, chats waiting,
   background job queues.
4. Search logs by `requestId` from any error a client reports (every error response carries one).
5. Decide: roll back the last release (see deploy runbook, M5c) or mitigate in place.

**Suspected cross-workspace data exposure (always SEV1)**

1. Suspend the affected workspaces from `/admin` → Workspaces → Suspend (reason is logged). Their widgets stop at once.
2. Preserve logs; do not delete data.
3. Check the RLS test suite still passes on the release (`pnpm --filter @socialbot/db test:integration`).
4. Legal/privacy owner decides on notification duties (DPDP Act). Do not contact clients before that decision.

**Mitigation switches**

- Per-workspace or global feature flags: `/admin` → Feature flags.
- AI provider problems: see [ai-provider.md](ai-provider.md).

**Close**

- Confirm the symptom is gone for at least 30 minutes.
- Write a short review within 5 working days: timeline, cause, what detected it, follow-up actions with owners.
