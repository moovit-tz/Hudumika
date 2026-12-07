-- 967: Authorised sharing, contractor access, audit exports (journey K).
--
-- gereji_share_links   One private, expiring, revocable link per purpose (token stored hashed):
--                        passport        read-only asset passport for a buyer, insurer, lender or
--                                        agency. The vehicle's work history is shown, but who
--                                        owned or held it before the current owner is redacted,
--                                        and costs are shown only if the sharer allows it.
--                        contractor_job  one job card for an outside contractor: the work asked
--                                        for, the vehicle — never the customer — plus a way to
--                                        file a report and their charge for staff to approve.
-- gereji_share_link_access  append-only log of every use of a link.
-- gereji_audit_exports      append-only record of every audit export: who, what, how many rows,
--                           and the SHA-256 of the exact file handed out.

CREATE TABLE IF NOT EXISTS gereji_share_links (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('passport','contractor_job')),
  target_id      UUID NOT NULL,
  token_hash     TEXT NOT NULL UNIQUE,
  recipient      TEXT NOT NULL,
  purpose        TEXT NOT NULL,
  include_costs  BOOLEAN NOT NULL DEFAULT false,
  include_prior_owners BOOLEAN NOT NULL DEFAULT false,
  expires_at     TIMESTAMPTZ NOT NULL,
  revoked_at     TIMESTAMPTZ,
  revoked_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  last_used_at   TIMESTAMPTZ,
  created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_share_links_target ON gereji_share_links(tenant_id, kind, target_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gereji_share_link_access (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  link_id     UUID NOT NULL REFERENCES gereji_share_links(id) ON DELETE CASCADE,
  action      TEXT NOT NULL,
  detail      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_share_access ON gereji_share_link_access(tenant_id, link_id, created_at);

CREATE TABLE IF NOT EXISTS gereji_audit_exports (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  target_id   UUID NOT NULL,
  row_count   INT NOT NULL,
  sha256      TEXT NOT NULL,
  exported_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['gereji_share_links','gereji_share_link_access','gereji_audit_exports'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS gereji_share_link_access_append_only ON gereji_share_link_access;
CREATE TRIGGER gereji_share_link_access_append_only BEFORE UPDATE OR DELETE ON gereji_share_link_access
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
DROP TRIGGER IF EXISTS gereji_audit_exports_append_only ON gereji_audit_exports;
CREATE TRIGGER gereji_audit_exports_append_only BEFORE UPDATE OR DELETE ON gereji_audit_exports
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
