-- ============================================================================
-- Migration 972: Asset Passport claim trust tiers (V0..V4), normalized
-- multi-jurisdiction identifiers, privacy-filtered ownership transfers,
-- and dispute/correction workflow.
-- ============================================================================

ALTER TABLE gereji_asset_history
  ADD COLUMN IF NOT EXISTS trust_level TEXT NOT NULL DEFAULT 'V1',
  ADD COLUMN IF NOT EXISTS data_layer TEXT NOT NULL DEFAULT 'eligible_transferable_history',
  ADD COLUMN IF NOT EXISTS provenance_org TEXT;

DO $$
BEGIN
  ALTER TABLE gereji_asset_history DROP CONSTRAINT IF EXISTS chk_gereji_asset_history_trust_level;
  ALTER TABLE gereji_asset_history
    ADD CONSTRAINT chk_gereji_asset_history_trust_level
    CHECK (trust_level IN ('V0', 'V1', 'V2', 'V3', 'V4'));
END $$;

CREATE TABLE IF NOT EXISTS gereji_asset_identifiers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id          UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL CHECK (kind IN (
    'vin', 'chassis', 'registration', 'engine_number', 'manufacturer_serial',
    'hull_id', 'imo_number', 'aircraft_tail', 'equipment_serial'
  )),
  raw_value         TEXT NOT NULL,
  normalized_value  TEXT NOT NULL,
  jurisdiction      TEXT,
  issuer            TEXT,
  trust_level       TEXT NOT NULL DEFAULT 'V0' CHECK (trust_level IN ('V0', 'V1', 'V2', 'V3', 'V4')),
  evidence_ref      TEXT,
  is_primary        BOOLEAN NOT NULL DEFAULT false,
  retired_at        TIMESTAMPTZ,
  created_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gereji_asset_identifiers_lookup
  ON gereji_asset_identifiers (tenant_id, kind, normalized_value)
  WHERE retired_at IS NULL;

CREATE TABLE IF NOT EXISTS gereji_asset_transfers (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id             UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  from_customer_id     UUID REFERENCES customers(id) ON DELETE SET NULL,
  to_customer_id       UUID REFERENCES customers(id) ON DELETE RESTRICT,
  status               TEXT NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated', 'accepted', 'cancelled', 'disputed')),
  encumbrance_cleared  BOOLEAN NOT NULL DEFAULT false,
  evidence_ref         TEXT,
  notes                TEXT,
  initiated_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  accepted_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  initiated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at         TIMESTAMPTZ,
  cancelled_at         TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_gereji_asset_transfers_asset
  ON gereji_asset_transfers (tenant_id, asset_id, initiated_at DESC);

CREATE TABLE IF NOT EXISTS gereji_asset_disputes (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id          UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  history_id        UUID REFERENCES gereji_asset_history(id) ON DELETE SET NULL,
  transfer_id       UUID REFERENCES gereji_asset_transfers(id) ON DELETE SET NULL,
  reason            TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'rejected')),
  resolution_note   TEXT,
  opened_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at       TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_gereji_asset_disputes_open
  ON gereji_asset_disputes (tenant_id, asset_id, status);

ALTER TABLE gereji_asset_identifiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE gereji_asset_identifiers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON gereji_asset_identifiers;
CREATE POLICY tenant_isolation_policy ON gereji_asset_identifiers
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE gereji_asset_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE gereji_asset_transfers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON gereji_asset_transfers;
CREATE POLICY tenant_isolation_policy ON gereji_asset_transfers
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE gereji_asset_disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE gereji_asset_disputes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON gereji_asset_disputes;
CREATE POLICY tenant_isolation_policy ON gereji_asset_disputes
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      gereji_asset_identifiers,
      gereji_asset_transfers,
      gereji_asset_disputes
    TO hudumika_app;
  END IF;
END $$;
