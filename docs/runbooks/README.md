# Runbooks

Short, tested procedures for operating SocialBot AI. Each one says how you notice the problem, what to check,
what to do and how to confirm it is fixed. Commands assume a shell with the repository checked out and the
environment's variables loaded (`set -a; . ./.env; set +a`), unless the step says to use the admin console.

| Runbook                              | Use when                                                                            |
| ------------------------------------ | ----------------------------------------------------------------------------------- |
| [incident.md](incident.md)           | Anything customer-facing is broken or slow; start here                              |
| [data-requests.md](data-requests.md) | A client asks for an export, a person asks to be erased, or a client wants to leave |
| [queues.md](queues.md)               | Knowledge processing, lead summaries or exports are stuck or failing                |
| [ai-provider.md](ai-provider.md)     | AI answers fail, are slow, or costs jump                                            |
| [payments.md](payments.md)           | Payments, webhooks or subscription states look wrong                                |
| [access.md](access.md)               | Granting or removing platform staff, suspending a workspace, lost authenticator     |
| [secrets.md](secrets.md)             | A key leaked or must be rotated                                                     |
| [deploy.md](deploy.md)               | First-time environment setup, deploying, rolling back, restoring the database       |

deploy.md is written but not yet rehearsed: treat it as a draft until it has been run on staging (M5d).
