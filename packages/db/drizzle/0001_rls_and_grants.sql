-- Row Level Security, grants and security-definer resolvers.
-- Runtime role socialbot_app is NOT the table owner and has NOBYPASSRLS, so these policies always apply to it.
-- Tenant context is transaction-local: SELECT set_config('app.tenant_id', $1, true).

CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_current_user() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint

-- Generic tenant isolation policy for every tenant-owned table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'memberships','invitations','support_access_grants','deletion_requests',
    'tenant_entitlements','subscriptions','invoices','payments','refunds','usage_counters','usage_ledger',
    'bots','bot_versions','domains','theme_assets','trigger_rules','knowledge_sources','source_versions',
    'documents','chunks','ingestion_jobs','faq_entries','products','dealers',
    'visitor_sessions','conversations','messages','assignments','internal_notes','tags','conversation_tags',
    'canned_replies','leads','lead_summaries','consent_events','integrations','webhook_deliveries'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())',
      t);
  END LOOP;
END $$;
--> statement-breakpoint

-- Users can always see their own memberships (needed to list workspaces before a tenant is selected).
CREATE POLICY membership_self_read ON memberships FOR SELECT USING (user_id = app_current_user());
--> statement-breakpoint

-- Tenants: visible when selected, or when the current user is an active member. Insert only for the context tenant.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_self ON tenants USING (id = app_current_tenant()) WITH CHECK (id = app_current_tenant());
--> statement-breakpoint
CREATE POLICY tenant_member_read ON tenants FOR SELECT USING (
  EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = tenants.id AND m.user_id = app_current_user() AND m.status = 'active')
);
--> statement-breakpoint

-- Audit events: tenant rows visible to that tenant; platform rows (tenant_id NULL) only via owner/admin roles.
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY audit_tenant_read ON audit_events FOR SELECT USING (tenant_id = app_current_tenant());
--> statement-breakpoint
CREATE POLICY audit_insert ON audit_events FOR INSERT WITH CHECK (tenant_id IS NULL OR tenant_id = app_current_tenant());
--> statement-breakpoint

-- Feature flags: global rows readable by all; tenant rows only by that tenant. Writes via owner/admin only.
ALTER TABLE feature_flags ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY flags_read ON feature_flags FOR SELECT USING (tenant_id IS NULL OR tenant_id = app_current_tenant());
--> statement-breakpoint

-- Grants for the runtime role. Global identity tables are not tenant data; access is mediated by the API.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO socialbot_app;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON plans, plan_entitlements, feature_flags FROM socialbot_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON audit_events, usage_ledger, consent_events FROM socialbot_app;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA public TO socialbot_admin_ro;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_current_tenant(), app_current_user() TO socialbot_app, socialbot_admin_ro;
--> statement-breakpoint

-- Security-definer resolvers: the only way to look up tenant context from a public identifier.
-- They return minimal columns and run as the owner (which bypasses RLS because RLS is not FORCED).
CREATE OR REPLACE FUNCTION resolve_widget_bot(p_public_id text)
  RETURNS TABLE (tenant_id uuid, bot_id uuid, bot_status bot_status, tenant_status tenant_status, published_version_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT b.tenant_id, b.id, b.status, t.status, b.published_version_id
  FROM bots b JOIN tenants t ON t.id = b.tenant_id
  WHERE b.public_id = p_public_id
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_subscription_tenant(p_gateway text, p_gateway_subscription_id text)
  RETURNS TABLE (tenant_id uuid, subscription_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.tenant_id, s.id FROM subscriptions s
  WHERE s.gateway = p_gateway AND s.gateway_subscription_id = p_gateway_subscription_id
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_invitation(p_token_hash text)
  RETURNS TABLE (invitation_id uuid, tenant_id uuid, email text, role tenant_role, expires_at timestamptz, accepted_at timestamptz, revoked_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.id, i.tenant_id, i.email, i.role, i.expires_at, i.accepted_at, i.revoked_at
  FROM invitations i WHERE i.token_hash = p_token_hash
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION resolve_widget_bot(text), resolve_subscription_tenant(text, text), resolve_invitation(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_widget_bot(text), resolve_subscription_tenant(text, text), resolve_invitation(text) TO socialbot_app;
--> statement-breakpoint

-- Future tables created by the owner get the same runtime grants.
ALTER DEFAULT PRIVILEGES FOR ROLE socialbot_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO socialbot_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE socialbot_owner IN SCHEMA public GRANT SELECT ON TABLES TO socialbot_admin_ro;
