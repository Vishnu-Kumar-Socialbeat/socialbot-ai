-- The runtime role cannot write the plan catalogue (prices are owner/admin controlled).
-- This narrowly scoped definer function lets the API record gateway plan ids it created at the server-side price.
CREATE OR REPLACE FUNCTION set_plan_gateway_id(p_plan_id text, p_key text, p_gateway_plan_id text)
  RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE plans SET gateway_plan_ids = gateway_plan_ids || jsonb_build_object(p_key, p_gateway_plan_id), updated_at = now()
  WHERE id = p_plan_id AND NOT (gateway_plan_ids ? p_key)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION set_plan_gateway_id(text, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION set_plan_gateway_id(text, text, text) TO socialbot_app;
--> statement-breakpoint
-- Tenants whose grace period has ended (used by the billing reconciliation job; ids only).
CREATE OR REPLACE FUNCTION tenants_with_expired_grace()
  RETURNS TABLE (tenant_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM tenants WHERE status = 'grace' AND grace_until IS NOT NULL AND grace_until < now()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION tenants_with_expired_grace() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION tenants_with_expired_grace() TO socialbot_app;
