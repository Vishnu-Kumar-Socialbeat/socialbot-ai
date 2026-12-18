# Implementation status

Legend: ✅ implemented + tested · 🟡 partial · ⛔ blocked (credentials/decision) · ⬜ not started.
Evidence = command run in the build sandbox and its actual result. Update on every slice.

## Milestone 0 — Foundations

| Item                                                                                                  | State | Evidence                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture, plan, threat model, decisions, data model, API contracts                                | ✅    | `docs/*.md`                                                                                                                                                                                                                            |
| Monorepo (pnpm 10, Turborepo, TS 5.9 strict, ESLint 9, Prettier)                                      | ✅    | `pnpm lint`, `pnpm typecheck`, `pnpm format:check` pass                                                                                                                                                                                |
| Env validation (`packages/config`)                                                                    | ✅    | 5/5 unit tests (missing secret, no secret echo, Razorpay creds, live-mode block, no hard-coded model)                                                                                                                                  |
| DB schema: 47 tables, enums, indexes, pgvector HNSW, generated tsvector                               | ✅    | `drizzle/0000_init.sql` applies to empty DB                                                                                                                                                                                            |
| RLS + roles + grants + security-definer resolvers                                                     | ✅    | `packages/db` integration 10/10: no-context = 0 rows, cross-tenant read/write/update/delete blocked, pooled context does not leak, user-scoped membership view, resolver minimal fields, catalogue/ledger write protection, uuid guard |
| Seed: proposed plans (BRD §4) + 2 fictional demo tenants                                              | ✅    | Ran twice (idempotent); 3 plans, 39 plan entitlements                                                                                                                                                                                  |
| Docker Compose (pgvector pg16, Redis 7.4, Mailpit)                                                    | ✅    | `docker compose up -d --wait` healthy; migrations + RLS tests passed against it with password auth                                                                                                                                     |
| API skeleton (NestJS 12 ESM): health, error envelope, request id, pino redaction, helmet, strict CORS | ✅    | API integration 4/4; built `dist/main.js` boots and `/v1/health/ready` = ok                                                                                                                                                            |
| CI workflow (GitHub Actions)                                                                          | 🟡    | `.github/workflows/ci.yml` written; not yet run (no repo pushed)                                                                                                                                                                       |
| README with local commands                                                                            | ✅    | `README.md`                                                                                                                                                                                                                            |

## Milestone 1 — Marketing, auth, tenancy, billing sandbox

⬜ Not started.

## Blockers / needed from owner

| Need                                                             | For                      | Status                                  |
| ---------------------------------------------------------------- | ------------------------ | --------------------------------------- |
| Private GitHub repo `socialbot-ai` (session cannot create repos) | Push code, run CI        | Requested                               |
| Razorpay TEST key id/secret + webhook secret                     | M1 checkout              | Not supplied (adapter will be disabled) |
| SMTP provider + sender domain                                    | Real verification emails | Not supplied (Mailpit locally)          |
| LLM + embedding provider choice and keys (D-010)                 | M2                       | Open decision                           |
| IdP for OIDC (D-006)                                             | Optional SSO             | Open decision                           |
| GCP projects, region, DNS                                        | M5 staging               | Not supplied                            |
