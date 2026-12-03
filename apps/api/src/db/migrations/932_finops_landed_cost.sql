-- FinOps ▸ Landed cost: rate cards, estimates, document checks and proformas.
--
-- One estimate record produces every document the client sees (quotation,
-- proforma, final invoice). An estimate is never edited in place: a change is
-- a new version sharing root_id, so a quotation already sent still matches the
-- figures it was built from. Rates are copied onto the estimate
-- (rate_snapshot), so a later tariff change never rewrites an issued one.
-- Method and rules: docs/landed-cost/workflow.md.

-- ── Rate cards ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS lc_rate_cards (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_kind    VARCHAR(20) NOT NULL CHECK (provider_kind IN ('TPA', 'ICD', 'SWISSPORT', 'SHIPPING_LINE', 'COURIER', 'TBS', 'AGENT')),
  provider_name    TEXT NOT NULL,
  version          INT NOT NULL DEFAULT 1,
  status           VARCHAR(12) NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'retired')),
  effective_from   DATE NOT NULL,
  source_document  TEXT,
  currency         VARCHAR(3) NOT NULL DEFAULT 'USD',
  billing_fx_rate  NUMERIC(14, 4),
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, provider_kind, provider_name, version)
);
CREATE INDEX IF NOT EXISTS idx_lc_rate_cards_tenant ON lc_rate_cards (tenant_id, status);

CREATE TABLE IF NOT EXISTS lc_rate_card_items (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rate_card_id     UUID NOT NULL REFERENCES lc_rate_cards(id) ON DELETE CASCADE,
  code             VARCHAR(40) NOT NULL,
  label            TEXT NOT NULL,
  charge_group     VARCHAR(16) NOT NULL CHECK (charge_group IN ('TPA', 'ICD', 'SHIPPING_LINE', 'AIRPORT', 'TBS', 'AGENT', 'DEPOSIT')),
  unit             VARCHAR(20) NOT NULL CHECK (unit IN ('per_awb', 'per_bl', 'per_kg', 'per_cbm', 'per_mt', 'per_container', 'per_consignment', 'pct')),
  pct_basis        VARCHAR(16) CHECK (pct_basis IS NULL OR pct_basis IN ('CIF', 'FOB', 'CUSTOMS_TAXES', 'DISBURSED')),
  rate             NUMERIC(18, 6) NOT NULL DEFAULT 0,
  rate_40ft        NUMERIC(18, 6),
  currency         VARCHAR(3) NOT NULL DEFAULT 'USD',
  minimum          NUMERIC(18, 6),
  vat_applies      BOOLEAN NOT NULL DEFAULT TRUE,
  modes            TEXT[] NOT NULL DEFAULT ARRAY['FCL', 'LCL', 'AIR', 'COURIER'],
  dg_only          BOOLEAN NOT NULL DEFAULT FALSE,
  include          VARCHAR(14) NOT NULL DEFAULT 'base' CHECK (include IN ('base', 'if_applicable')),
  confidence       VARCHAR(12) NOT NULL DEFAULT 'estimate' CHECK (confidence IN ('confirmed', 'estimate', 'placeholder')),
  source           TEXT,
  assumption_note  TEXT,
  sort_order       INT NOT NULL DEFAULT 0,
  UNIQUE (rate_card_id, code)
);
CREATE INDEX IF NOT EXISTS idx_lc_rate_card_items_card ON lc_rate_card_items (tenant_id, rate_card_id);

-- ── Estimates ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS lc_estimates (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  estimate_number     VARCHAR(30) NOT NULL,
  root_id             UUID,
  version             INT NOT NULL DEFAULT 1,
  status              VARCHAR(12) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'quoted', 'accepted', 'proforma', 'invoiced', 'superseded', 'cancelled')),
  title               TEXT,
  customer_id         UUID REFERENCES customers(id) ON DELETE SET NULL,
  client_name         TEXT,
  consignee_name      TEXT,
  consignee_tin       TEXT,
  mode                VARCHAR(8) NOT NULL CHECK (mode IN ('FCL', 'LCL', 'AIR', 'COURIER')),
  incoterm            VARCHAR(8),
  origin              TEXT,
  destination         TEXT,
  transport_doc_no    TEXT,
  declaration_date    DATE,
  shipment            JSONB NOT NULL DEFAULT '{}'::jsonb,
  tax_settings        JSONB NOT NULL DEFAULT '{}'::jsonb,
  switches            JSONB NOT NULL DEFAULT '{}'::jsonb,
  fx_rate             NUMERIC(14, 4) NOT NULL,
  fx_source           TEXT,
  rate_snapshot       JSONB NOT NULL DEFAULT '[]'::jsonb,
  document_facts      JSONB NOT NULL DEFAULT '{}'::jsonb,
  totals              JSONB NOT NULL DEFAULT '{}'::jsonb,
  warnings            JSONB NOT NULL DEFAULT '[]'::jsonb,
  landed_cost_usd     NUMERIC(18, 2) NOT NULL DEFAULT 0,
  confidential        BOOLEAN NOT NULL DEFAULT FALSE,
  created_via         VARCHAR(8) NOT NULL DEFAULT 'manual' CHECK (created_via IN ('manual', 'agent')),
  quotation_id        UUID REFERENCES quotations(id) ON DELETE SET NULL,
  invoice_id          UUID REFERENCES sales_invoices(id) ON DELETE SET NULL,
  notes               TEXT,
  created_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, estimate_number, version)
);
CREATE INDEX IF NOT EXISTS idx_lc_estimates_tenant ON lc_estimates (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lc_estimates_root ON lc_estimates (tenant_id, root_id);

-- The invoice lines as entered (one row per HS line).
CREATE TABLE IF NOT EXISTS lc_estimate_items (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  estimate_id         UUID NOT NULL REFERENCES lc_estimates(id) ON DELETE CASCADE,
  line_no             INT NOT NULL,
  description         TEXT NOT NULL,
  hs_code             VARCHAR(20) NOT NULL,
  qty                 NUMERIC(18, 4) NOT NULL,
  unit_price          NUMERIC(18, 6) NOT NULL,
  duty_rate           NUMERIC(8, 4) NOT NULL,
  duty_rate_status    VARCHAR(12) NOT NULL DEFAULT 'unconfirmed' CHECK (duty_rate_status IN ('confirmed', 'unconfirmed')),
  excise_rate         NUMERIC(8, 4) NOT NULL DEFAULT 0,
  origin_certificate  BOOLEAN NOT NULL DEFAULT FALSE,
  result              JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_lc_estimate_items ON lc_estimate_items (tenant_id, estimate_id);

-- The engine's output lines, plus what the provider actually billed.
CREATE TABLE IF NOT EXISTS lc_estimate_lines (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  estimate_id         UUID NOT NULL REFERENCES lc_estimates(id) ON DELETE CASCADE,
  sort_order          INT NOT NULL,
  charge_group        VARCHAR(16) NOT NULL,
  code                VARCHAR(40) NOT NULL,
  label               TEXT NOT NULL,
  basis               TEXT NOT NULL,
  qty                 NUMERIC(20, 6) NOT NULL DEFAULT 1,
  rate                NUMERIC(20, 6) NOT NULL DEFAULT 0,
  amount_usd          NUMERIC(20, 6) NOT NULL,
  amount_tzs          NUMERIC(22, 4) NOT NULL,
  vat_applies         BOOLEAN NOT NULL DEFAULT FALSE,
  line_class          VARCHAR(16) NOT NULL CHECK (line_class IN ('goods', 'statutory', 'third_party', 'agent_revenue', 'deposit')),
  source              TEXT,
  confidence          VARCHAR(12) NOT NULL CHECK (confidence IN ('confirmed', 'estimate', 'placeholder')),
  assumption_note     TEXT,
  overridden          BOOLEAN NOT NULL DEFAULT FALSE,
  actual_amount_usd   NUMERIC(20, 6),
  actual_reference    TEXT,
  actual_recorded_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  actual_recorded_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_lc_estimate_lines ON lc_estimate_lines (tenant_id, estimate_id, sort_order);

CREATE TABLE IF NOT EXISTS lc_document_checks (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  estimate_id         UUID NOT NULL REFERENCES lc_estimates(id) ON DELETE CASCADE,
  code                VARCHAR(40) NOT NULL,
  severity            VARCHAR(8) NOT NULL CHECK (severity IN ('info', 'warning', 'blocker')),
  message             TEXT NOT NULL,
  field               TEXT,
  resolved            BOOLEAN NOT NULL DEFAULT FALSE,
  resolution          TEXT,
  resolved_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_lc_document_checks ON lc_document_checks (tenant_id, estimate_id);

-- ── Proforma: the advance request. Kept out of sales_invoices on purpose —
-- it is not a receivable, never posts to the GL and is never sent to TRA VFD.
CREATE TABLE IF NOT EXISTS lc_proformas (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  estimate_id         UUID NOT NULL REFERENCES lc_estimates(id) ON DELETE CASCADE,
  proforma_number     VARCHAR(30) NOT NULL,
  status              VARCHAR(12) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'paid', 'cancelled')),
  currency            VARCHAR(3) NOT NULL DEFAULT 'USD',
  lines               JSONB NOT NULL DEFAULT '[]'::jsonb,
  disbursements_total NUMERIC(18, 2) NOT NULL DEFAULT 0,
  agent_fees_total    NUMERIC(18, 2) NOT NULL DEFAULT 0,
  agent_vat_total     NUMERIC(18, 2) NOT NULL DEFAULT 0,
  deposits_total      NUMERIC(18, 2) NOT NULL DEFAULT 0,
  advance_requested   NUMERIC(18, 2) NOT NULL DEFAULT 0,
  advance_received    NUMERIC(18, 2) NOT NULL DEFAULT 0,
  received_at         DATE,
  received_reference  TEXT,
  valid_until         DATE,
  issued_at           TIMESTAMPTZ,
  sent_at             TIMESTAMPTZ,
  created_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, proforma_number)
);
CREATE INDEX IF NOT EXISTS idx_lc_proformas ON lc_proformas (tenant_id, estimate_id);

-- ── Links from the documents back to their estimate ───────────────────────
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS landed_cost_estimate_id UUID REFERENCES lc_estimates(id) ON DELETE SET NULL;
ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS landed_cost_estimate_id UUID REFERENCES lc_estimates(id) ON DELETE SET NULL;

-- ── RLS ────────────────────────────────────────────────────────────────────
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['lc_rate_cards', 'lc_rate_card_items', 'lc_estimates', 'lc_estimate_items', 'lc_estimate_lines', 'lc_document_checks', 'lc_proformas'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'tenant_isolation_policy' AND polrelid = t::regclass) THEN
      EXECUTE format('CREATE POLICY tenant_isolation_policy ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
    END IF;
  END LOOP;
END $$;
