# SocialBot AI — Implementation Plan

Requirement IDs: BRD `B01–B11`, PRD `P01–P09`. Milestones follow PRD §14. Each milestone ships vertical slices with migrations, tests, docs and evidence in `docs/STATUS.md`. Estimates are **engineering estimates for planning, not commitments**.

## Milestone 0 — Foundations (B02, PRD §1, §10–12)

| #   | Task                                                                                | Acceptance criteria                                                      |
| --- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 0.1 | Architecture, ADRs, threat model, data model, API contract                          | Docs in `docs/`; decisions logged                                        |
| 0.2 | pnpm + Turborepo monorepo, TS strict, ESLint, Prettier                              | `pnpm lint`, `pnpm typecheck` pass                                       |
| 0.3 | Env validation (`packages/config`)                                                  | App refuses to boot with missing/invalid env; tests cover it             |
| 0.4 | Docker Compose: Postgres 16 + pgvector, Redis 7, Mailpit                            | `docker compose up` healthy                                              |
| 0.5 | DB schema + migrations + RLS + roles                                                | `pnpm db:migrate` applies cleanly to empty DB; RLS isolation test passes |
| 0.6 | Seed fictional demo tenants                                                         | `pnpm db:seed` idempotent; data clearly fictional                        |
| 0.7 | API skeleton: health, error envelope, request IDs, logging with redaction           | Integration tests pass                                                   |
| 0.8 | CI (GitHub Actions): lint, typecheck, unit, integration (service containers), build | Workflow file present; runs once a repo exists                           |
| 0.9 | README with exact local commands                                                    | Fresh clone → running in documented steps                                |

## Milestone 1 — Marketing, auth, tenancy, billing sandbox (B01, B02, P01, P02)

| #   | Task                                                                                                                                                                | Acceptance criteria                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1.1 | Design system tokens + layout, nav, footer                                                                                                                          | 320–1440+ no overflow; keyboard nav; reduced motion                       |
| 1.2 | Landing page: hero animation, six-step interactive workflow (simulated chat, ingestion, brand studio, install snippet, lead dashboard), pricing, security, FAQ, CTA | Demos use isolated fictional data, never call write APIs                  |
| 1.3 | SEO routes (features/integrations/solutions/pricing/blog/privacy/terms), metadata, canonical, sitemap, robots, OG, Organization + SoftwareApplication JSON-LD       | SEO HTML test asserts server-rendered title/description/canonical/H1      |
| 1.4 | Register / login / logout / email verification / password reset                                                                                                     | argon2id hashes, hashed tokens, rate limited, CSRF on cookie writes       |
| 1.5 | Tenant provisioning, memberships, roles, invitations (expiring)                                                                                                     | Role matrix enforced server-side; tests per role                          |
| 1.6 | Plans & entitlements (server-side, editable), pricing page reads them                                                                                               | Prices labelled _proposed_ until approved                                 |
| 1.7 | Razorpay adapter: subscription checkout (test mode), webhook raw-body HMAC, idempotency, out-of-order reconcile, state machine                                      | Tests: success, failure, duplicate, out-of-order, renewal, cancel, refund |
| 1.8 | Usage ledger + atomic quota check                                                                                                                                   | Concurrency test cannot exceed quota                                      |
| 1.9 | Tenant portal shell: onboarding checklist, billing page, team page                                                                                                  | Every button wired to a real endpoint                                     |

## Milestone 2 — Knowledge + AI (B03, B04, P03, P04)

Signed quarantine uploads, magic-byte/MIME/size checks, scanner adapter (ClamAV), extractors (PDF, DOCX, MD, image OCR adapter), versioning, chunking, embeddings adapter, hybrid retrieval (FTS + pgvector + RRF), citations, deletion, URL crawl with SSRF guard, FAQ CRUD, test console, AI gateway (streaming, fallback, budgets, circuit breaker, structured output, injection defences, abstention), golden multilingual eval set (EN/TA/HI).

## Milestone 3 — Widget, branding, proactive rules (B04, B05, P05, P06-rules)

Loader + iframe, postMessage schema, domain verification (DNS TXT / file / meta), scoped session tokens, SPA context, studio (logo/avatar, fonts, colours, themes, previews, publish/rollback), install snippets per platform, CSP guide, handshake verification, proactive trigger engine with preview.

## Milestone 4 — Inbox, handoff, leads, analytics (B06, B07, B08, B09, P06–P09)

WebSocket inbox, presence, assignment, queues, notes, tags, canned replies, reconnect/replay, transactional handoff, offline callback, lead capture + consent events, summaries (short/detailed), transparent scoring, dedupe, CSV export with formula-injection protection, dealer directory tool, tenant analytics.

## Milestone 5 — Operations & launch readiness (B09, P09, PRD §12)

Super admin (tenants, billing reconciliation, costs, flags, incidents, audit, time-limited support access), export/deletion jobs, alerts, Terraform (staging/prod), CI deploy pipeline, security/load/backup-restore tests, launch checklist, rollback plan. **Stops before production deploy for approval.**

## R2 / R3 (gated)

R2: CRM webhooks (signed, retries, DLQ), routing, segmentation. R3: WhatsApp, SSO, white label, advanced scoring.

## Dependencies & credentials (needed progressively)

| Needed for  | Credential / access                                                               | Status                                                 |
| ----------- | --------------------------------------------------------------------------------- | ------------------------------------------------------ |
| M1 payments | Razorpay **test** key id/secret, webhook secret, plan IDs                         | Not supplied — adapter disabled, fake adapter in tests |
| M1 email    | SMTP host/user/pass, sender domain (SPF/DKIM)                                     | Not supplied — Mailpit locally                         |
| M2 AI       | LLM provider key (Anthropic / OpenAI-compatible / Gemini), embedding provider key | Not supplied                                           |
| M2 OCR      | OCR provider (Google Vision / Tesseract self-hosted)                              | Tesseract local option                                 |
| M2 malware  | ClamAV daemon                                                                     | Compose service                                        |
| M5 cloud    | GCP projects, billing, DNS                                                        | Not supplied                                           |
