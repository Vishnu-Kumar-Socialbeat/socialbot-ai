CREATE TABLE "export_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"requested_by" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"storage_key" text,
	"size_bytes" integer,
	"counts" jsonb,
	"error" text,
	"expires_at" timestamp with time zone,
	"downloaded_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deletion_requests" ADD COLUMN "execute_after" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "deletion_requests" ADD COLUMN "result" jsonb;--> statement-breakpoint
ALTER TABLE "deletion_requests" ADD COLUMN "error" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "export_jobs" ADD CONSTRAINT "export_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_jobs" ADD CONSTRAINT "export_jobs_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "export_jobs_tenant_idx" ON "export_jobs" USING btree ("tenant_id","created_at");--> statement-breakpoint
ALTER TABLE "export_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "export_jobs" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());
--> statement-breakpoint
-- Due workspace deletions, for the maintenance worker (ids and times only).
CREATE OR REPLACE FUNCTION due_workspace_deletions(p_limit int)
  RETURNS TABLE (id uuid, tenant_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT d.id, d.tenant_id FROM deletion_requests d
  WHERE d.scope = 'tenant' AND d.status = 'scheduled' AND d.execute_after <= now()
  ORDER BY d.execute_after LIMIT least(greatest(p_limit, 1), 20)
$$;
--> statement-breakpoint
-- Expired export files, for the maintenance worker.
CREATE OR REPLACE FUNCTION expired_exports(p_limit int)
  RETURNS TABLE (id uuid, tenant_id uuid, storage_key text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.id, e.tenant_id, e.storage_key FROM export_jobs e
  WHERE e.status = 'ready' AND e.expires_at <= now()
  ORDER BY e.expires_at LIMIT least(greatest(p_limit, 1), 200)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION due_workspace_deletions(int), expired_exports(int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION due_workspace_deletions(int), expired_exports(int) TO socialbot_app;
--> statement-breakpoint
-- Consent records are append-only for the API role. A due workspace purge may remove the remaining ones.
CREATE OR REPLACE FUNCTION purge_tenant_consent(p_tenant uuid, p_request uuid)
  RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM deletion_requests WHERE id = p_request AND tenant_id = p_tenant
      AND scope = 'tenant' AND status = 'scheduled' AND execute_after <= now()) THEN
    RAISE EXCEPTION 'no due deletion for this workspace';
  END IF;
  DELETE FROM consent_events WHERE tenant_id = p_tenant;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION purge_tenant_consent(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION purge_tenant_consent(uuid, uuid) TO socialbot_app;
