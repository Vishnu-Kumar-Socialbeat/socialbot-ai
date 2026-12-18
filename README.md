# SocialBot AI

Multi-tenant SaaS for website AI chat, live inbox and consent-aware lead intelligence.
Specs: `docs/source/BRD_v2.0.md`, `docs/source/PRD_v2.0.md`. Progress: `docs/STATUS.md`. Plan: `docs/IMPLEMENTATION_PLAN.md`.

## Repository layout

```
apps/web        Next.js — marketing site, tenant portal (/app), platform admin (/admin)
apps/api        NestJS API (/v1)
apps/worker     BullMQ workers (ingestion, summaries, reconciliation)        [M2]
apps/widget     Embeddable loader + sandboxed iframe chat                    [M3]
packages/db     Drizzle schema, SQL migrations, RLS, seed
packages/contracts  Zod request/response schemas, error envelope, permission matrix
packages/config Validated environment
packages/ai     Provider-agnostic AI gateway                                  [M2]
infra/          Docker init scripts, Terraform                                [M5]
docs/           Architecture, decisions, threat model, data model, API contracts, status
```

## Prerequisites

Node 22.12+, pnpm 10 (`corepack enable`), Docker with Compose.

## Local setup

```bash
pnpm install
cp .env.example .env                       # then set SESSION_SECRET (openssl rand -base64 48)
docker compose up -d --wait                # Postgres 16 + pgvector, Redis 7, Mailpit (creates roles + dev/test DBs)
set -a; source .env; set +a
pnpm db:migrate                            # uses MIGRATION_DATABASE_URL (owner role)
SEED_DEMO_PASSWORD='choose-a-local-password' pnpm db:seed   # plans + fictional demo tenants
pnpm build
pnpm dev                                   # web :3000, api :4000
```

Mailpit inbox: http://localhost:8025. API readiness: http://localhost:4000/v1/health/ready.

## Quality gates

```bash
pnpm lint && pnpm typecheck && pnpm test     # unit
MIGRATION_DATABASE_URL=postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot_test pnpm db:migrate
pnpm test:integration                        # needs docker compose services; uses socialbot_test DB
pnpm build
```

### Browser tests (Playwright, Chrome)

Run the stack first: API on :4000 (`node apps/api/dist/main.js` with your `.env`), web on :3000 (`pnpm --filter @socialbot/web build && pnpm --filter @socialbot/web start`) and Mailpit on :1025/:8025 (docker compose). Then:

```bash
pnpm --filter @socialbot/e2e exec playwright test
```

Uses the installed Google Chrome (`E2E_CHROME_CHANNEL=chrome`). Override `E2E_BASE_URL` and `E2E_MAILPIT_URL` if your ports differ. The tests create throwaway workspaces in your local database.

## Environment variables

Names only; see `.env.example` and `packages/config/src/index.ts` for validation rules.
Core: `NODE_ENV APP_ENV LOG_LEVEL DATABASE_URL MIGRATION_DATABASE_URL REDIS_URL API_PORT WEB_ORIGIN API_ORIGIN WIDGET_ORIGIN SESSION_SECRET COOKIE_SECURE TRUST_PROXY`
Email: `SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASSWORD SMTP_SECURE EMAIL_FROM`
Payments: `PAYMENTS_PROVIDER PAYMENTS_MODE RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET`
AI: `AI_CHAT_PROVIDER AI_CHAT_MODEL AI_CHAT_FALLBACK_PROVIDER AI_CHAT_FALLBACK_MODEL AI_EMBEDDING_PROVIDER AI_EMBEDDING_MODEL AI_EMBEDDING_DIMENSIONS ANTHROPIC_API_KEY OPENAI_API_KEY OPENAI_BASE_URL GEMINI_API_KEY VOYAGE_API_KEY`
Storage: `STORAGE_DRIVER STORAGE_LOCAL_DIR GCS_BUCKET_QUARANTINE GCS_BUCKET_CLEAN`
Web: `NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_API_ORIGIN API_INTERNAL_ORIGIN`

## Integrations that need credentials

| Integration                | Without credentials                                                            |
| -------------------------- | ------------------------------------------------------------------------------ |
| Razorpay (test mode first) | Checkout disabled; UI says billing is not configured                           |
| SMTP                       | Use Mailpit locally                                                            |
| LLM + embeddings provider  | AI answering and indexing disabled                                             |
| GCP (staging/prod)         | Not deployed. Production deploy and live payments need explicit owner approval |
