-- 970: Public customer self-booking links for Yard & Wash bays (hourly wash & parking).
--
-- A manager issues a shareable public booking link per branch (one active link per
-- branch, or replaced cleanly). Customers open /book/<token> on their phone/app to
-- book a washing bay by the hour or reserve a parking slot without signing in.
-- Double-booking a wash bay or overlapping space reservations are still rejected
-- at the database level via 951's EXCLUDE USING gist constraints.

CREATE TABLE IF NOT EXISTS gereji_yard_booking_links (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id    UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  label        TEXT NOT NULL DEFAULT 'Customer yard & wash booking',
  active       BOOLEAN NOT NULL DEFAULT true,
  last_used_at TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  revoked_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_yard_booking_links_branch
  ON gereji_yard_booking_links(tenant_id, branch_id, created_at DESC);

ALTER TABLE gereji_wash_bookings
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'staff',
  ADD COLUMN IF NOT EXISTS customer_name TEXT,
  ADD COLUMN IF NOT EXISTS customer_phone TEXT,
  ADD COLUMN IF NOT EXISTS notes TEXT;

ALTER TABLE gereji_visits
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'staff';

DO $$ BEGIN
  ALTER TABLE gereji_yard_booking_links ENABLE ROW LEVEL SECURITY;
  ALTER TABLE gereji_yard_booking_links FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_isolation ON gereji_yard_booking_links;
  CREATE POLICY tenant_isolation ON gereji_yard_booking_links
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON gereji_yard_booking_links TO hudumika_app;
  END IF;
END $$;
