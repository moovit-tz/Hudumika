-- 968: Gereji Multi-Industry Foundation, Profiles, Unified Catalogue/Unit Commitments & CCTV Persistence
-- Additive, reversible migration preserving all existing Gereji and ANGA records.

-- 1. Workspace Industries (supports cars, motorcycles, bajaj, marine, generators, compressors, ac, aviation, and custom industries)
CREATE TABLE IF NOT EXISTS gereji_workspace_industries (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  industry_key           TEXT NOT NULL,
  display_name           TEXT NOT NULL,
  is_custom              BOOLEAN NOT NULL DEFAULT false,
  is_default             BOOLEAN NOT NULL DEFAULT false,
  is_enabled             BOOLEAN NOT NULL DEFAULT true,
  business_modes         JSONB NOT NULL DEFAULT '["service_company"]'::jsonb,
  terminology            JSONB NOT NULL DEFAULT '{}'::jsonb,
  asset_identifier_label TEXT NOT NULL DEFAULT 'Registration / Serial',
  meter_types            JSONB NOT NULL DEFAULT '["km"]'::jsonb,
  custom_attributes      JSONB NOT NULL DEFAULT '[]'::jsonb,
  nav_config             JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by             UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, industry_key)
);
CREATE INDEX IF NOT EXISTS idx_gereji_ws_ind_tenant ON gereji_workspace_industries(tenant_id, is_enabled);

-- 2. Verified Workspace Payment Destinations (replaces hard-coded marketplace payment details)
CREATE TABLE IF NOT EXISTS gereji_payment_destinations (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  method                 TEXT NOT NULL CHECK (method IN ('mpesa','tigopesa','airtel','bank','cash','card')),
  provider_name          TEXT NOT NULL,
  account_name           TEXT NOT NULL,
  account_number         TEXT NOT NULL,
  branch_or_instructions TEXT,
  is_verified            BOOLEAN NOT NULL DEFAULT false,
  is_active              BOOLEAN NOT NULL DEFAULT true,
  verified_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  verified_at            TIMESTAMPTZ,
  created_by             UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_pay_dest_tenant ON gereji_payment_destinations(tenant_id, is_active, is_verified);

-- Separate submitted payment references from verified FinOps payment on store orders
ALTER TABLE gereji_store_orders
  ADD COLUMN IF NOT EXISTS submitted_payment_ref TEXT,
  ADD COLUMN IF NOT EXISTS payment_verification_status TEXT NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS payment_destination_id UUID REFERENCES gereji_payment_destinations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS payment_verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMPTZ;

-- 3. Multi-Role Profiles, Third-Party Contractor Assignments & Fleet Rep Authorizations
CREATE TABLE IF NOT EXISTS gereji_profiles (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
  profile_type      TEXT NOT NULL CHECK (profile_type IN (
    'owner','staff','seller','rental_operator','independent_fundi',
    'company_technician','customer','fleet_rep','aviation_quality'
  )),
  display_name      TEXT NOT NULL,
  phone             TEXT,
  email             TEXT,
  trade_specialties JSONB NOT NULL DEFAULT '[]'::jsonb,
  qualifications    JSONB NOT NULL DEFAULT '[]'::jsonb,
  customer_id       UUID REFERENCES customers(id) ON DELETE SET NULL,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','suspended','revoked')),
  invited_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  accepted_at       TIMESTAMPTZ,
  suspended_at      TIMESTAMPTZ,
  revoked_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_profiles_tenant ON gereji_profiles(tenant_id, profile_type, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gereji_profiles_tenant_user_type
  ON gereji_profiles(tenant_id, user_id, profile_type) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS gereji_contractor_assignments (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contractor_user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contractor_profile_id UUID REFERENCES gereji_profiles(id) ON DELETE SET NULL,
  job_card_id           UUID,
  booking_id            UUID,
  asset_id              UUID REFERENCES gereji_assets(id) ON DELETE SET NULL,
  scope                 TEXT NOT NULL DEFAULT 'service' CHECK (scope IN ('read','service','inspect','sign_off')),
  starts_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at               TIMESTAMPTZ NOT NULL,
  status                TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','completed','revoked','expired')),
  accepted_at           TIMESTAMPTZ,
  revoked_at            TIMESTAMPTZ,
  revoked_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  revocation_reason     TEXT,
  created_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_contractor_assign_active
  ON gereji_contractor_assignments(tenant_id, contractor_user_id, status);

CREATE TABLE IF NOT EXISTS gereji_fleet_authorizations (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  fleet_rep_user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  customer_id           UUID REFERENCES customers(id) ON DELETE SET NULL,
  asset_id              UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  can_view_history      BOOLEAN NOT NULL DEFAULT true,
  can_approve_estimates BOOLEAN NOT NULL DEFAULT true,
  can_book_service      BOOLEAN NOT NULL DEFAULT true,
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  expires_at            TIMESTAMPTZ,
  revoked_at            TIMESTAMPTZ,
  revoked_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gereji_fleet_auth_active
  ON gereji_fleet_authorizations(tenant_id, fleet_rep_user_id, asset_id) WHERE status = 'active';

-- 4. Unified Catalogue Compatibility & Cross-Channel Serialized Unit Commitments
CREATE TABLE IF NOT EXISTS gereji_catalog_item_industries (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  item_type           TEXT NOT NULL CHECK (item_type IN ('product','part','asset','stock_unit')),
  item_id             UUID NOT NULL,
  industry_key        TEXT NOT NULL,
  compatibility_notes TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, item_type, item_id, industry_key)
);
CREATE INDEX IF NOT EXISTS idx_gereji_cat_ind_lookup ON gereji_catalog_item_industries(tenant_id, industry_key, item_type);

CREATE TABLE IF NOT EXISTS gereji_transactable_units (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sku                TEXT NOT NULL,
  name               TEXT NOT NULL,
  part_id            UUID,
  product_id         UUID,
  asset_id           UUID REFERENCES gereji_assets(id) ON DELETE SET NULL,
  anga_stock_unit_id UUID,
  serial_number      TEXT,
  lot_number         TEXT,
  industry_key       TEXT NOT NULL DEFAULT 'cars',
  compatible_industries JSONB NOT NULL DEFAULT '[]'::jsonb,
  transaction_mode   TEXT NOT NULL DEFAULT 'sale_only' CHECK (transaction_mode IN ('sale_only','rental_only','sale_or_rental')),
  availability_state TEXT NOT NULL DEFAULT 'available' CHECK (availability_state IN (
    'available','reserved','rented','sold','returned','quarantined','maintenance_hold','retired'
  )),
  location_id        UUID REFERENCES locations(id) ON DELETE SET NULL,
  condition_code     TEXT NOT NULL DEFAULT 'NEW',
  quality_approved   BOOLEAN NOT NULL DEFAULT true,
  certificate_ref    TEXT,
  prohibited_flag    BOOLEAN NOT NULL DEFAULT false,
  currency           TEXT NOT NULL DEFAULT 'TZS',
  sale_price         NUMERIC(14,2) NOT NULL DEFAULT 0,
  rental_daily_rate  NUMERIC(14,2) NOT NULL DEFAULT 0,
  deposit_amount     NUMERIC(14,2) NOT NULL DEFAULT 0,
  stock_quantity     NUMERIC(14,2) NOT NULL DEFAULT 1,
  created_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_units_tenant_state ON gereji_transactable_units(tenant_id, industry_key, availability_state);

-- Enforces at DB level that a serialized unit can have at most ONE active commitment across sale, rental, workshop, or hold
CREATE TABLE IF NOT EXISTS gereji_unit_commitments (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  unit_id          UUID NOT NULL REFERENCES gereji_transactable_units(id) ON DELETE CASCADE,
  commitment_type  TEXT NOT NULL CHECK (commitment_type IN (
    'sale','rental_reservation','rental_out','workshop_issue','maintenance_hold','quarantine'
  )),
  reference_id     UUID,
  reference_number TEXT,
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','released','completed','cancelled')),
  starts_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at          TIMESTAMPTZ,
  request_key      UUID,
  notes            TEXT,
  committed_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  released_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gereji_unit_single_active_commitment
  ON gereji_unit_commitments(tenant_id, unit_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS idx_gereji_unit_commit_reqkey
  ON gereji_unit_commitments(tenant_id, request_key) WHERE request_key IS NOT NULL;

-- 5. Operational CCTV Cameras & Logs (replaces local .gereji-cameras.json file)
CREATE TABLE IF NOT EXISTS gereji_cameras (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  camera_code     TEXT NOT NULL,
  name            TEXT NOT NULL,
  zone_label      TEXT NOT NULL DEFAULT 'Workshop Bay',
  mode            TEXT NOT NULL DEFAULT 'standby' CHECK (mode IN ('standby','mjpeg','hls','rtsp_bridge','webcam')),
  stream_url      TEXT,
  location_id     UUID REFERENCES locations(id) ON DELETE SET NULL,
  auto_log_motion BOOLEAN NOT NULL DEFAULT false,
  is_active       BOOLEAN NOT NULL DEFAULT true,
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, camera_code)
);

CREATE TABLE IF NOT EXISTS gereji_camera_logs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  camera_id    UUID REFERENCES gereji_cameras(id) ON DELETE SET NULL,
  camera_code  TEXT NOT NULL,
  event_type   TEXT NOT NULL DEFAULT 'motion',
  plate_number TEXT,
  message      TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('motion','manual','anpr','migrated_ambiguous')),
  is_ambiguous BOOLEAN NOT NULL DEFAULT false,
  captured_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_cam_logs_tenant ON gereji_camera_logs(tenant_id, camera_code, captured_at DESC);

-- Enable & Force Row-Level Security on all new tables
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY[
    'gereji_workspace_industries',
    'gereji_payment_destinations',
    'gereji_profiles',
    'gereji_contractor_assignments',
    'gereji_fleet_authorizations',
    'gereji_catalog_item_industries',
    'gereji_transactable_units',
    'gereji_unit_commitments',
    'gereji_cameras',
    'gereji_camera_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

-- Grant permissions to restricted app role hudumika_app if it exists
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      gereji_workspace_industries,
      gereji_payment_destinations,
      gereji_profiles,
      gereji_contractor_assignments,
      gereji_fleet_authorizations,
      gereji_catalog_item_industries,
      gereji_transactable_units,
      gereji_unit_commitments,
      gereji_cameras,
      gereji_camera_logs
    TO hudumika_app;
  END IF;
END $$;

-- Non-destructive ANGA backfill: enable 'aviation' industry for any tenant with existing ANGA parts/stock
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'anga_parts') THEN
    INSERT INTO gereji_workspace_industries (
      tenant_id, industry_key, display_name, is_custom, is_default, is_enabled,
      business_modes, asset_identifier_label, meter_types
    )
    SELECT DISTINCT p.tenant_id, 'aviation', 'General Aviation', false, false, true,
      '["parts_seller","rental_operator","service_company"]'::jsonb,
      'Tail Number / Serial', '["flight_hours","cycles"]'::jsonb
    FROM anga_parts p
    ON CONFLICT (tenant_id, industry_key) DO NOTHING;
  END IF;
END $$;
