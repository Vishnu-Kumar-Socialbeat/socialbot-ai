# API contracts — v1

Base: `${API_ORIGIN}/v1`. JSON only. Zod schemas in `packages/contracts` are the executable contract; an OpenAPI document is generated from them (M1 task 1.9, `GET /v1/openapi.json` in non-production).

## Conventions

- **Errors**: `{ "error": { "code", "message", "requestId", "details?" } }`. Codes: `bad_request, validation_failed, unauthenticated, forbidden, not_found, conflict, rate_limited, quota_exceeded, payment_required, feature_disabled, integration_not_configured, csrf_failed, internal_error`. Provider/internal errors are never returned.
- **Auth (portal)**: `sb_session` httpOnly cookie (Secure in non-local, SameSite=Lax). Writes require `x-csrf-token` (from `GET /me`).
- **Auth (widget)**: `Authorization: Bearer <widget session token>` issued by `POST /widget/session`, 15-min TTL, bound to bot + origin.
- **Tenant scope**: from session's active membership or widget token. Never from body/query.
- **Pagination**: `?cursor=&limit=` → `{ items, nextCursor }`.
- **Idempotency**: `Idempotency-Key` header on POSTs that create billable or external effects (checkout, lead export, messages use `clientId`).
- **Rate limits**: Redis sliding window per IP + per account/tenant; `429` with `retry-after`.

## Endpoints and permissions

Status: ✅ implemented & tested · 🟡 in progress · ⬜ planned (milestone)

| Method & path                                                                                                                                               | Auth                              | Permission                         | Status   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------- | -------- |
| GET /health/live, /health/ready                                                                                                                             | public                            | —                                  | ✅ M0    |
| POST /auth/register                                                                                                                                         | public, rate-limited, honeypot    | —                                  | ⬜ M1    |
| POST /auth/verify-email, /auth/resend-verification                                                                                                          | public, rate-limited              | —                                  | ⬜ M1    |
| POST /auth/login, /auth/logout                                                                                                                              | public / session                  | —                                  | ⬜ M1    |
| POST /auth/forgot-password, /auth/reset-password                                                                                                            | public, rate-limited              | —                                  | ⬜ M1    |
| GET /me                                                                                                                                                     | session                           | —                                  | ⬜ M1    |
| POST /me/switch-tenant                                                                                                                                      | session                           | membership                         | ⬜ M1    |
| POST /tenants                                                                                                                                               | session (verified)                | — (creates owner membership)       | ⬜ M1    |
| PATCH /tenant                                                                                                                                               | session                           | tenant.update                      | ⬜ M1    |
| GET /members, POST /invitations, PATCH /members/:id, DELETE /members/:id                                                                                    | session                           | members.*                          | ⬜ M1    |
| POST /invitations/accept                                                                                                                                    | public token                      | —                                  | ⬜ M1    |
| GET /plans                                                                                                                                                  | public                            | —                                  | ⬜ M1    |
| GET /billing/status, GET /billing/usage, GET /billing/invoices                                                                                              | session                           | billing.read                       | ⬜ M1    |
| POST /billing/checkout                                                                                                                                      | session                           | billing.manage                     | ⬜ M1    |
| POST /billing/cancel                                                                                                                                        | session                           | billing.manage                     | ⬜ M1    |
| POST /webhooks/payments                                                                                                                                     | HMAC signature on raw body        | —                                  | ⬜ M1    |
| POST /bots, GET /bots, PATCH /bots/:id/draft, POST /bots/:id/publish, POST /bots/:id/rollback                                                               | session                           | bots.*                             | ⬜ M3    |
| POST /domains, POST /domains/:id/verify, DELETE /domains/:id                                                                                                | session                           | domains.manage                     | ⬜ M3    |
| POST /knowledge/uploads, POST /knowledge/:id/index, GET /knowledge, DELETE /knowledge/:id, POST /knowledge/urls, CRUD /knowledge/faqs, POST /knowledge/test | session                           | knowledge.*                        | ⬜ M2    |
| GET /conversations, GET /conversations/:id, POST /conversations/:id/assign, /handoff, /release, /messages, /notes, /tags                                    | session                           | inbox.*                            | ⬜ M4    |
| WS /realtime (Socket.IO)                                                                                                                                    | session cookie                    | inbox.read_*                       | ⬜ M4    |
| GET /leads, GET /leads/:id, PATCH /leads/:id, POST /leads/export                                                                                            | session                           | leads.*                            | ⬜ M4    |
| GET /analytics                                                                                                                                              | session                           | analytics.read                     | ⬜ M4    |
| GET /widget/config?bot=                                                                                                                                     | public, origin-checked, cacheable | —                                  | ⬜ M3    |
| POST /widget/session                                                                                                                                        | public, verified origin           | —                                  | ⬜ M3    |
| POST /widget/messages (SSE)                                                                                                                                 | widget token                      | —                                  | ⬜ M2/M3 |
| POST /widget/context, /widget/consent, /widget/lead                                                                                                         | widget token                      | —                                  | ⬜ M3/M4 |
| /admin/* (tenants, subscriptions, reconciliation, costs, flags, audit, support-access)                                                                      | session + platform role (+MFA)    | platform_admin / finance / support | ⬜ M5    |

## Role → permission matrix

Defined in `packages/contracts/src/permissions.ts` (tested). Summary:

| Permission                                                                              | owner | admin | supervisor | agent | sales | analyst |
| --------------------------------------------------------------------------------------- | :---: | :---: | :--------: | :---: | :---: | :-----: |
| billing.manage                                                                          |   ✔   |       |            |       |       |         |
| billing.read, members.manage, bots.manage, knowledge.manage, domains.manage, audit.read |   ✔   |   ✔   |            |       |       |         |
| inbox.read_all, inbox.assign                                                            |   ✔   |   ✔   |     ✔      |       |       |         |
| inbox.reply, inbox.read_assigned                                                        |   ✔   |   ✔   |     ✔      |   ✔   |       |         |
| leads.read, leads.update                                                                |   ✔   |   ✔   |     ✔      |       |   ✔   |         |
| leads.export                                                                            |   ✔   |   ✔   |            |       |   ✔   |         |
| analytics.read                                                                          |   ✔   |   ✔   |     ✔      |       |       |    ✔    |
