-- 962: Gereji hire (components, tools, equipment, replacement units) by elapsed hour, meter
-- hour or day. The unit hired out is an asset passport (gereji_assets).
--
--   rates      one active rate card per asset and basis: rate, minimum, rounding, grace, late
--              rate, deposit. A contract copies the terms, so changing a rate never reprices it.
--   contracts  reserved → out → returned → settled (or cancelled). The booked period of
--              reserved/out contracts can't overlap for one asset (exclusion constraint).
--   events     append-only history: reservation, extension, deposit, out, return, damage,
--              settlement, refund, cancellation — with the journal each money event posted.
--   damage     assessments at return: charged (an invoice line) or waived, with who decided.
--
-- Money: a deposit is a liability while held (Dr cash/bank, Cr 2180 Customer Deposits Held).
-- Settlement issues one FinOps invoice (hire, late, damage), applies the deposit to it as a
-- payment out of 2180, and refunds any remainder (Dr 2180, Cr cash/bank). Any balance left on
-- the invoice is paid like any other invoice, in parts if need be.

INSERT INTO chart_of_accounts (tenant_id, code, name, type, subtype, normal_balance, is_system)
SELECT DISTINCT c.tenant_id, '2180', 'Customer Deposits Held', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT', true
FROM chart_of_accounts c
ON CONFLICT (tenant_id, code) DO NOTHING;

CREATE TABLE IF NOT EXISTS gereji_hire_rates (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id        UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  basis           TEXT NOT NULL CHECK (basis IN ('elapsed_hour','meter_hour','day')),
  rate            NUMERIC(14,2) NOT NULL CHECK (rate >= 0),
  currency        CHAR(3) NOT NULL,
  minimum_units   NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (minimum_units >= 0),
  rounding        TEXT NOT NULL DEFAULT 'up' CHECK (rounding IN ('up','half_up','exact')),
  grace_minutes   INT NOT NULL DEFAULT 0 CHECK (grace_minutes BETWEEN 0 AND 1440),
  late_rate       NUMERIC(14,2) NOT NULL CHECK (late_rate >= 0),
  deposit_amount  NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  is_active       BOOLEAN NOT NULL DEFAULT true,
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_hire_rates_active ON gereji_hire_rates(tenant_id, asset_id, basis) WHERE is_active;

CREATE TABLE IF NOT EXISTS gereji_hire_contracts (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contract_number  TEXT NOT NULL,
  asset_id         UUID NOT NULL REFERENCES gereji_assets(id),
  customer_id      UUID NOT NULL REFERENCES customers(id),
  rate_id          UUID REFERENCES gereji_hire_rates(id) ON DELETE SET NULL,
  -- Terms as agreed (copied from the rate card).
  basis            TEXT NOT NULL CHECK (basis IN ('elapsed_hour','meter_hour','day')),
  rate             NUMERIC(14,2) NOT NULL,
  currency         CHAR(3) NOT NULL,
  minimum_units    NUMERIC(10,2) NOT NULL,
  rounding         TEXT NOT NULL CHECK (rounding IN ('up','half_up','exact')),
  grace_minutes    INT NOT NULL,
  late_rate        NUMERIC(14,2) NOT NULL,
  deposit_required NUMERIC(14,2) NOT NULL DEFAULT 0,
  agreed_start     TIMESTAMPTZ NOT NULL,
  agreed_end       TIMESTAMPTZ NOT NULL,
  booked           TSTZRANGE NOT NULL,
  status           TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','out','returned','settled','cancelled')),
  out_at           TIMESTAMPTZ, out_meter NUMERIC(14,2), out_by UUID REFERENCES users(id) ON DELETE SET NULL,
  returned_at      TIMESTAMPTZ, return_meter NUMERIC(14,2), returned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  return_condition TEXT,
  deposit_held     NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (deposit_held >= 0),
  deposit_applied  NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (deposit_applied >= 0),
  deposit_refunded NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (deposit_refunded >= 0),
  invoice_id       UUID REFERENCES sales_invoices(id),
  charge_total     NUMERIC(14,2),
  settled_at       TIMESTAMPTZ, settled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  request_key      TEXT,
  notes            TEXT,
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (agreed_end > agreed_start),
  CHECK (deposit_applied + deposit_refunded <= deposit_held),
  CONSTRAINT gereji_hire_no_double_booking EXCLUDE USING gist (tenant_id WITH =, asset_id WITH =, booked WITH &&) WHERE (status IN ('reserved','out'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_hire_contract_number ON gereji_hire_contracts(tenant_id, contract_number);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_hire_request_key ON gereji_hire_contracts(tenant_id, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gereji_hire_contracts_status ON gereji_hire_contracts(tenant_id, status, agreed_start);

CREATE TABLE IF NOT EXISTS gereji_hire_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contract_id  UUID NOT NULL REFERENCES gereji_hire_contracts(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('reserved','extended','deposit_received','out','returned','damage_assessed','invoiced','deposit_applied','deposit_refunded','cancelled')),
  detail       JSONB NOT NULL DEFAULT '{}'::jsonb,
  amount       NUMERIC(14,2),
  journal_id   UUID REFERENCES journal_entries(id),
  request_key  TEXT,
  actor_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_hire_events_contract ON gereji_hire_events(tenant_id, contract_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_hire_events_key ON gereji_hire_events(tenant_id, contract_id, request_key) WHERE request_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS gereji_hire_damage (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contract_id  UUID NOT NULL REFERENCES gereji_hire_contracts(id) ON DELETE CASCADE,
  description  TEXT NOT NULL CHECK (length(btrim(description)) >= 3),
  amount       NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  decision     TEXT NOT NULL CHECK (decision IN ('charge','waive')),
  reason       TEXT,
  assessed_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['gereji_hire_rates','gereji_hire_contracts','gereji_hire_events','gereji_hire_damage'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS gereji_hire_events_append_only ON gereji_hire_events;
CREATE TRIGGER gereji_hire_events_append_only BEFORE UPDATE OR DELETE ON gereji_hire_events
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
DROP TRIGGER IF EXISTS gereji_hire_damage_append_only ON gereji_hire_damage;
CREATE TRIGGER gereji_hire_damage_append_only BEFORE UPDATE OR DELETE ON gereji_hire_damage
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
