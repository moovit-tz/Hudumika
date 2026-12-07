-- 960: Gereji supplier portal.
--
-- A garage gives one of its suppliers (the FinOps `suppliers` record) a private link. Through it
-- the supplier keeps a price list of the parts it can supply to that garage. No supplier
-- accounts or passwords: the link is the key, stored only as a SHA-256 hash, revocable and
-- expiring. Listings belong to the garage's tenant; the garage's staff read them next to their
-- own parts. Every change is recorded in an append-only history so the garage can see what a
-- supplier changed and when (price changes in particular).

CREATE TABLE IF NOT EXISTS gereji_supplier_portal_links (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  supplier_id     UUID NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  token_hash      TEXT NOT NULL UNIQUE,
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ,
  revoked_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  last_used_at    TIMESTAMPTZ,
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_sp_links_supplier ON gereji_supplier_portal_links(tenant_id, supplier_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gereji_supplier_listings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  supplier_id     UUID NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  name            TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 200),
  part_number     TEXT,
  brand           TEXT,
  category        TEXT,
  description     TEXT,
  condition       TEXT NOT NULL DEFAULT 'new' CHECK (condition IN ('new','oem','aftermarket','used','refurbished')),
  unit_price      NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  currency        CHAR(3) NOT NULL,
  -- What the supplier says it has; not the garage's stock (that is inventory).
  available_qty   INT CHECK (available_qty IS NULL OR available_qty >= 0),
  lead_time_days  INT CHECK (lead_time_days IS NULL OR lead_time_days BETWEEN 0 AND 365),
  is_active       BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_sp_listings_supplier ON gereji_supplier_listings(tenant_id, supplier_id, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_sp_listings_partno
  ON gereji_supplier_listings(tenant_id, supplier_id, lower(part_number)) WHERE part_number IS NOT NULL;

CREATE TABLE IF NOT EXISTS gereji_supplier_listing_history (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  listing_id      UUID NOT NULL REFERENCES gereji_supplier_listings(id) ON DELETE CASCADE,
  action          TEXT NOT NULL CHECK (action IN ('created','updated','deactivated','reactivated')),
  changes         JSONB NOT NULL DEFAULT '{}'::jsonb,
  via             TEXT NOT NULL CHECK (via IN ('supplier_link','staff')),
  via_link_id     UUID REFERENCES gereji_supplier_portal_links(id) ON DELETE SET NULL,
  actor_user_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_sp_hist_listing ON gereji_supplier_listing_history(tenant_id, listing_id, created_at DESC);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['gereji_supplier_portal_links','gereji_supplier_listings','gereji_supplier_listing_history'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS gereji_supplier_listing_history_append_only ON gereji_supplier_listing_history;
CREATE TRIGGER gereji_supplier_listing_history_append_only BEFORE UPDATE OR DELETE ON gereji_supplier_listing_history
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
