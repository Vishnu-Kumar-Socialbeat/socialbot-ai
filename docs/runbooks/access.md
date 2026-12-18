# Staff access and workspace actions

**Make someone platform staff** (no web route exists for this, by design):

1. They sign up and verify their email.
2. An operator with database owner access runs
   `MIGRATION_DATABASE_URL=... pnpm --filter @socialbot/db platform-role <email> <platform_admin|finance|support>`.
   On Google Cloud (private database), run it through the migrate job instead:
   `gcloud run jobs execute socialbot-<env>-migrate --region asia-south1 --wait --args=scripts/platform-role.ts,<email>,<role>`.
3. On first visit to `/admin` they set up an authenticator app. Every new session asks for a code (valid 12 h).

**Remove access**: same command with role `none`. Their sessions lose admin access immediately.

**Lost authenticator**: there is no self-service reset. An operator clears it after verifying the person out of
band: `update users set mfa_enabled_at = null, mfa_secret_enc = null where email = '<email>';` then
`update sessions set mfa_verified_at = null where user_id = (select id from users where email = '<email>');`.
The person sets it up again on next visit. Record who approved it.

**Support access to a client workspace**: only the client can grant it (Settings → Support access, 2–72 hours).
Support sees setup, plan and usage counts, never chats, leads or knowledge content.

**Suspend / reactivate**: `/admin` → Workspaces → open → reason → Suspend. Widgets stop answering at once; the
client keeps read-only access. Platform admins only.
