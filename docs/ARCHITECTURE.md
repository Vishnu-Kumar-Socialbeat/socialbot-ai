# SocialBot AI — Architecture

Source of truth: `BRD_v2.0.md`, `PRD_v2.0.md` (copied into `docs/source/`). Decisions and deviations are logged in `docs/decisions.md`. Everything marked _proposed_ in those documents (prices, cloud, SLOs, timelines) is treated as configuration, not a commitment.

## 1. System context

```
                 ┌──────────────────────── Customer website (any origin) ───────────────────────┐
 Visitor ──────► │  <script src="https://cdn.<domain>/w/loader.js" data-bot="bot_pub_…">        │
                 │      └─► sandboxed <iframe src="https://widget.<domain>/frame?bot=…">        │
                 └───────────────┬──────────────────────────────────────────────────────────────┘
                                 │ HTTPS (scoped widget session token, SSE stream)
                                 ▼
 Tenant users ─► apps/web (Next.js) ──────► apps/api (NestJS, /v1) ──────► PostgreSQL 16 + pgvector (RLS)
 Platform admin   marketing, /app, /admin     REST + SSE + WebSocket   ├──► Redis (BullMQ queues, rate limits, pub/sub)
                                              │                        ├──► Object storage (quarantine / clean buckets)
                                              │                        ├──► Payment gateway (Razorpay adapter)
                                              │                        ├──► Email (SMTP adapter; Mailpit locally)
                                              ▼                        └──► LLM / embedding / OCR providers (adapters)
                                        apps/worker (BullMQ)
                                        ingestion, embeddings, summaries, reconciliation, retention jobs
```

## 2. Components

| Component            | Tech                                                                      | Responsibility                                                                                                                                                   | Scales by                                              |
| -------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `apps/web`           | Next.js 16 App Router, React 19, Tailwind 4                               | Public SEO site (SSG/ISR), tenant portal `/app/*`, platform admin `/admin/*` (noindex). Talks to API through server-side fetch + browser fetch with cookie auth. | Stateless, Cloud Run                                   |
| `apps/api`           | NestJS 12, Express adapter, Zod validation                                | All business logic, auth, RBAC, billing, widget public API, SSE streaming, WebSocket inbox gateway, webhooks. Sets `app.tenant_id` per transaction for RLS.      | Stateless, Cloud Run (min instances ≥1 for websockets) |
| `apps/worker`        | Node + BullMQ                                                             | Ingestion pipeline (scan → extract/OCR → chunk → embed → publish), summaries & lead scoring, payment reconciliation, retention/deletion, email delivery retries. | Queue depth                                            |
| `apps/widget`        | Vanilla TS loader (<30 KB gz target) + Preact iframe app, built with Vite | Loader injects launcher + sandboxed iframe; iframe holds chat UI; postMessage bridge with origin + schema checks.                                                | CDN static                                             |
| `packages/db`        | Drizzle ORM, SQL migrations, RLS policies                                 | Schema, migrations, tenant-scoped transaction helper, seed (fictional tenants only).                                                                             | —                                                      |
| `packages/contracts` | Zod 4                                                                     | Request/response schemas shared by web, api, widget; error envelope; OpenAPI generation source.                                                                  | —                                                      |
| `packages/config`    | Zod                                                                       | Typed, validated environment per app; fails fast on boot.                                                                                                        | —                                                      |
| `packages/ai`        | TS                                                                        | Provider-agnostic gateway: chat (Anthropic / OpenAI-compatible / Gemini adapters), embeddings, fallback, budgets, circuit breaker, structured output.            | —                                                      |
| `packages/ui`        | TS + CSS tokens                                                           | Design tokens (white/ink/blue/violet), shared primitives.                                                                                                        | —                                                      |

## 3. Tenancy and isolation

- Every tenant-owned table has `tenant_id uuid not null` + FK to `tenants`, and **Row Level Security enabled and forced**.
- Policies compare `tenant_id = current_setting('app.tenant_id', true)::uuid`.
- The API connects as role `socialbot_app` (no `BYPASSRLS`, not table owner). Migrations run as `socialbot_owner`. A separate `socialbot_admin_ro` role is reserved for platform-admin aggregate views (metadata only).
- `withTenant(tenantId, fn)` opens a transaction and runs `select set_config('app.tenant_id', $1, true)` (transaction-local), so a pooled connection can never leak a tenant context.
- Tenant ID is derived from the verified session membership or the signed widget session token — never from request bodies (PRD §2).
- Vector search always filters by `tenant_id` and `bot_id` **inside** the RLS context; pgvector HNSW queries use `hnsw.iterative_scan` so the filter does not starve results (verified in M2 tests).

## 4. Request flows

**Signup (M1):** `POST /v1/auth/register` → user (unverified) + tenant (`pending`) + owner membership in one transaction → verification email (token hashed, 24 h expiry) → `POST /v1/auth/verify-email` → plan selection → `POST /v1/billing/checkout` (server price) → gateway → webhook confirms → subscription `active` → entitlements materialised.

**Widget chat (M2–M3):** loader fetches `GET /v1/widget/config?bot=` (public, cacheable, origin checked) → `POST /v1/widget/session` (origin must match a verified domain; returns 15-min scoped token) → `POST /v1/widget/messages` (SSE) → moderation → hybrid retrieval (tsvector + pgvector, RRF) → grounded generation with source IDs → citation validation → stream → persist message + usage ledger row (atomic quota check).

**Human handoff (M4):** agent `POST /conversations/:id/handoff` → state `human_active` in a row-locked transaction → AI generation checks ownership before every send and aborts if not `ai_active`.

**Payments (M1):** webhook raw body → HMAC verify → insert `payment_events` (unique gateway event id; duplicate = 200 no-op) → apply state machine → if out of order, fetch authoritative state from gateway → write subscription + audit.

## 5. Realtime

- AI streaming: SSE (`text/event-stream`), with `event: token | citation | done | error`.
- Inbox: WebSocket (Socket.IO via `@nestjs/websockets`) with Redis adapter for multi-instance fan-out. Clients reconnect with a `lastSeq` cursor; server replays from `messages` table (authoritative). Message `client_id` unique per conversation for dedupe. No in-memory authoritative state.

## 6. Storage

- Upload flow: API issues signed PUT URL to the **quarantine** bucket → worker scans (ClamAV adapter) + magic-byte check → moves to **clean** bucket → extraction. Local dev uses the filesystem adapter (`./.data/storage`), GCS adapter in cloud.
- Theme assets (logo/avatar) follow the same path; SVG sanitised server-side.

## 7. Environments

| Env        | Data                                                  | Payments                                    | AI                                                  | Email        |
| ---------- | ----------------------------------------------------- | ------------------------------------------- | --------------------------------------------------- | ------------ |
| local      | Docker Compose Postgres/Redis/Mailpit; fictional seed | Razorpay **test** keys or disabled          | Provider key optional; features disabled without it | Mailpit      |
| CI         | Ephemeral service containers                          | Fake adapter (tests only)                   | Fake adapter (tests only)                           | Captured     |
| staging    | Separate GCP project                                  | Razorpay test mode                          | Real provider, low budgets                          | SMTP sandbox |
| production | Separate GCP project                                  | Razorpay live — **requires owner approval** | Real provider                                       | Real SMTP    |

## 8. Proposed GCP deployment (M5, not deployed)

Cloud Run (web, api, worker), Cloud SQL Postgres 16 with pgvector, Memorystore Redis, Cloud Storage (quarantine/clean/assets), Cloud CDN + HTTPS LB for widget, Secret Manager, Artifact Registry, Cloud Build or GitHub Actions with Workload Identity Federation. Region `asia-south1` (to confirm residency). Terraform in `infra/terraform`. Nothing is applied without explicit approval.
