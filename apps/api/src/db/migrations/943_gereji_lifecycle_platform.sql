-- Gereji Full Service-Centre, Spare-Parts, Fleet-Maintenance & Asset-Lifecycle Platform
-- Migration 943: Model/Parts Catalogue, Interactive Diagrams, Asset Passports & Components,
-- Parking/Yard/Car Wash, Traceability & Batch Recalls, Quick Cost Calculator, Fuel & Lifetime TCO,
-- and Offline Field Sync Queue.
-- Every table enforces tenant_id + ENABLE/FORCE ROW LEVEL SECURITY.

-- 1. Model & Parts Catalogue + Provenance + Media + Ingestion Batches
CREATE TABLE IF NOT EXISTS gereji_model_catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_class TEXT NOT NULL CHECK (asset_class IN (
    'car','motorcycle','commercial','trailer','tractor','implement','plant',
    'boat','yacht','aircraft','generator','engine','component'
  )),
  make TEXT NOT NULL,
  model TEXT NOT NULL,
  generation TEXT,
  market TEXT NOT NULL DEFAULT 'East Africa',
  prod_year_from INT,
  prod_year_to INT,
  trim TEXT,
  engine_code TEXT,
  transmission TEXT,
  drivetrain TEXT,
  vin_rule TEXT,
  specs JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_name TEXT NOT NULL DEFAULT 'Manual',
  source_license TEXT NOT NULL DEFAULT 'Internal / Permitted',
  source_territory TEXT NOT NULL DEFAULT 'EAC / Central Africa',
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_model_catalog_identity
  ON gereji_model_catalog (tenant_id, asset_class, lower(make), lower(model), coalesce(lower(generation), ''), lower(market), coalesce(lower(engine_code), ''));
CREATE INDEX IF NOT EXISTS idx_gereji_model_catalog_tenant ON gereji_model_catalog (tenant_id, asset_class, make, model);

CREATE TABLE IF NOT EXISTS gereji_catalog_imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_name TEXT NOT NULL,
  license_terms TEXT NOT NULL,
  territory TEXT NOT NULL DEFAULT 'East & Central Africa',
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('preview','completed','rolled_back','failed')),
  rows_total INT NOT NULL DEFAULT 0,
  rows_inserted INT NOT NULL DEFAULT 0,
  rows_updated INT NOT NULL DEFAULT 0,
  rows_skipped INT NOT NULL DEFAULT 0,
  coverage_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_catalog_imports_tenant ON gereji_catalog_imports (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gereji_parts_catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  oem_pn TEXT NOT NULL,
  aftermarket_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  name TEXT NOT NULL,
  asset_class TEXT NOT NULL DEFAULT 'car',
  category TEXT NOT NULL DEFAULT 'General',
  unit TEXT NOT NULL DEFAULT 'EA',
  pack_size INT NOT NULL DEFAULT 1,
  serial_controlled BOOLEAN NOT NULL DEFAULT false,
  lot_controlled BOOLEAN NOT NULL DEFAULT false,
  superseded_by_id UUID REFERENCES gereji_parts_catalog(id) ON DELETE SET NULL,
  list_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  currency CHAR(3) NOT NULL DEFAULT 'TZS',
  provenance_tier TEXT NOT NULL DEFAULT 'supplier_declared' CHECK (provenance_tier IN (
    'verified_genuine','supplier_declared','approved_alternative','remanufactured','unverified','suspect'
  )),
  provenance_issuer TEXT,
  provenance_method TEXT,
  source_id TEXT,
  source_license TEXT,
  import_batch_id UUID REFERENCES gereji_catalog_imports(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_parts_catalog_sku ON gereji_parts_catalog (tenant_id, lower(sku));
CREATE INDEX IF NOT EXISTS idx_gereji_parts_catalog_oem ON gereji_parts_catalog (tenant_id, lower(oem_pn));

CREATE TABLE IF NOT EXISTS gereji_part_fitment (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  part_id UUID NOT NULL REFERENCES gereji_parts_catalog(id) ON DELETE CASCADE,
  model_catalog_id UUID NOT NULL REFERENCES gereji_model_catalog(id) ON DELETE CASCADE,
  engine_code TEXT,
  year_from INT,
  year_to INT,
  serial_from TEXT,
  serial_to TEXT,
  evidence_note TEXT,
  revision INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_part_fitment
  ON gereji_part_fitment (tenant_id, part_id, model_catalog_id, coalesce(engine_code, ''), coalesce(year_from, 0), coalesce(year_to, 0));

CREATE TABLE IF NOT EXISTS gereji_media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('model','part','asset','diagram')),
  entity_id UUID NOT NULL,
  url TEXT NOT NULL,
  view_type TEXT NOT NULL DEFAULT 'general' CHECK (view_type IN ('general','detail','installed','technician')),
  depicts_exact_item BOOLEAN NOT NULL DEFAULT true,
  source TEXT NOT NULL DEFAULT 'Internal Workshop',
  rights TEXT NOT NULL DEFAULT 'Licensed / Original',
  attribution TEXT,
  revision INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_media_entity ON gereji_media_assets (tenant_id, entity_type, entity_id);

-- 2. Interactive Clickable Parts Diagrams + Versioned Hotspot Editor
CREATE TABLE IF NOT EXISTS gereji_diagrams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  asset_class TEXT NOT NULL CHECK (asset_class IN ('car','boat','yacht','aircraft','generator','tractor','commercial','motorcycle')),
  view_type TEXT NOT NULL DEFAULT 'exterior',
  model_catalog_id UUID REFERENCES gereji_model_catalog(id) ON DELETE SET NULL,
  is_generic BOOLEAN NOT NULL DEFAULT false,
  artwork_svg TEXT NOT NULL,
  rights_label TEXT NOT NULL DEFAULT 'Original Hudumika Technical Illustration (CC-BY / Proprietary)',
  revision INT NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published','archived')),
  published_at TIMESTAMPTZ DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_diagrams_code_rev ON gereji_diagrams (tenant_id, lower(code), revision);
CREATE INDEX IF NOT EXISTS idx_gereji_diagrams_class ON gereji_diagrams (tenant_id, asset_class, status);

CREATE TABLE IF NOT EXISTS gereji_diagram_hotspots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  diagram_id UUID NOT NULL REFERENCES gereji_diagrams(id) ON DELETE CASCADE,
  revision INT NOT NULL DEFAULT 1,
  region_key TEXT NOT NULL,
  label TEXT NOT NULL,
  assembly_name TEXT NOT NULL,
  shape_type TEXT NOT NULL DEFAULT 'circle' CHECK (shape_type IN ('rect','polygon','circle')),
  coords_rel JSONB NOT NULL, -- Normalized 0..100 coordinates {x,y,r} or {x,y,w,h}
  part_id UUID REFERENCES gereji_parts_catalog(id) ON DELETE SET NULL,
  child_diagram_id UUID REFERENCES gereji_diagrams(id) ON DELETE SET NULL,
  fitment_confirmed BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_hotspots_diagram ON gereji_diagram_hotspots (tenant_id, diagram_id, revision);

-- 3. Permanent Asset Passport, Custody History & Serialized Component Tracking
CREATE TABLE IF NOT EXISTS gereji_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  permanent_code TEXT NOT NULL,
  asset_class TEXT NOT NULL,
  model_catalog_id UUID REFERENCES gereji_model_catalog(id) ON DELETE SET NULL,
  vehicle_record_id UUID,
  name TEXT NOT NULL,
  registration_or_hull TEXT,
  serial_or_vin TEXT,
  owner_customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  custodian_name TEXT,
  ministry_agency TEXT,
  branch_name TEXT NOT NULL DEFAULT 'Main Branch',
  station_name TEXT,
  cost_centre TEXT,
  bill_to_party TEXT,
  warranty_payer TEXT,
  meter_type TEXT NOT NULL DEFAULT 'km' CHECK (meter_type IN ('km','miles','engine_hours','hydraulic_hours','flight_hours','cycles')),
  current_meter NUMERIC(14,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  specialist_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_assets_code ON gereji_assets (tenant_id, lower(permanent_code));
CREATE INDEX IF NOT EXISTS idx_gereji_assets_tenant ON gereji_assets (tenant_id, asset_class, branch_name);

CREATE TABLE IF NOT EXISTS gereji_asset_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'custody_change','plate_change','meter_replacement','transfer','overhaul','recall','disposal','inspection'
  )),
  effective_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  from_value TEXT,
  to_value TEXT,
  actor_name TEXT,
  notes TEXT,
  evidence_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_asset_history_asset ON gereji_asset_history (tenant_id, asset_id, effective_at DESC);

CREATE TABLE IF NOT EXISTS gereji_asset_components (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  part_id UUID REFERENCES gereji_parts_catalog(id) ON DELETE SET NULL,
  serial_number TEXT NOT NULL,
  component_name TEXT NOT NULL,
  position_code TEXT NOT NULL DEFAULT 'PRIMARY',
  installed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_at TIMESTAMPTZ,
  hours_since_new NUMERIC(12,2) NOT NULL DEFAULT 0,
  cycles_since_new INT NOT NULL DEFAULT 0,
  hours_since_overhaul NUMERIC(12,2) NOT NULL DEFAULT 0,
  life_limit_hours NUMERIC(12,2),
  status TEXT NOT NULL DEFAULT 'installed' CHECK (status IN ('installed','removed','in_repair','overhauled','retired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Prevent simultaneous installation of one serial on two assets
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_component_active_serial
  ON gereji_asset_components (tenant_id, lower(serial_number))
  WHERE removed_at IS NULL AND status = 'installed';
CREATE INDEX IF NOT EXISTS idx_gereji_components_asset ON gereji_asset_components (tenant_id, asset_id, installed_at DESC);

-- 4. Parking, Yard, Car Wash & Unified Visit Management
CREATE TABLE IF NOT EXISTS gereji_yard_spaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_name TEXT NOT NULL DEFAULT 'Dar Main',
  zone_name TEXT NOT NULL,
  code TEXT NOT NULL,
  space_type TEXT NOT NULL CHECK (space_type IN (
    'parking','wash_lane','reception','inspection','workshop_bay','secure_storage','collection'
  )),
  max_vehicle_class TEXT NOT NULL DEFAULT 'suv',
  tariff_per_hour NUMERIC(12,2) NOT NULL DEFAULT 0,
  grace_minutes INT NOT NULL DEFAULT 15,
  overnight_rate NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','occupied','reserved','blocked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_yard_space ON gereji_yard_spaces (tenant_id, lower(branch_name), lower(code));

CREATE TABLE IF NOT EXISTS gereji_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  visit_number TEXT NOT NULL,
  asset_id UUID REFERENCES gereji_assets(id) ON DELETE SET NULL,
  vehicle_reg TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  driver_contact TEXT,
  branch_name TEXT NOT NULL DEFAULT 'Dar Main',
  current_space_id UUID REFERENCES gereji_yard_spaces(id) ON DELETE SET NULL,
  key_custody_holder TEXT,
  key_tag TEXT,
  checkin_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  checkout_at TIMESTAMPTZ,
  parking_fee NUMERIC(14,2) NOT NULL DEFAULT 0,
  wash_fee NUMERIC(14,2) NOT NULL DEFAULT 0,
  workshop_fee NUMERIC(14,2) NOT NULL DEFAULT 0,
  wash_package_redeemed BOOLEAN NOT NULL DEFAULT false,
  parking_waived BOOLEAN NOT NULL DEFAULT false,
  consolidated_invoice_id UUID,
  status TEXT NOT NULL DEFAULT 'checked_in' CHECK (status IN ('checked_in','parked','in_inspection','in_repair','in_wash','ready_collection','collected','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_visit_space_active
  ON gereji_visits (tenant_id, current_space_id)
  WHERE current_space_id IS NOT NULL AND checkout_at IS NULL AND status NOT IN ('collected','cancelled');
CREATE INDEX IF NOT EXISTS idx_gereji_visits_tenant ON gereji_visits (tenant_id, checkin_at DESC);

CREATE TABLE IF NOT EXISTS gereji_visit_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  visit_id UUID NOT NULL REFERENCES gereji_visits(id) ON DELETE CASCADE,
  from_space_id UUID REFERENCES gereji_yard_spaces(id) ON DELETE SET NULL,
  to_space_id UUID REFERENCES gereji_yard_spaces(id) ON DELETE SET NULL,
  moved_by TEXT NOT NULL,
  moved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_gereji_visit_movements_visit ON gereji_visit_movements (tenant_id, visit_id, moved_at DESC);

CREATE TABLE IF NOT EXISTS gereji_wash_bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  visit_id UUID REFERENCES gereji_visits(id) ON DELETE SET NULL,
  branch_name TEXT NOT NULL DEFAULT 'Dar Main',
  space_id UUID NOT NULL REFERENCES gereji_yard_spaces(id) ON DELETE CASCADE,
  slot_start TIMESTAMPTZ NOT NULL,
  slot_end TIMESTAMPTZ NOT NULL,
  vehicle_reg TEXT NOT NULL,
  vehicle_size TEXT NOT NULL DEFAULT 'suv',
  service_name TEXT NOT NULL,
  price NUMERIC(12,2) NOT NULL DEFAULT 0,
  prepaid_package_ref TEXT,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','in_progress','completed','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Prevent double booking the same wash lane slot concurrently
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_wash_slot_active
  ON gereji_wash_bookings (tenant_id, space_id, slot_start)
  WHERE status IN ('booked','in_progress');

-- 5. Multi-Shop Stock Traceability, Batch Recalls & Quick Cost Calculator
CREATE TABLE IF NOT EXISTS gereji_stock_lots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  part_id UUID NOT NULL REFERENCES gereji_parts_catalog(id) ON DELETE CASCADE,
  shop_name TEXT NOT NULL DEFAULT 'Main Counter',
  owner_entity TEXT NOT NULL DEFAULT 'House Stock',
  custodian_branch TEXT NOT NULL DEFAULT 'Dar Main',
  location_bin TEXT,
  batch_number TEXT NOT NULL,
  serial_number TEXT,
  quantity_on_hand NUMERIC(12,2) NOT NULL DEFAULT 0,
  quantity_reserved NUMERIC(12,2) NOT NULL DEFAULT 0,
  provenance_tier TEXT NOT NULL DEFAULT 'supplier_declared',
  provenance_issuer TEXT,
  verified_at TIMESTAMPTZ,
  expiry_date DATE,
  installed_asset_id UUID REFERENCES gereji_assets(id) ON DELETE SET NULL,
  buyer_label TEXT,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN (
    'available','reserved','in_transit','quarantined','installed','sold','recalled'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_stock_lots_batch ON gereji_stock_lots (tenant_id, lower(batch_number));
CREATE INDEX IF NOT EXISTS idx_gereji_stock_lots_part ON gereji_stock_lots (tenant_id, part_id, status);

CREATE TABLE IF NOT EXISTS gereji_recall_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  campaign_code TEXT NOT NULL,
  batch_number TEXT NOT NULL,
  part_id UUID REFERENCES gereji_parts_catalog(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'high' CHECK (severity IN ('low','medium','high','critical')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','quarantined','closed')),
  units_accounted JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_recall_code ON gereji_recall_campaigns (tenant_id, lower(campaign_code));

CREATE TABLE IF NOT EXISTS gereji_cost_calculations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  calc_number TEXT NOT NULL,
  asset_id UUID REFERENCES gereji_assets(id) ON DELETE SET NULL,
  diagram_id UUID REFERENCES gereji_diagrams(id) ON DELETE SET NULL,
  branch_name TEXT NOT NULL DEFAULT 'Dar Main',
  currency CHAR(3) NOT NULL DEFAULT 'TZS',
  lines JSONB NOT NULL DEFAULT '[]'::jsonb, -- Snapshots quoted unit_price so future catalogue edits never alter approved quotes
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_total NUMERIC(14,2) NOT NULL DEFAULT 0,
  grand_total NUMERIC(14,2) NOT NULL DEFAULT 0,
  version INT NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','estimate','approved','converted')),
  linked_job_card_id UUID,
  linked_invoice_id UUID,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_calc_num ON gereji_cost_calculations (tenant_id, lower(calc_number), version);

-- 6. Fuel Logs, Lifetime Ownership Cost Ledger & Offline Field Sync Queue
CREATE TABLE IF NOT EXISTS gereji_fuel_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  logged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  meter_reading NUMERIC(14,2) NOT NULL,
  litres NUMERIC(12,2) NOT NULL,
  unit_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
  currency CHAR(3) NOT NULL DEFAULT 'TZS',
  full_tank BOOLEAN NOT NULL DEFAULT true,
  load_kw NUMERIC(10,2),
  operating_hours_delta NUMERIC(10,2),
  source TEXT NOT NULL DEFAULT 'receipt' CHECK (source IN ('receipt','card_feed','tank_dispense','manual','telemetry')),
  external_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_fuel_asset ON gereji_fuel_logs (tenant_id, asset_id, logged_at ASC);

CREATE TABLE IF NOT EXISTS gereji_asset_costs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  cost_date DATE NOT NULL DEFAULT CURRENT_DATE,
  category TEXT NOT NULL CHECK (category IN (
    'acquisition','fuel','lubricants','parts','tyres','labour','subcontract',
    'hire','insurance','licence','interest','deposit','loan_principal','recovery','disposal'
  )),
  amount NUMERIC(14,2) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'TZS',
  fx_rate NUMERIC(14,6) NOT NULL DEFAULT 1,
  excludes_from_tco BOOLEAN NOT NULL DEFAULT false, -- true for deposits & loan_principal
  source_doc_type TEXT,
  source_doc_id TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_asset_costs_asset ON gereji_asset_costs (tenant_id, asset_id, cost_date DESC);

CREATE TABLE IF NOT EXISTS gereji_offline_sync_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  device_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'synced' CHECK (status IN ('queued','synced','conflict')),
  synced_at TIMESTAMPTZ DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_offline_idempotency ON gereji_offline_sync_queue (tenant_id, idempotency_key);

-- ── Enable & Force Row-Level Security on ALL 19 new tables ──────────────────
DO $$
DECLARE
  t TEXT;
  tbls TEXT[] := ARRAY[
    'gereji_model_catalog', 'gereji_catalog_imports', 'gereji_parts_catalog',
    'gereji_part_fitment', 'gereji_media_assets', 'gereji_diagrams',
    'gereji_diagram_hotspots', 'gereji_assets', 'gereji_asset_history',
    'gereji_asset_components', 'gereji_yard_spaces', 'gereji_visits',
    'gereji_visit_movements', 'gereji_wash_bookings', 'gereji_stock_lots',
    'gereji_recall_campaigns', 'gereji_cost_calculations', 'gereji_fuel_logs',
    'gereji_asset_costs', 'gereji_offline_sync_queue'
  ];
BEGIN
  FOREACH t IN ARRAY tbls LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
