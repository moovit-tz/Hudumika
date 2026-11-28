-- 925_seal_tariffs.sql
-- Storage tariffs with free days and day bands, per-customer contract
-- tariffs, and per-lift service charges that can never be billed twice.
--
-- Pricing order for a lot: the owner's active contract tariff for that
-- warehouse (effective on the billing date), else the warehouse's own
-- defaults. A warehouse with no bands keeps today's flat daily rate.
-- Bands use lib/tiered-rate.ts, the same calculator Demurrage uses.

ALTER TABLE seal_compartments
  ADD COLUMN IF NOT EXISTS free_days          INTEGER NOT NULL DEFAULT 0 CHECK (free_days BETWEEN 0 AND 365),
  ADD COLUMN IF NOT EXISTS storage_rate_bands JSONB,
  ADD COLUMN IF NOT EXISTS lift_fee           NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (lift_fee >= 0);

CREATE TABLE IF NOT EXISTS seal_customer_tariffs (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id     UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  owner_id           UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name               VARCHAR(200) NOT NULL,
  billing_method     TEXT NOT NULL DEFAULT 'flat_per_lot' CHECK (billing_method IN ('flat_per_lot','per_cbm')),
  free_days          INTEGER NOT NULL DEFAULT 0 CHECK (free_days BETWEEN 0 AND 365),
  -- [{from_day,to_day,daily_rate}]: chargeable days after the free days; the
  -- rate is per lot per day, or per m³ per day for per_cbm.
  rate_bands         JSONB NOT NULL,
  handling_fee_flat  NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (handling_fee_flat >= 0),
  lift_fee           NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (lift_fee >= 0),
  currency           CHAR(3) NOT NULL,
  effective_from     DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to       DATE,
  version            INTEGER NOT NULL DEFAULT 1,
  active             BOOLEAN NOT NULL DEFAULT true,
  created_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE INDEX IF NOT EXISTS idx_seal_customer_tariffs_lookup
  ON seal_customer_tariffs(tenant_id, compartment_id, owner_id, effective_from DESC) WHERE active;

-- One row per physical event that has been charged; the unique key is what
-- makes a repeated billing run (or a retried request) resolve to the
-- original charge instead of a second one.
CREATE TABLE IF NOT EXISTS seal_billed_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_type   TEXT NOT NULL CHECK (source_type IN ('yard_move')),
  source_id     UUID NOT NULL,
  invoice_id    UUID NOT NULL,
  tariff_id     UUID REFERENCES seal_customer_tariffs(id) ON DELETE SET NULL,
  tariff_version INTEGER,
  amount        NUMERIC(14,2) NOT NULL,
  currency      CHAR(3) NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_type, source_id)
);
CREATE INDEX IF NOT EXISTS idx_seal_billed_events_invoice ON seal_billed_events(tenant_id, invoice_id);

ALTER TABLE seal_customer_tariffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE seal_customer_tariffs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON seal_customer_tariffs;
CREATE POLICY tenant_isolation_policy ON seal_customer_tariffs
  FOR ALL USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE seal_billed_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE seal_billed_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON seal_billed_events;
CREATE POLICY tenant_isolation_policy ON seal_billed_events
  FOR ALL USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
