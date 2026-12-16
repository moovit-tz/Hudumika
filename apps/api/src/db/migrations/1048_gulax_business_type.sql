-- What kind of business a Gulax workspace is. One workspace runs one kind of business: a garage buys
-- cover and loans, it never writes them. A company that does both registers two workspaces.
-- No row = not chosen yet; gulax-business.service.ts treats that as a garage.
CREATE TABLE IF NOT EXISTS gulax_business_profiles (
  tenant_id      UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  business_type  TEXT NOT NULL CHECK (business_type IN ('garage', 'parts', 'dealer', 'finance', 'insurance')),
  declared_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  declared_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE gulax_business_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_business_profiles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON gulax_business_profiles;
CREATE POLICY tenant_isolation ON gulax_business_profiles
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- A workspace that already set up a lender or insurer profile has said what it is.
INSERT INTO gulax_business_profiles (tenant_id, business_type)
  SELECT provider_tenant_id, 'insurance' FROM gulax_ins_providers ON CONFLICT DO NOTHING;
INSERT INTO gulax_business_profiles (tenant_id, business_type)
  SELECT provider_tenant_id, CASE WHEN kind = 'dealer_finance' THEN 'dealer' ELSE 'finance' END FROM gulax_finance_providers ON CONFLICT DO NOTHING;

-- The branch works on these industries (subset of the workspace's own list; empty = all of them).
CREATE TABLE IF NOT EXISTS gulax_location_industries (
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  location_id   UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  industry_key  TEXT NOT NULL,
  PRIMARY KEY (tenant_id, location_id, industry_key)
);
ALTER TABLE gulax_location_industries ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_location_industries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON gulax_location_industries;
CREATE POLICY tenant_isolation ON gulax_location_industries
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON gulax_business_profiles, gulax_location_industries TO hudumika_app;
  END IF;
END $$;
