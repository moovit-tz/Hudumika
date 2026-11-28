-- 926_seal_tariff_book.sql
-- Turns a customer tariff (migration 925) into an ICD tariff book:
--
--   * Storage per container, priced by size (20 ft / 40 ft), counted from
--     gate-in to gate-out with free days and day bands. Each band in
--     rate_bands may carry daily_rate_40 next to daily_rate (20 ft).
--   * Named service charges (handling, port transfer, customs verification,
--     DG surcharge, removal, change of status, drop-off, transport…), each
--     with a 20 ft and 40 ft rate, its own currency, and the event that
--     triggers it. Charges with trigger 'manual' are added by a clerk.
--   * Contract terms: reference, payment days, minimum monthly volume and
--     documentation notice.
--
-- Every billed charge is one seal_billed_events row whose unique key now
-- includes the charge code, so the same gate-in can carry a handling fee
-- and a transfer fee, each billed exactly once.

ALTER TABLE seal_customer_tariffs DROP CONSTRAINT IF EXISTS seal_customer_tariffs_billing_method_check;
ALTER TABLE seal_customer_tariffs ADD CONSTRAINT seal_customer_tariffs_billing_method_check
  CHECK (billing_method IN ('flat_per_lot','per_cbm','per_container'));
ALTER TABLE seal_customer_tariffs
  ADD COLUMN IF NOT EXISTS contract_ref            VARCHAR(100),
  ADD COLUMN IF NOT EXISTS payment_terms_days      INTEGER CHECK (payment_terms_days IS NULL OR payment_terms_days BETWEEN 0 AND 365),
  ADD COLUMN IF NOT EXISTS min_containers_per_month INTEGER CHECK (min_containers_per_month IS NULL OR min_containers_per_month >= 0),
  ADD COLUMN IF NOT EXISTS notice_days_before_eta  INTEGER CHECK (notice_days_before_eta IS NULL OR notice_days_before_eta >= 0),
  ADD COLUMN IF NOT EXISTS notes                   TEXT;

CREATE TABLE IF NOT EXISTS seal_tariff_charges (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  tariff_id   UUID NOT NULL REFERENCES seal_customer_tariffs(id) ON DELETE CASCADE,
  code        VARCHAR(40) NOT NULL CHECK (code ~ '^[a-z0-9_]+$'),
  name        VARCHAR(200) NOT NULL,
  trigger     TEXT NOT NULL CHECK (trigger IN ('gate_in','gate_out','lift','examination','dg_container','manual')),
  unit        TEXT NOT NULL DEFAULT 'per_container' CHECK (unit IN ('per_container','per_consignment')),
  rate_20     NUMERIC(14,2) NOT NULL CHECK (rate_20 >= 0),
  rate_40     NUMERIC(14,2) CHECK (rate_40 IS NULL OR rate_40 >= 0),
  currency    CHAR(3) NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tariff_id, code)
);
CREATE INDEX IF NOT EXISTS idx_seal_tariff_charges_tariff ON seal_tariff_charges(tenant_id, tariff_id);

-- A clerk's manual charge (e.g. change of status, transport) against a consignment.
CREATE TABLE IF NOT EXISTS seal_consignment_charges (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  consignment_id UUID NOT NULL REFERENCES seal_consignments(id) ON DELETE CASCADE,
  container_id   UUID REFERENCES seal_containers(id) ON DELETE SET NULL,
  charge_id      UUID NOT NULL REFERENCES seal_tariff_charges(id) ON DELETE RESTRICT,
  qty            NUMERIC(10,2) NOT NULL DEFAULT 1 CHECK (qty > 0),
  note           TEXT,
  created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_seal_consignment_charges ON seal_consignment_charges(tenant_id, consignment_id);

-- Container storage watermark, like seal_lots.storage_billed_through.
ALTER TABLE seal_containers ADD COLUMN IF NOT EXISTS storage_billed_through DATE;

ALTER TABLE seal_billed_events DROP CONSTRAINT IF EXISTS seal_billed_events_source_type_check;
ALTER TABLE seal_billed_events ADD CONSTRAINT seal_billed_events_source_type_check
  CHECK (source_type IN ('yard_move','container','examination','manual_charge','container_service','repair_estimate'));
ALTER TABLE seal_billed_events
  ADD COLUMN IF NOT EXISTS charge_code  VARCHAR(40) NOT NULL DEFAULT 'lift',
  ADD COLUMN IF NOT EXISTS container_id UUID REFERENCES seal_containers(id) ON DELETE SET NULL;
ALTER TABLE seal_billed_events DROP CONSTRAINT IF EXISTS seal_billed_events_tenant_id_source_type_source_id_key;
DROP INDEX IF EXISTS uq_seal_billed_events_charge;
CREATE UNIQUE INDEX uq_seal_billed_events_charge ON seal_billed_events(tenant_id, source_type, source_id, charge_code);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['seal_tariff_charges','seal_consignment_charges'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation_policy ON %I FOR ALL
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
