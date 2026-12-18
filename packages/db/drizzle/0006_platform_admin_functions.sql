-- Platform admin access (PRD §9). Security-definer functions owned by socialbot_owner return metadata and
-- aggregates only: never message text, contact fields or knowledge content. The API calls them only after
-- checking the caller's platform role and a TOTP check in the same session (D-033).

CREATE OR REPLACE FUNCTION admin_platform_summary()
  RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT json_build_object(
    'tenants', (SELECT coalesce(json_object_agg(status, n), '{}'::json) FROM (SELECT status, count(*) n FROM tenants GROUP BY status) s),
    'newTenants30d', (SELECT count(*) FROM tenants WHERE created_at > now() - interval '30 days'),
    'aiSessionsMonth', (SELECT coalesce(sum(quantity), 0) FROM usage_ledger WHERE metric = 'ai_sessions' AND created_at >= date_trunc('month', now())),
    'leadsMonth', (SELECT count(*) FROM leads WHERE created_at >= date_trunc('month', now())),
    'aiTokensMonth', (SELECT json_build_object(
        'input', coalesce(sum((metadata->'usage'->>'inputTokens')::bigint), 0),
        'output', coalesce(sum((metadata->'usage'->>'outputTokens')::bigint), 0))
      FROM messages WHERE author = 'ai' AND created_at >= date_trunc('month', now())),
    'paidPaiseMonth', (SELECT coalesce(sum(amount_paise), 0) FROM invoices WHERE status = 'paid' AND paid_at >= date_trunc('month', now())),
    'failedIngestion24h', (SELECT count(*) FROM ingestion_jobs WHERE stage = 'failed' AND coalesce(finished_at, created_at) > now() - interval '24 hours'),
    'failedPaymentEvents7d', (SELECT count(*) FROM payment_events WHERE status = 'failed' AND created_at > now() - interval '7 days'),
    'waitingChats', (SELECT count(*) FROM conversations WHERE state = 'waiting_human'),
    'activeSupportGrants', (SELECT count(*) FROM support_access_grants WHERE revoked_at IS NULL AND expires_at > now())
  )
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION admin_tenants(p_q text, p_status text, p_limit int, p_offset int)
  RETURNS TABLE (
    id uuid, name text, slug text, status tenant_status, plan_id text, subscription_status text,
    created_at timestamptz, members bigint, bots bigint, leads_30d bigint, ai_sessions_month numeric, last_activity timestamptz,
    total bigint
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH f AS (
    SELECT t.* FROM tenants t
    WHERE (p_status IS NULL OR t.status::text = p_status)
      AND (p_q IS NULL OR t.name ILIKE '%' || replace(replace(replace(p_q, '\', '\\'), '%', '\%'), '_', '\_') || '%' OR t.slug ILIKE p_q || '%')
  )
  SELECT f.id, f.name, f.slug, f.status,
    s.plan_id, s.status::text,
    f.created_at,
    (SELECT count(*) FROM memberships m WHERE m.tenant_id = f.id AND m.status = 'active'),
    (SELECT count(*) FROM bots b WHERE b.tenant_id = f.id AND b.status <> 'archived'),
    (SELECT count(*) FROM leads l WHERE l.tenant_id = f.id AND l.created_at > now() - interval '30 days'),
    (SELECT coalesce(sum(u.quantity), 0) FROM usage_ledger u WHERE u.tenant_id = f.id AND u.metric = 'ai_sessions' AND u.created_at >= date_trunc('month', now())),
    (SELECT max(c.last_message_at) FROM conversations c WHERE c.tenant_id = f.id),
    count(*) OVER ()
  FROM f
  LEFT JOIN LATERAL (
    SELECT plan_id, status FROM subscriptions s WHERE s.tenant_id = f.id ORDER BY s.created_at DESC LIMIT 1
  ) s ON true
  ORDER BY f.created_at DESC, f.id
  LIMIT least(greatest(p_limit, 1), 100) OFFSET greatest(p_offset, 0)
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION admin_tenant_detail(p_tenant uuid)
  RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT json_build_object(
    'tenant', (SELECT json_build_object('id', id, 'name', name, 'slug', slug, 'website', website, 'industry', industry,
        'status', status, 'gstinOnFile', gstin IS NOT NULL, 'graceUntil', grace_until, 'suspendedAt', suspended_at, 'createdAt', created_at)
      FROM tenants WHERE id = p_tenant),
    'subscription', (SELECT json_build_object('planId', plan_id, 'status', status, 'gateway', gateway, 'mode', gateway_mode,
        'currentPeriodEnd', current_period_end, 'graceUntil', grace_until)
      FROM subscriptions WHERE tenant_id = p_tenant ORDER BY created_at DESC LIMIT 1),
    'members', (SELECT coalesce(json_agg(json_build_object('role', role, 'count', n)), '[]'::json)
      FROM (SELECT role, count(*) n FROM memberships WHERE tenant_id = p_tenant AND status = 'active' GROUP BY role) m),
    'bots', (SELECT coalesce(json_agg(json_build_object('id', id, 'name', name, 'status', status)), '[]'::json)
      FROM bots WHERE tenant_id = p_tenant),
    'domains', (SELECT coalesce(json_agg(json_build_object('hostname', hostname, 'status', status)), '[]'::json)
      FROM domains WHERE tenant_id = p_tenant),
    'knowledge', (SELECT json_build_object('sources', count(*), 'failedJobs',
        (SELECT count(*) FROM ingestion_jobs j WHERE j.tenant_id = p_tenant AND j.stage = 'failed'))
      FROM knowledge_sources WHERE tenant_id = p_tenant),
    'usageMonth', (SELECT coalesce(json_object_agg(metric, q), '{}'::json) FROM (
        SELECT metric::text, sum(quantity) q FROM usage_ledger
        WHERE tenant_id = p_tenant AND created_at >= date_trunc('month', now()) GROUP BY metric) u),
    'invoices', (SELECT coalesce(json_agg(json_build_object('status', status, 'amountPaise', amount_paise, 'issuedAt', issued_at, 'paidAt', paid_at)
        ORDER BY created_at DESC), '[]'::json)
      FROM (SELECT * FROM invoices WHERE tenant_id = p_tenant ORDER BY created_at DESC LIMIT 12) i),
    'activity', (SELECT json_build_object('conversations30d', count(*), 'leads30d',
        (SELECT count(*) FROM leads l WHERE l.tenant_id = p_tenant AND l.created_at > now() - interval '30 days'))
      FROM conversations WHERE tenant_id = p_tenant AND created_at > now() - interval '30 days'),
    'supportGrants', (SELECT coalesce(json_agg(json_build_object('id', id, 'reason', reason, 'expiresAt', expires_at,
        'revokedAt', revoked_at, 'createdAt', created_at) ORDER BY created_at DESC), '[]'::json)
      FROM (SELECT * FROM support_access_grants WHERE tenant_id = p_tenant ORDER BY created_at DESC LIMIT 10) g),
    -- Audit actions only (who/what/when); metadata stays out because it can hold tenant-entered values.
    'audit', (SELECT coalesce(json_agg(json_build_object('action', action, 'actorType', actor_type, 'targetType', target_type,
        'createdAt', created_at) ORDER BY created_at DESC), '[]'::json)
      FROM (SELECT * FROM audit_events WHERE tenant_id = p_tenant ORDER BY created_at DESC LIMIT 50) a)
  )
  WHERE EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant)
$$;
--> statement-breakpoint

-- Suspend or reactivate. Reactivation restores 'active' only; billing state is re-derived by reconciliation.
CREATE OR REPLACE FUNCTION admin_set_tenant_status(p_tenant uuid, p_status tenant_status, p_actor uuid, p_reason text, p_request text)
  RETURNS tenant_status LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE prev tenant_status;
BEGIN
  IF p_status NOT IN ('active', 'suspended') THEN RAISE EXCEPTION 'unsupported status'; END IF;
  IF coalesce(length(trim(p_reason)), 0) < 5 THEN RAISE EXCEPTION 'reason required'; END IF;
  SELECT status INTO prev FROM tenants WHERE id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE tenants SET status = p_status,
    suspended_at = CASE WHEN p_status = 'suspended' THEN now() ELSE NULL END,
    updated_at = now()
  WHERE id = p_tenant;
  INSERT INTO audit_events (tenant_id, actor_user_id, actor_type, action, target_type, target_id, metadata, request_id)
  VALUES (p_tenant, p_actor, 'platform', CASE WHEN p_status = 'suspended' THEN 'tenant.suspended' ELSE 'tenant.reactivated' END,
    'tenant', p_tenant::text, json_build_object('from', prev, 'to', p_status, 'reason', p_reason)::jsonb, p_request);
  RETURN prev;
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION admin_flags()
  RETURNS TABLE (id uuid, key text, tenant_id uuid, tenant_name text, enabled boolean, note text, updated_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT f.id, f.key, f.tenant_id, t.name, f.enabled, f.note, f.updated_at
  FROM feature_flags f LEFT JOIN tenants t ON t.id = f.tenant_id
  ORDER BY f.key, t.name NULLS FIRST
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION admin_set_flag(p_key text, p_tenant uuid, p_enabled boolean, p_note text, p_actor uuid, p_request text)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_key !~ '^[a-z][a-z0-9_.]{1,60}$' THEN RAISE EXCEPTION 'invalid flag key'; END IF;
  INSERT INTO feature_flags (key, tenant_id, enabled, note)
  VALUES (p_key, p_tenant, p_enabled, p_note)
  ON CONFLICT (key, coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET enabled = excluded.enabled, note = excluded.note, updated_at = now();
  INSERT INTO audit_events (tenant_id, actor_user_id, actor_type, action, target_type, target_id, metadata, request_id)
  VALUES (p_tenant, p_actor, 'platform', 'flag.set', 'feature_flag', p_key,
    json_build_object('enabled', p_enabled)::jsonb, p_request);
END $$;
--> statement-breakpoint

-- Platform-level audit trail: actions taken by platform staff and system events without a tenant.
CREATE OR REPLACE FUNCTION admin_audit(p_limit int, p_before timestamptz)
  RETURNS TABLE (id uuid, tenant_id uuid, tenant_name text, actor_email text, actor_type text, action text,
    target_type text, target_id text, metadata jsonb, created_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.id, a.tenant_id, t.name, u.email, a.actor_type, a.action, a.target_type, a.target_id,
    CASE WHEN a.actor_type = 'platform' THEN a.metadata ELSE '{}'::jsonb END, a.created_at
  FROM audit_events a
  LEFT JOIN tenants t ON t.id = a.tenant_id
  LEFT JOIN users u ON u.id = a.actor_user_id
  WHERE (a.actor_type IN ('platform', 'support') OR a.tenant_id IS NULL)
    AND (p_before IS NULL OR a.created_at < p_before)
  ORDER BY a.created_at DESC
  LIMIT least(greatest(p_limit, 1), 200)
$$;
--> statement-breakpoint

-- Support staff may view a tenant's metadata only while the tenant has an active grant.
CREATE OR REPLACE FUNCTION admin_support_allowed(p_tenant uuid, p_user uuid)
  RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM support_access_grants g
    WHERE g.tenant_id = p_tenant AND g.revoked_at IS NULL AND g.expires_at > now()
      AND (g.support_user_id IS NULL OR g.support_user_id = p_user))
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION admin_record(p_tenant uuid, p_actor uuid, p_actor_type text, p_action text, p_target_type text, p_target text, p_request text)
  RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO audit_events (tenant_id, actor_user_id, actor_type, action, target_type, target_id, request_id)
  VALUES (p_tenant, p_actor, p_actor_type, p_action, p_target_type, p_target, p_request)
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION admin_platform_summary(), admin_tenants(text, text, int, int), admin_tenant_detail(uuid),
  admin_set_tenant_status(uuid, tenant_status, uuid, text, text), admin_flags(),
  admin_set_flag(text, uuid, boolean, text, uuid, text), admin_audit(int, timestamptz),
  admin_support_allowed(uuid, uuid), admin_record(uuid, uuid, text, text, text, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_platform_summary(), admin_tenants(text, text, int, int), admin_tenant_detail(uuid),
  admin_set_tenant_status(uuid, tenant_status, uuid, text, text), admin_flags(),
  admin_set_flag(text, uuid, boolean, text, uuid, text), admin_audit(int, timestamptz),
  admin_support_allowed(uuid, uuid), admin_record(uuid, uuid, text, text, text, text, text) TO socialbot_app;
