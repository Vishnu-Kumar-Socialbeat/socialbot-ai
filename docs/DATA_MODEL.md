# Data model

Schema source: `packages/db/src/schema/*.ts` (Drizzle). Migrations: `packages/db/drizzle/`. RLS: `0001_rls_and_grants.sql`.

## Groups

| Group                 | Tables                                                                                                                                                                                   | Tenant-owned (RLS)                                                                                      |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Identity & platform   | users, sessions, email_tokens, tenants, memberships, invitations, audit_events, support_access_grants, feature_flags, deletion_requests                                                  | tenants (self/member), memberships, invitations, support grants, deletion requests, audit (tenant rows) |
| Billing               | plans, plan_entitlements, tenant_entitlements, subscriptions, invoices, payments, refunds, payment_events, usage_counters, usage_ledger                                                  | all except plans, plan_entitlements, payment_events                                                     |
| Bots & knowledge      | bots, bot_versions, domains, theme_assets, trigger_rules, knowledge_sources, source_versions, documents, chunks, ingestion_jobs, faq_entries, products, dealers                          | all                                                                                                     |
| Conversations & leads | visitor_sessions, conversations, messages, assignments, internal_notes, tags, conversation_tags, canned_replies, leads, lead_summaries, consent_events, integrations, webhook_deliveries | all                                                                                                     |

`roles` from the PRD entity list is implemented as the `tenant_role` / `platform_role` enums plus the code permission matrix (no runtime-editable roles in R1).

## Key invariants

- Unique: `payment_events(gateway, event_id)` (webhook replay guard), `messages(conversation_id, client_id)` and `(conversation_id, seq)`, `usage_ledger(tenant_id, idempotency_key)`, `source_versions(source_id, version)`, `bots.public_id`, `domains(tenant_id, hostname)`.
- Money in integer paise (`bigint`). Timestamps `timestamptz`.
- `chunks.embedding vector(1024)` + HNSW cosine index; `chunks.tsv` generated `to_tsvector('simple', content)` + GIN. Only `active=true` chunks are retrievable (publish complete index only).
- Lead contact fields stored AES-256-GCM encrypted (`*_enc`) with HMAC hashes (`*_hash`) for tenant-scoped dedupe. Key management: `LEAD_ENCRYPTION_KEY` via Secret Manager (M4).
- `consent_events` and `usage_ledger` and `audit_events` are append-only for the runtime role (UPDATE/DELETE revoked).

## Roles

| DB role            | Used by                                      | Privileges                                                  |
| ------------------ | -------------------------------------------- | ----------------------------------------------------------- |
| socialbot_owner    | migrations, seed, security-definer resolvers | owns schema; RLS not forced on owner                        |
| socialbot_app      | api, worker                                  | DML on tables; RLS always applies; no writes to plans/flags |
| socialbot_admin_ro | platform aggregate reporting (M5)            | SELECT; aggregate views only                                |

## Migration & rollback strategy

Forward-only migrations in CI against an empty DB and against a copy of the previous schema. Rollback = deploy previous app version (schema changes are additive/expand-contract) or restore from point-in-time backup. Destructive changes use two releases (expand → migrate data → contract). Changing embedding dimension = new column + background re-embed + swap.
