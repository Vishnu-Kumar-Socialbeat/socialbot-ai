CREATE OR REPLACE FUNCTION resolve_payment_tenant(p_gateway text, p_gateway_payment_id text)
  RETURNS TABLE (tenant_id uuid, payment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.tenant_id, p.id FROM payments p WHERE p.gateway = p_gateway AND p.gateway_payment_id = p_gateway_payment_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION resolve_payment_tenant(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_payment_tenant(text, text) TO socialbot_app;
