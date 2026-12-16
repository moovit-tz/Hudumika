-- 1044_gulax_ecosystem_marketplace_and_controls.sql
-- Additive, idempotent migration for:
--  1. Workspace business capabilities (separate from industries & subscriptions)
--  2. Shared cross-tenant marketplace publication projection, cross-tenant orders & RFQs
--  3. Finance sales-backed verified summaries, lender consent grants, and business-borrower support
--  4. Insurance direct-business cover support (no mandatory distributor appointment or motor fields)
--  5. Sandbox commercial bundles, idempotent billable usage events, and integration centre state

-- ── 1. Workspace business capabilities ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS gulax_workspace_capabilities (
  tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  can_workshop BOOLEAN NOT NULL DEFAULT true,
  can_buy_marketplace BOOLEAN NOT NULL DEFAULT true,
  can_sell_marketplace BOOLEAN NOT NULL DEFAULT false,
  can_rent_equipment BOOLEAN NOT NULL DEFAULT false,
  can_apply_finance BOOLEAN NOT NULL DEFAULT true,
  can_underwrite_finance BOOLEAN NOT NULL DEFAULT false,
  can_buy_insurance BOOLEAN NOT NULL DEFAULT true,
  can_underwrite_insurance BOOLEAN NOT NULL DEFAULT false,
  can_originate_dealer_sales BOOLEAN NOT NULL DEFAULT false,
  allow_anonymous_catalog BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE gulax_workspace_capabilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_workspace_capabilities FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gulax_workspace_capabilities_tenant ON gulax_workspace_capabilities;
CREATE POLICY gulax_workspace_capabilities_tenant ON gulax_workspace_capabilities
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ── 2. Shared marketplace publication fields on products ────────────────────
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS marketplace_visibility TEXT NOT NULL DEFAULT 'private',
  ADD COLUMN IF NOT EXISTS moderation_status TEXT NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS allow_sale BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS allow_rental BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS min_order_qty INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS lead_time_days INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivery_modes JSONB NOT NULL DEFAULT '["collection"]'::jsonb,
  ADD COLUMN IF NOT EXISTS fitting_available BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fitment_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS item_condition TEXT NOT NULL DEFAULT 'new';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_marketplace_visibility_chk') THEN
    ALTER TABLE products
      ADD CONSTRAINT products_marketplace_visibility_chk
      CHECK (marketplace_visibility IN ('private', 'internal_marketplace', 'public_external'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_moderation_chk') THEN
    ALTER TABLE products
      ADD CONSTRAINT products_moderation_chk
      CHECK (moderation_status IN ('pending', 'approved', 'paused', 'withdrawn', 'rejected'));
  END IF;
END $$;

-- Minimal safe published projection readable across participating tenants.
-- Contains NO cost_price, NO private supplier terms, NO private stock counts, NO internal notes.
CREATE TABLE IF NOT EXISTS gulax_marketplace_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id UUID NOT NULL UNIQUE,
  seller_name TEXT NOT NULL,
  seller_branch_label TEXT,
  title TEXT NOT NULL,
  sku TEXT,
  brand TEXT,
  category_name TEXT,
  industry_key TEXT NOT NULL DEFAULT 'cars',
  item_condition TEXT NOT NULL DEFAULT 'new',
  short_desc TEXT,
  description TEXT,
  thumbnail TEXT,
  images JSONB NOT NULL DEFAULT '[]'::jsonb,
  fitment_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  unit TEXT NOT NULL DEFAULT 'piece',
  retail_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  trade_price NUMERIC(14,2),
  currency TEXT NOT NULL DEFAULT 'TZS',
  allow_sale BOOLEAN NOT NULL DEFAULT true,
  allow_rental BOOLEAN NOT NULL DEFAULT false,
  min_order_qty INTEGER NOT NULL DEFAULT 1,
  lead_time_days INTEGER NOT NULL DEFAULT 0,
  delivery_modes JSONB NOT NULL DEFAULT '["collection"]'::jsonb,
  fitting_available BOOLEAN NOT NULL DEFAULT false,
  availability_status TEXT NOT NULL DEFAULT 'in_stock' CHECK (availability_status IN ('in_stock', 'low_stock', 'out_of_stock')),
  visibility TEXT NOT NULL DEFAULT 'internal_marketplace' CHECK (visibility IN ('private', 'internal_marketplace', 'public_external')),
  moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_status IN ('pending', 'approved', 'paused', 'withdrawn', 'rejected')),
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gulax_mkt_listings_pub
  ON gulax_marketplace_listings (visibility, moderation_status, availability_status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_gulax_mkt_listings_seller
  ON gulax_marketplace_listings (seller_tenant_id, updated_at DESC);

ALTER TABLE gulax_marketplace_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_marketplace_listings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gulax_mkt_listings_read ON gulax_marketplace_listings;
CREATE POLICY gulax_mkt_listings_read ON gulax_marketplace_listings
  FOR SELECT
  USING (
    seller_tenant_id = current_setting('app.tenant_id', true)::uuid
    OR (visibility IN ('internal_marketplace', 'public_external') AND moderation_status = 'approved')
  );
DROP POLICY IF EXISTS gulax_mkt_listings_write ON gulax_marketplace_listings;
CREATE POLICY gulax_mkt_listings_write ON gulax_marketplace_listings
  FOR ALL
  USING (seller_tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (seller_tenant_id = current_setting('app.tenant_id', true)::uuid);

-- Cross-tenant buyer <-> seller order linkage (one row per seller sub-order; supports job card link & Tuma parcel)
CREATE TABLE IF NOT EXISTS gulax_marketplace_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number TEXT NOT NULL,
  order_group_key TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  buyer_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  buyer_tenant_name TEXT NOT NULL,
  buyer_user_id UUID NOT NULL,
  seller_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  seller_tenant_name TEXT NOT NULL,
  seller_order_id UUID,
  buyer_job_card_id UUID,
  rfq_id UUID,
  status TEXT NOT NULL DEFAULT 'placed' CHECK (status IN (
    'placed', 'confirmed', 'picking', 'dispatched', 'partially_received',
    'received', 'discrepancy', 'delivery_failed', 'returned', 'cancelled'
  )),
  currency TEXT NOT NULL DEFAULT 'TZS',
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
  delivery_fee NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  items_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  delivery_mode TEXT NOT NULL DEFAULT 'collection' CHECK (delivery_mode IN ('collection', 'tuma_parcel', 'seller_delivery')),
  delivery_address TEXT,
  tuma_parcel_id UUID,
  tuma_tracking_code TEXT,
  tuma_delivery_status TEXT,
  tuma_request_key TEXT,
  pod_reference TEXT,
  dispatched_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ,
  accepted_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  discrepancy_notes TEXT,
  issued_to_job_at TIMESTAMPTZ,
  issued_to_job_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (buyer_tenant_id, seller_tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_gulax_mkt_orders_buyer ON gulax_marketplace_orders (buyer_tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gulax_mkt_orders_seller ON gulax_marketplace_orders (seller_tenant_id, created_at DESC);

ALTER TABLE gulax_marketplace_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_marketplace_orders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gulax_mkt_orders_party ON gulax_marketplace_orders;
CREATE POLICY gulax_mkt_orders_party ON gulax_marketplace_orders
  USING (
    buyer_tenant_id = current_setting('app.tenant_id', true)::uuid
    OR seller_tenant_id = current_setting('app.tenant_id', true)::uuid
  )
  WITH CHECK (
    buyer_tenant_id = current_setting('app.tenant_id', true)::uuid
    OR seller_tenant_id = current_setting('app.tenant_id', true)::uuid
  );

-- Cross-tenant Request for Quotation (RFQ), counteroffer, expiry & conversion
CREATE TABLE IF NOT EXISTS gulax_marketplace_rfqs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_number TEXT NOT NULL,
  buyer_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  buyer_tenant_name TEXT NOT NULL,
  buyer_user_id UUID NOT NULL,
  seller_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  seller_tenant_name TEXT NOT NULL,
  buyer_job_card_id UUID,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN (
    'requested', 'quoted', 'countered', 'approved', 'rejected', 'expired', 'converted'
  )),
  currency TEXT NOT NULL DEFAULT 'TZS',
  delivery_mode TEXT NOT NULL DEFAULT 'collection',
  delivery_fee NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_rate NUMERIC(6,4) NOT NULL DEFAULT 0,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  quoted_total NUMERIC(14,2) NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  expires_at TIMESTAMPTZ,
  buyer_notes TEXT,
  seller_notes TEXT,
  converted_order_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gulax_mkt_rfqs_buyer ON gulax_marketplace_rfqs (buyer_tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gulax_mkt_rfqs_seller ON gulax_marketplace_rfqs (seller_tenant_id, created_at DESC);

ALTER TABLE gulax_marketplace_rfqs ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_marketplace_rfqs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gulax_mkt_rfqs_party ON gulax_marketplace_rfqs;
CREATE POLICY gulax_mkt_rfqs_party ON gulax_marketplace_rfqs
  USING (
    buyer_tenant_id = current_setting('app.tenant_id', true)::uuid
    OR seller_tenant_id = current_setting('app.tenant_id', true)::uuid
  )
  WITH CHECK (
    buyer_tenant_id = current_setting('app.tenant_id', true)::uuid
    OR seller_tenant_id = current_setting('app.tenant_id', true)::uuid
  );

-- ── 3. Finance marketplace: business borrower & verified sales summaries ────
CREATE TABLE IF NOT EXISTS gulax_finance_sales_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  generated_by UUID NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  currency TEXT NOT NULL DEFAULT 'TZS',
  gross_sales NUMERIC(16,2) NOT NULL DEFAULT 0,
  net_settled_sales NUMERIC(16,2) NOT NULL DEFAULT 0,
  refunds_total NUMERIC(16,2) NOT NULL DEFAULT 0,
  reversals_total NUMERIC(16,2) NOT NULL DEFAULT 0,
  discounts_total NUMERIC(16,2) NOT NULL DEFAULT 0,
  outstanding_receivables NUMERIC(16,2) NOT NULL DEFAULT 0,
  verified_order_count INTEGER NOT NULL DEFAULT 0,
  excluded_deposits_total NUMERIC(16,2) NOT NULL DEFAULT 0,
  excluded_unverified_total NUMERIC(16,2) NOT NULL DEFAULT 0,
  channel_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  monthly_trend JSONB NOT NULL DEFAULT '[]'::jsonb,
  data_gaps JSONB NOT NULL DEFAULT '[]'::jsonb,
  methodology_notes TEXT NOT NULL,
  immutable_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE gulax_finance_sales_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_finance_sales_summaries FORCE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS gulax_finance_sales_summary_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  summary_id UUID NOT NULL REFERENCES gulax_finance_sales_summaries(id) ON DELETE CASCADE,
  applicant_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL DEFAULT 'working_capital_underwriting',
  consent_version TEXT NOT NULL DEFAULT 'v1',
  granted_by UUID NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID,
  access_count INTEGER NOT NULL DEFAULT 0,
  last_accessed_at TIMESTAMPTZ,
  UNIQUE (summary_id, provider_tenant_id)
);

ALTER TABLE gulax_finance_sales_summary_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_finance_sales_summary_grants FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gulax_fin_sales_sum_policy ON gulax_finance_sales_summaries;
CREATE POLICY gulax_fin_sales_sum_policy ON gulax_finance_sales_summaries
  USING (
    tenant_id = current_setting('app.tenant_id', true)::uuid
    OR EXISTS (
      SELECT 1 FROM gulax_finance_sales_summary_grants g
      WHERE g.summary_id = gulax_finance_sales_summaries.id
        AND g.provider_tenant_id = current_setting('app.tenant_id', true)::uuid
        AND g.revoked_at IS NULL
        AND g.expires_at > now()
    )
  )
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

DROP POLICY IF EXISTS gulax_fin_sales_grants_policy ON gulax_finance_sales_summary_grants;
CREATE POLICY gulax_fin_sales_grants_policy ON gulax_finance_sales_summary_grants
  USING (
    applicant_tenant_id = current_setting('app.tenant_id', true)::uuid
    OR provider_tenant_id = current_setting('app.tenant_id', true)::uuid
  )
  WITH CHECK (
    applicant_tenant_id = current_setting('app.tenant_id', true)::uuid
    OR provider_tenant_id = current_setting('app.tenant_id', true)::uuid
  );

-- Allow tenant-business borrowing without inventing a retail customer or vehicle
ALTER TABLE gulax_finance_applications
  ALTER COLUMN customer_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS applicant_type TEXT NOT NULL DEFAULT 'customer',
  ADD COLUMN IF NOT EXISTS sales_summary_id UUID REFERENCES gulax_finance_sales_summaries(id);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gulax_fin_apps_applicant_type_chk') THEN
    ALTER TABLE gulax_finance_applications
      ADD CONSTRAINT gulax_fin_apps_applicant_type_chk
      CHECK (applicant_type IN ('customer', 'tenant_business'));
  END IF;
END $$;

-- ── 4. Insurance marketplace: direct business cover without distributor req ─
ALTER TABLE gulax_ins_requests
  ALTER COLUMN customer_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS application_mode TEXT NOT NULL DEFAULT 'distributor',
  ADD COLUMN IF NOT EXISTS risk_details JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gulax_ins_requests_app_mode_chk') THEN
    ALTER TABLE gulax_ins_requests
      ADD CONSTRAINT gulax_ins_requests_app_mode_chk
      CHECK (application_mode IN ('distributor', 'direct_business'));
  END IF;
END $$;

-- ── 5. Commercial sandbox bundles, idempotent billable events & integrations ─
CREATE TABLE IF NOT EXISTS gulax_commercial_offers (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  buyer_profile TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'sandbox_draft' CHECK (status IN ('sandbox_draft', 'active', 'retired')),
  base_price_monthly NUMERIC(14,2) NOT NULL DEFAULT 0,
  base_price_annual NUMERIC(14,2) NOT NULL DEFAULT 0,
  extra_seat_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  extra_branch_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  included_seats INTEGER NOT NULL DEFAULT 3,
  included_branches INTEGER NOT NULL DEFAULT 1,
  included_messages INTEGER NOT NULL DEFAULT 100,
  overage_message_rate NUMERIC(10,2) NOT NULL DEFAULT 50,
  currency TEXT NOT NULL DEFAULT 'TZS',
  included_apps JSONB NOT NULL DEFAULT '[]'::jsonb,
  dependencies JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_addon BOOLEAN NOT NULL DEFAULT false,
  is_sandbox_only BOOLEAN NOT NULL DEFAULT true,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gulax_tenant_offer_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  offer_code TEXT NOT NULL REFERENCES gulax_commercial_offers(code),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trial', 'active', 'grace', 'suspended', 'cancelled')),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'annual')),
  extra_seats INTEGER NOT NULL DEFAULT 0,
  extra_branches INTEGER NOT NULL DEFAULT 0,
  activated_by UUID,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, offer_code)
);

ALTER TABLE gulax_tenant_offer_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_tenant_offer_subscriptions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gulax_tenant_offers_policy ON gulax_tenant_offer_subscriptions;
CREATE POLICY gulax_tenant_offers_policy ON gulax_tenant_offer_subscriptions
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE TABLE IF NOT EXISTS gulax_billable_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_transaction_id TEXT NOT NULL,
  charge_type TEXT NOT NULL,
  event_version INTEGER NOT NULL DEFAULT 1,
  quantity NUMERIC(14,4) NOT NULL DEFAULT 1,
  unit_rate NUMERIC(14,2) NOT NULL DEFAULT 0,
  amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  credited_quantity NUMERIC(14,4) NOT NULL DEFAULT 0,
  credited_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'TZS',
  billing_period TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'invoiced', 'credited', 'void')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_transaction_id, charge_type, event_version)
);

ALTER TABLE gulax_billable_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_billable_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gulax_billable_events_policy ON gulax_billable_events;
CREATE POLICY gulax_billable_events_policy ON gulax_billable_events
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE TABLE IF NOT EXISTS gulax_integration_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  app_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN (
    'unavailable', 'available', 'included', 'awaiting_approval',
    'configuring', 'connected', 'degraded', 'paused', 'disconnected'
  )),
  branch_id UUID,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_sync_at TIMESTAMPTZ,
  pending_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, app_key)
);

ALTER TABLE gulax_integration_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_integration_connections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gulax_integration_conn_policy ON gulax_integration_connections;
CREATE POLICY gulax_integration_conn_policy ON gulax_integration_connections
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- Seed configurable sandbox commercial offers (idempotent; marked is_sandbox_only = true)
INSERT INTO gulax_commercial_offers (
  code, name, buyer_profile, status, base_price_monthly, base_price_annual,
  extra_seat_price, extra_branch_price, included_seats, included_branches,
  included_messages, overage_message_rate, currency, included_apps, is_addon, is_sandbox_only
) VALUES
  ('workshop_essentials', 'Workshop Essentials', 'Solo fundi or garage', 'sandbox_draft', 50000, 500000, 5000, 15000, 3, 1, 100, 50, 'TZS', '["gulax","ondi","workspace","contacts","finops"]'::jsonb, false, true),
  ('garage_pro', 'Garage Pro', 'Growing garage', 'sandbox_draft', 120000, 1200000, 8000, 25000, 8, 2, 300, 45, 'TZS', '["gulax","ondi","workspace","crm","calendar","tasks","notes","nexushr","finops","petti","cloud","sign","studio"]'::jsonb, false, true),
  ('parts_rentals', 'Parts & Rentals', 'Merchant or garage add-on', 'sandbox_draft', 65000, 650000, 5000, 20000, 5, 1, 150, 50, 'TZS', '["gulax","store","pos","seal","tuma"]'::jsonb, true, true),
  ('fleet_care', 'Fleet Care', 'Fleet or contracted workshop', 'sandbox_draft', 140000, 1400000, 7500, 25000, 10, 2, 400, 45, 'TZS', '["gulax","tracking","projects","hudubi"]'::jsonb, true, true),
  ('import_distribution', 'Import & Distribution', 'Parts importer', 'sandbox_draft', 160000, 1600000, 10000, 30000, 8, 2, 250, 50, 'TZS', '["gulax","clearos","cargotracker","demurrage","seal","finops","store"]'::jsonb, true, true),
  ('customer_growth', 'Customer Growth', 'Garage or shop', 'sandbox_draft', 55000, 550000, 5000, 15000, 4, 1, 500, 40, 'TZS', '["gulax","onesite","onsite","pulse","sms","email","bliss"]'::jsonb, true, true),
  ('finance_partner', 'Finance Partner', 'Bank, MFI, SACCO or lessor', 'sandbox_draft', 220000, 2200000, 12000, 40000, 10, 2, 300, 45, 'TZS', '["gulax","nexushr","cloud","sign","finops","studio","hudubi"]'::jsonb, false, true),
  ('insurance_partner', 'Insurance Partner', 'Insurer or authorised underwriter', 'sandbox_draft', 220000, 2200000, 12000, 40000, 10, 2, 300, 45, 'TZS', '["gulax","nexushr","cloud","sign","finops","studio","hudubi"]'::jsonb, false, true),
  ('enterprise_controls', 'Enterprise Controls', 'Multi-branch operators', 'sandbox_draft', 280000, 2800000, 15000, 50000, 20, 5, 1000, 35, 'TZS', '["gulax","complyos","ngao","lexcore","zentra","hudubi","developer"]'::jsonb, true, true)
ON CONFLICT (code) DO NOTHING;

-- Grant permissions to restricted app role hudumika_app if it exists
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      gulax_workspace_capabilities,
      gulax_marketplace_listings,
      gulax_marketplace_orders,
      gulax_marketplace_rfqs,
      gulax_finance_sales_summaries,
      gulax_finance_sales_summary_grants,
      gulax_commercial_offers,
      gulax_tenant_offer_subscriptions,
      gulax_billable_events,
      gulax_integration_connections
    TO hudumika_app;
  END IF;
END $$;
