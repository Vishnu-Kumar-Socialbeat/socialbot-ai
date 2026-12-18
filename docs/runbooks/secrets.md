# Secrets and rotation

Secrets live in the environment's secrets manager (GCP Secret Manager in staging/production) and are read at
start-up. They are never committed. After any rotation, restart the API and worker.

| Secret                                           | Effect of rotating                                                                                                                                                                                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SESSION_SECRET`                                 | All users are signed out. Widget tokens (signed with a key derived from it, 15-minute life) become invalid and widgets request new ones. In local/CI it also derives the data key, so never rotate it there without a fresh database                                                       |
| `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY`            | None beyond the restart                                                                                                                                                                                                                                                                    |
| `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Update the webhook secret in the Razorpay dashboard at the same time, or webhooks fail signature checks                                                                                                                                                                                    |
| `SMTP_PASSWORD`                                  | None beyond the restart                                                                                                                                                                                                                                                                    |
| Database passwords                               | Update the connection strings for API, worker and migrations together                                                                                                                                                                                                                      |
| `DATA_ENCRYPTION_KEY`                            | **Do not rotate in place.** Lead phone/email and authenticator secrets are encrypted with it. Key rotation with re-encryption is not built yet (tracked in STATUS); losing this key makes that data unreadable. Keep it backed up in the secrets manager with access limited to operators. |

**If a key leaked**: rotate first, then check provider usage logs for misuse in the exposure window, then
record it as an incident ([incident.md](incident.md)).
