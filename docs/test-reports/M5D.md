# M5d test report: security, load, backup/restore (2026-12-18)

All results below come from runs on the development container (4 vCPU, Postgres 16, Redis 7 and the API on the
same machine). They show the code paths work and where the limits are. They are **not** a statement of
production capacity, which must be measured again on staging.

## 1. Security

| Check                                       | How                                                                                                                                                                                                                         | Result                                                                                                                                                                                                                                                   |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Only reviewed routes are public             | `apps/api/test/integration/security.test.ts` discovers all 126 registered routes at runtime and compares the public ones with a reviewed allowlist (22 routes: sign-up/login/reset, health, plans, payment webhook, widget) | Pass. A new public route fails the test until it is reviewed                                                                                                                                                                                             |
| Every other route needs a session           | Anonymous call to each protected route                                                                                                                                                                                      | Pass: all 401                                                                                                                                                                                                                                            |
| Widget routes need the signed visitor token | Call each token route without one                                                                                                                                                                                           | Pass: all 401                                                                                                                                                                                                                                            |
| CSRF                                        | Each state-changing route, signed in, without the token and from a foreign `Origin`                                                                                                                                         | Pass: all 403 `csrf_failed`                                                                                                                                                                                                                              |
| Platform console                            | Each platform route as a workspace owner                                                                                                                                                                                    | Pass: all 403                                                                                                                                                                                                                                            |
| Cross-workspace access (IDOR)               | Workspace B calls every id-bearing route with workspace A's bot id and saved-reply id                                                                                                                                       | Pass after one fix (below); A's records unchanged                                                                                                                                                                                                        |
| Headers and error hygiene                   | nosniff, CSP `default-src 'none'`, `frame-ancestors 'none'`, HSTS, no `x-powered-by`; malformed JSON and unknown routes return no stack traces; 300 KB body refused with 413                                                | Pass                                                                                                                                                                                                                                                     |
| Existing suites                             | RLS (10), auth/session/CSRF, rate limits, SSRF crawler, upload type/size/malware, webhook signatures, MFA replay                                                                                                            | Pass (DB 10/10, API integration 84/84)                                                                                                                                                                                                                   |
| Dependencies                                | `pnpm audit`                                                                                                                                                                                                                | 0 high/critical. 2 moderate: esbuild in `drizzle-kit` (dev tool, not shipped); `uuid` <11.1.1 under `@google-cloud/storage` → `gaxios`, which only calls `uuid.v4()` and is not affected by the v3/v5/v6 buffer issue. Accepted; recheck at next upgrade |

Fix found by the sweep: deleting a saved reply with an id that is not yours (or does not exist) returned 200
`{ok:true}` while deleting nothing. It now returns 404 like every other route. No data was exposed: the delete
was already scoped by tenant and RLS.

Not done here (need a deployed staging environment or a specialist): external penetration test, TLS/edge
scan of the real domains, Cloud Armor tuning, and a review of the legal pages.

## 2. Load (visitor chat path)

Script: `tests/e2e/load/widget-load.mjs`. Each simulated visitor starts a widget session, asks a question and
reads the full streamed answer, then reads the transcript; each visitor carries its own IP. The AI provider was
the local test double (`tests/e2e/fake-anthropic.mjs`), so the times exclude Claude's own response time, which
will dominate in production.

| Run                                                    | Result                                                                                                                                                                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 20 bots, 50 concurrent visitors, 60 s, one API process | 6,805 complete visitor flows (113/s). Errors 0. Session p50/p95/p99 75/93/121 ms; full answer 301/349/383 ms; transcript 68/94/116 ms. The 4 vCPUs were saturated (API, Postgres, Redis and the load generator together) |
| 1 bot, 20 concurrent visitors, 15 s (abuse limits)     | Exactly 1,200 sessions and 600 messages accepted for the bot in the minute; the rest got 429. Per-bot and per-IP limits hold under concurrency                                                                           |

Raw output: `load-local-2026-12-18.json`, `load-local-per-bot-cap-2026-12-18.json`.

To repeat on staging: run the script from a machine outside Google Cloud against the staging API host with
`LOAD_API`, after setting `TRUST_PROXY` correctly (D-036). Watch Cloud SQL CPU and connections, Redis memory,
Cloud Run instance count and the 5xx alert. Size `api_max_instances` and the database tier from those numbers.

## 3. Backup and restore

Script: `infra/scripts/restore-drill.sh`. Dumps the database, restores it into a new database as the owner
role, then checks:

| Check                                                                                | Result |
| ------------------------------------------------------------------------------------ | ------ |
| Row counts of all 47 tables match                                                    | Pass   |
| All 44 RLS policies identical                                                        | Pass   |
| App role reads 0 tenant rows without a tenant context                                | Pass   |
| With one tenant's context, the app role sees exactly that tenant's 600 conversations | Pass   |
| Migration history identical (8 migrations)                                           | Pass   |

Time: 2 s for a 4.4 MB dump (17k messages). On Cloud SQL the recovery path is a point-in-time clone
(`docs/runbooks/deploy.md` §4); the same post-restore checks apply, and the clone time must be measured on staging.
File storage is covered by bucket versioning (30 days) and soft delete (7 days); not rehearsed yet.
