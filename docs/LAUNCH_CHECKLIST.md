# Launch checklist

Go-live needs every **Blocker** done and signed off by the owner. Nothing is deployed until the owner approves
in writing (CLAUDE.md). Status as of 2026-12-18.

Legend: ✅ done · ⬜ open · 👤 needs the owner or a third party

## 1. Owner decisions and inputs (blockers)

| #    | Item                                                                                                                                 | Status |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| 1.1  | Make the GitHub repository private (it is public now)                                                                                | 👤 ⬜  |
| 1.2  | GCP project for staging and production, billing account, Terraform state bucket                                                      | 👤 ⬜  |
| 1.3  | Domains for app, api and widget; DNS access to add three A records                                                                   | 👤 ⬜  |
| 1.4  | On-call email for alerts                                                                                                             | 👤 ⬜  |
| 1.5  | SMTP provider and verified sender domain (SPF, DKIM, DMARC)                                                                          | 👤 ⬜  |
| 1.6  | Anthropic and Voyage API keys (D-010); model ids for `ai_chat_model` and `ai_embedding_model`                                        | 👤 ⬜  |
| 1.7  | Razorpay test keys for staging; live keys only with written approval to take payments                                                | 👤 ⬜  |
| 1.8  | Final prices (plans are flagged "Proposed", D-008), GST registration details on invoices                                             | 👤 ⬜  |
| 1.9  | Terms, privacy policy and refund terms reviewed by a lawyer (current pages are drafts written from the BRD)                          | 👤 ⬜  |
| 1.10 | Retention periods for chats, leads and deleted workspaces                                                                            | 👤 ⬜  |
| 1.11 | Accept or change the Proposed decisions in `docs/decisions.md` (D-006, D-015, D-016, D-017, D-022, D-025, D-027, D-029, D-031–D-036) | 👤 ⬜  |

## 2. Staging (must pass before production)

| #    | Item                                                                                                                     | Status |
| ---- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| 2.1  | `terraform apply` for staging (with approval), DNS, certificate active                                                   | ⬜     |
| 2.2  | db-bootstrap job, first deploy, release job                                                                              | ⬜     |
| 2.3  | Known unknowns in `docs/runbooks/deploy.md` checked: worker-pool deploy flags, `TRUST_PROXY`, ClamAV start time          | ⬜     |
| 2.4  | E2E suite against staging (sign-up email, widget on a real verified domain, handoff, Razorpay test checkout and webhook) | ⬜     |
| 2.5  | Multilingual answer check (EN/TA/HI) with real Claude + Voyage                                                           | ⬜     |
| 2.6  | Load test from outside Google Cloud; size instances and database tier from the results                                   | ⬜     |
| 2.7  | Point-in-time clone rehearsal on Cloud SQL plus `restore-drill.sh` checks; record the time                               | ⬜     |
| 2.8  | Rollback rehearsal: shift traffic to the previous revision, redeploy previous worker image                               | ⬜     |
| 2.9  | Alert test: stop the API (uptime alert), force 5xx (error alert); confirm the email arrives                              | ⬜     |
| 2.10 | First platform admin created; authenticator set up; support-access grant tested                                          | ⬜     |
| 2.11 | External penetration test or at least an authenticated scan of staging                                                   | 👤 ⬜  |

## 3. Production

| #   | Item                                                                           | Status |
| --- | ------------------------------------------------------------------------------ | ------ |
| 3.1 | Owner's written approval to deploy production                                  | 👤 ⬜  |
| 3.2 | GitHub `production` environment with required reviewers                        | ⬜     |
| 3.3 | `terraform apply` for production (HA database and Redis, deletion protection)  | ⬜     |
| 3.4 | Deploy, release job, smoke test                                                | ⬜     |
| 3.5 | Payments stay in test mode until a separate written approval for live payments | 👤 ⬜  |
| 3.6 | First 48 hours: watch errors, latency, AI cost estimate, queue depth daily     | ⬜     |

## 4. Already in place (from the build)

| Item                                                                                     | Status           |
| ---------------------------------------------------------------------------------------- | ---------------- |
| Tenant isolation with Postgres RLS and app checks; route security sweep                  | ✅               |
| Sessions in httpOnly cookies, CSRF, rate limits, MFA for platform staff                  | ✅               |
| Lead contacts encrypted; data export, erasure and workspace deletion                     | ✅               |
| Malware scanning of uploads; SSRF-safe crawler                                           | ✅               |
| Container images, Terraform, deploy workflow, runbooks                                   | ✅ (not applied) |
| Security, load and restore tests on the development machine (`docs/test-reports/M5D.md`) | ✅               |

## Rollback plan

- **Bad release, no migration:** shift Cloud Run traffic to the previous revision for api, web and widget, and
  redeploy the previous worker image (`docs/runbooks/deploy.md` §3). Target: under 10 minutes.
- **Bad release with a migration:** migrations are additive by rule, so roll the code back as above; the old code
  runs on the new schema. Fix forward with a new migration.
- **Data damage:** point-in-time clone to a new instance, verify with the restore checks, then copy rows back or
  switch the database secrets to the clone (`docs/runbooks/deploy.md` §4).
- **Payments problem:** turn `payments_enabled` off and redeploy; checkout shows as unavailable, existing
  subscriptions are untouched (`docs/runbooks/payments.md`).
- **AI provider problem:** follow `docs/runbooks/ai-provider.md`; with AI disabled, the widget still offers
  human handoff and lead capture.
