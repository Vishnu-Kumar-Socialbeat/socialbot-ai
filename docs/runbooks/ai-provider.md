# AI provider problems

Answers use Anthropic (D-010); embeddings use Voyage. Keys come from the secrets manager, never the repo.

**Symptoms**: widget shows "temporarily unavailable" / abstains more than usual; test console errors;
`integration_not_configured` errors (key missing).

**Check**

1. API logs for the AI adapter error class (rate limit, overloaded, auth). Provider errors are never shown to
   visitors.
2. Provider status page.
3. `/admin` overview AI tokens and (if rates are set) cost estimate for unexpected jumps.

**Act**

- Provider outage: answers abstain safely; visitors can still ask for a person or leave a callback. No action
  needed beyond monitoring. If a fallback provider is configured (`AI_CHAT_FALLBACK_PROVIDER` / `AI_CHAT_FALLBACK_MODEL`), it is used only before the
  first token is sent.
- Rate limited: lower `AI_CHAT_EFFORT` or raise the provider limit; consider pausing the heaviest workspace with
  a feature flag.
- Cost spike: find the workspace in `/admin` → Workspaces sorted by AI chats; check for abuse (bot traffic on
  their site). Suspend only with a recorded reason.
- Key leaked: [secrets.md](secrets.md).

Embeddings down: retrieval falls back to full-text search (D-021); answers keep working with lower recall.
