-- 926_seal_terminal_operations.sql
-- SEAL Warehouse and Container Terminal Improvements (Hudumika-ContPark Review)
--
-- Adds tables and columns for:
-- 1. Container Assets & Visit Timeline (CIMS, container registry, custody)
-- 2. Gate Appointments with Lane/Time Slotting & Queue Management
-- 3. Gate Camera OCR Scans & Review Queue
-- 4. Depot Condition Surveys, 6-Face Damage Marking & Versioned Repair Estimates
-- 5. Depot Service Events (washing, lifts, PTI, weighing, fumigation)
-- 6. Reefer Telemetry, Plug Points & Alert Management (excursions, silent controllers)
-- 7. Rail Terminal Infrastructure (trains, tracks, wagons, platform positions, load plans)
-- 8. General Cargo Handling Units (pallets, crates, coils, Ro-Ro vehicles, lineage)
-- 9. EDI Partner Messages (CODECO gate events & COARRI vessel events, retry/replay)

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. CONTAINER ASSETS (CIMS: Reusable physical equipment across multiple visits)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seal_container_assets (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  container_number      VARCHAR(15) NOT NULL,
  iso_type              VARCHAR(10) NOT NULL DEFAULT '40GP',
  fleet_type            VARCHAR(30) NOT NULL DEFAULT 'CARRIER_OWNED'
                        CHECK (fleet_type IN ('CARRIER_OWNED', 'SHIPPER_OWNED', 'LEASING_COMPANY')),
  owner_carrier         VARCHAR(100),
  custody_status        VARCHAR(30) NOT NULL DEFAULT 'IN_DEPOT'
                        CHECK (custody_status IN ('IN_DEPOT', 'ON_HIRE', 'OFF_HIRE', 'IN_TRANSIT', 'TERMINATED')),
  current_compartment_id UUID REFERENCES seal_compartments(id) ON DELETE SET NULL,
  current_visit_id      UUID REFERENCES seal_containers(id) ON DELETE SET NULL,
  tare_weight_kg        NUMERIC(10,2) DEFAULT 0,
  max_gross_weight_kg   NUMERIC(10,2) DEFAULT 30480,
  payload_capacity_kg   NUMERIC(10,2) DEFAULT 26500,
  manufacture_year      INTEGER,
  csc_plate_cert_date   DATE,
  csc_plate_expiry_date DATE,
  lease_contract_ref    VARCHAR(100),
  on_hire_date          DATE,
  off_hire_date         DATE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_seal_container_assets_num UNIQUE (tenant_id, container_number)
);

CREATE INDEX IF NOT EXISTS idx_seal_container_assets_owner ON seal_container_assets(tenant_id, owner_carrier);
CREATE INDEX IF NOT EXISTS idx_seal_container_assets_depot ON seal_container_assets(tenant_id, current_compartment_id);

-- Inter-depot asset transfers
CREATE TABLE IF NOT EXISTS seal_container_transfers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  container_asset_id    UUID NOT NULL REFERENCES seal_container_assets(id) ON DELETE CASCADE,
  container_number      VARCHAR(15) NOT NULL,
  from_compartment_id   UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE RESTRICT,
  to_compartment_id     UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE RESTRICT,
  transfer_status       VARCHAR(30) NOT NULL DEFAULT 'INITIATED'
                        CHECK (transfer_status IN ('INITIATED', 'DISPATCHED', 'RECEIVED', 'CANCELLED')),
  carrier_name          VARCHAR(100),
  vehicle_plate         VARCHAR(50),
  driver_name           VARCHAR(100),
  transfer_notes        TEXT,
  dispatched_at         TIMESTAMPTZ,
  dispatched_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  received_at           TIMESTAMPTZ,
  received_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seal_container_transfers_status ON seal_container_transfers(tenant_id, transfer_status);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. GATE APPOINTMENTS EXTENSIONS (Lane capacity & Time Slotting)
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE seal_appointments
  ADD COLUMN IF NOT EXISTS time_window_start TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS time_window_end   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lane_number       INTEGER DEFAULT 1,
  ADD COLUMN IF NOT EXISTS dispatcher_decision VARCHAR(30) DEFAULT 'CONFIRMED'
                        CHECK (dispatcher_decision IN ('PENDING', 'CONFIRMED', 'REJECTED', 'RESCHEDULED', 'NO_SHOW')),
  ADD COLUMN IF NOT EXISTS arrived_at        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS gate_out_at       TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expected_container_number VARCHAR(15),
  ADD COLUMN IF NOT EXISTS actual_container_id UUID REFERENCES seal_containers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_unexpected     BOOLEAN NOT NULL DEFAULT false;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. GATE CAMERA OCR SCANS (ContPark.AI / Camera recognition & review queue)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seal_gate_ocr_scans (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id        UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  camera_source         VARCHAR(50) NOT NULL DEFAULT 'GATE_CAMERA_1',
  image_url             TEXT NOT NULL,
  candidate_number      VARCHAR(20) NOT NULL,
  confidence_score      NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  check_digit_valid     BOOLEAN NOT NULL DEFAULT false,
  review_status         VARCHAR(30) NOT NULL DEFAULT 'PENDING_REVIEW'
                        CHECK (review_status IN ('CONFIRMED_AUTOMATIC', 'PENDING_REVIEW', 'REVIEWED_CORRECTED', 'REJECTED_UNREADABLE')),
  corrected_number      VARCHAR(20),
  reviewed_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at           TIMESTAMPTZ,
  review_notes          TEXT,
  linked_container_id   UUID REFERENCES seal_containers(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seal_gate_ocr_status ON seal_gate_ocr_scans(tenant_id, compartment_id, review_status);

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. CONTAINER DAMAGE SURVEYS & ESTIMATES (Contpark.Repair 6-face damage mark)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seal_container_surveys (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id        UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  container_id          UUID NOT NULL REFERENCES seal_containers(id) ON DELETE CASCADE,
  container_number      VARCHAR(15) NOT NULL,
  survey_type           VARCHAR(30) NOT NULL DEFAULT 'GATE_IN'
                        CHECK (survey_type IN ('GATE_IN', 'GATE_OUT', 'YARD_ROUTINE', 'CUSTOMER_REQUEST')),
  inspector_name        VARCHAR(100),
  survey_date           TIMESTAMPTZ NOT NULL DEFAULT now(),
  overall_condition     VARCHAR(30) NOT NULL DEFAULT 'SOUND'
                        CHECK (overall_condition IN ('SOUND', 'MINOR_DAMAGE', 'MAJOR_DAMAGE', 'TOTAL_LOSS', 'SCRAP')),
  csc_plate_valid       BOOLEAN NOT NULL DEFAULT true,
  survey_notes          TEXT,
  created_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS seal_container_damage_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id             UUID NOT NULL REFERENCES seal_container_surveys(id) ON DELETE CASCADE,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  face                  VARCHAR(20) NOT NULL
                        CHECK (face IN ('FRONT', 'REAR_DOOR', 'LEFT', 'RIGHT', 'ROOF', 'UNDER_FLOOR', 'INTERNAL')),
  component             VARCHAR(50) NOT NULL,
  damage_type           VARCHAR(50) NOT NULL,
  length_cm             NUMERIC(8,2),
  width_cm              NUMERIC(8,2),
  depth_mm              NUMERIC(8,2),
  cedex_code            VARCHAR(20),
  photo_url             TEXT,
  repair_method         VARCHAR(100),
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seal_damage_survey ON seal_container_damage_items(survey_id);

CREATE TABLE IF NOT EXISTS seal_container_repair_estimates (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id             UUID NOT NULL REFERENCES seal_container_surveys(id) ON DELETE CASCADE,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  estimate_version      INTEGER NOT NULL DEFAULT 1,
  currency              CHAR(3) NOT NULL DEFAULT 'USD',
  labor_hours           NUMERIC(6,2) NOT NULL DEFAULT 0.00,
  labor_rate_per_hour   NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  labor_cost            NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  material_cost         NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  total_estimate_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  estimate_status       VARCHAR(30) NOT NULL DEFAULT 'ESTIMATED'
                        CHECK (estimate_status IN ('ESTIMATED', 'SUBMITTED', 'APPROVED', 'REJECTED', 'SUPERSEDED')),
  approval_status       VARCHAR(30) DEFAULT 'PENDING'
                        CHECK (approval_status IN ('PENDING', 'APPROVED', 'REJECTED')),
  approved_by_name      VARCHAR(100),
  approved_at           TIMESTAMPTZ,
  approval_notes        TEXT,
  work_order_status     VARCHAR(30) NOT NULL DEFAULT 'NOT_STARTED'
                        CHECK (work_order_status IN ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  technician_name       VARCHAR(100),
  completed_at          TIMESTAMPTZ,
  completion_notes      TEXT,
  billed_event_id       UUID REFERENCES seal_billed_events(id) ON DELETE SET NULL,
  created_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_seal_repair_estimate_ver UNIQUE (survey_id, estimate_version)
);

CREATE INDEX IF NOT EXISTS idx_seal_repair_est_survey ON seal_container_repair_estimates(survey_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. DEPOT SERVICES & WORK PERFORMED
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seal_container_services (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id        UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  container_id          UUID NOT NULL REFERENCES seal_containers(id) ON DELETE CASCADE,
  container_number      VARCHAR(15) NOT NULL,
  service_type          VARCHAR(50) NOT NULL
                        CHECK (service_type IN ('LIFT_ON', 'LIFT_OFF', 'WASH_WATER', 'WASH_CHEMICAL', 'WASH_STEAM', 'PTI_REEFER', 'WEIGHING_VGM', 'STRAPPING', 'FUMIGATION', 'STUFFING', 'STRIPPING')),
  performed_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  performed_by_name     VARCHAR(100),
  equipment_id          UUID REFERENCES seal_equipment(id) ON DELETE SET NULL,
  started_at            TIMESTAMPTZ,
  completed_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  evidence_url          TEXT,
  service_fee           NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  currency              CHAR(3) NOT NULL DEFAULT 'USD',
  billed_event_id       UUID REFERENCES seal_billed_events(id) ON DELETE SET NULL,
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seal_container_services_cnt ON seal_container_services(tenant_id, container_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. REEFER MONITORING & TELEMETRY
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seal_reefer_plugs (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id        UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  plug_code             VARCHAR(30) NOT NULL,
  block_name            VARCHAR(30),
  voltage               VARCHAR(20) DEFAULT '380V-460V',
  is_active             BOOLEAN NOT NULL DEFAULT true,
  current_container_id  UUID REFERENCES seal_containers(id) ON DELETE SET NULL,
  plugged_in_at         TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_seal_reefer_plug UNIQUE (tenant_id, compartment_id, plug_code)
);

CREATE TABLE IF NOT EXISTS seal_reefer_telemetry (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id        UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  container_id          UUID NOT NULL REFERENCES seal_containers(id) ON DELETE CASCADE,
  container_number      VARCHAR(15) NOT NULL,
  plug_id               UUID REFERENCES seal_reefer_plugs(id) ON DELETE SET NULL,
  setpoint_c            NUMERIC(5,2) NOT NULL,
  supply_air_c          NUMERIC(5,2) NOT NULL,
  return_air_c          NUMERIC(5,2) NOT NULL,
  ambient_c             NUMERIC(5,2),
  power_status          VARCHAR(10) NOT NULL DEFAULT 'ON' CHECK (power_status IN ('ON', 'OFF')),
  defrost_status        VARCHAR(15) NOT NULL DEFAULT 'INACTIVE' CHECK (defrost_status IN ('ACTIVE', 'INACTIVE')),
  compressor_status     VARCHAR(15) NOT NULL DEFAULT 'RUNNING' CHECK (compressor_status IN ('RUNNING', 'IDLE', 'ERROR')),
  alarm_codes           JSONB NOT NULL DEFAULT '[]'::jsonb,
  recorded_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seal_reefer_telemetry_cnt ON seal_reefer_telemetry(tenant_id, container_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS seal_reefer_alerts (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id        UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  container_id          UUID NOT NULL REFERENCES seal_containers(id) ON DELETE CASCADE,
  container_number      VARCHAR(15) NOT NULL,
  alert_type            VARCHAR(30) NOT NULL
                        CHECK (alert_type IN ('EXCURSION', 'SILENT_CONTROLLER', 'POWER_LOSS', 'ALARM_CODE')),
  severity              VARCHAR(20) NOT NULL DEFAULT 'WARNING'
                        CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  message               TEXT NOT NULL,
  alert_status          VARCHAR(30) NOT NULL DEFAULT 'ACTIVE'
                        CHECK (alert_status IN ('ACTIVE', 'ACKNOWLEDGED', 'RESOLVED')),
  acknowledged_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at       TIMESTAMPTZ,
  ack_notes             TEXT,
  resolved_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at           TIMESTAMPTZ,
  resolution_notes      TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seal_reefer_alerts_status ON seal_reefer_alerts(tenant_id, alert_status, severity);

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. RAILWAY TERMINAL OPERATIONS (RTMS)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seal_rail_tracks (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id        UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  track_code            VARCHAR(30) NOT NULL,
  name                  VARCHAR(100) NOT NULL,
  length_meters         NUMERIC(8,2) NOT NULL DEFAULT 500,
  max_wagons            INTEGER NOT NULL DEFAULT 20,
  is_electrified        BOOLEAN NOT NULL DEFAULT false,
  active                BOOLEAN NOT NULL DEFAULT true,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_seal_rail_track UNIQUE (tenant_id, compartment_id, track_code)
);

CREATE TABLE IF NOT EXISTS seal_rail_trains (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id        UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  track_id              UUID REFERENCES seal_rail_tracks(id) ON DELETE SET NULL,
  train_number          VARCHAR(50) NOT NULL,
  carrier_operator      VARCHAR(100),
  direction             VARCHAR(10) NOT NULL DEFAULT 'INBOUND' CHECK (direction IN ('INBOUND', 'OUTBOUND')),
  eta                   TIMESTAMPTZ,
  arrival_at            TIMESTAMPTZ,
  etd                   TIMESTAMPTZ,
  departure_at          TIMESTAMPTZ,
  train_status          VARCHAR(30) NOT NULL DEFAULT 'SCHEDULED'
                        CHECK (train_status IN ('SCHEDULED', 'ARRIVED', 'WORKING', 'READY', 'DEPARTED', 'CANCELLED')),
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS seal_rail_wagons (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  train_id              UUID REFERENCES seal_rail_trains(id) ON DELETE SET NULL,
  wagon_number          VARCHAR(30) NOT NULL,
  sequence_in_consist   INTEGER NOT NULL DEFAULT 1,
  wagon_type            VARCHAR(30) NOT NULL DEFAULT 'FLAT_40FT'
                        CHECK (wagon_type IN ('FLAT_20FT', 'FLAT_40FT', 'FLAT_60FT', 'WELL_CAR', 'BOXCAR')),
  tare_weight_tons      NUMERIC(6,2) NOT NULL DEFAULT 20.00,
  max_payload_tons      NUMERIC(6,2) NOT NULL DEFAULT 60.00,
  capacity_teu          INTEGER NOT NULL DEFAULT 2,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_seal_rail_wagon UNIQUE (tenant_id, wagon_number)
);

CREATE TABLE IF NOT EXISTS seal_rail_load_plans (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  train_id              UUID NOT NULL REFERENCES seal_rail_trains(id) ON DELETE CASCADE,
  wagon_id              UUID NOT NULL REFERENCES seal_rail_wagons(id) ON DELETE CASCADE,
  position_on_wagon     VARCHAR(10) NOT NULL DEFAULT 'POS_A' CHECK (position_on_wagon IN ('POS_A', 'POS_B', 'POS_C')),
  container_id          UUID REFERENCES seal_containers(id) ON DELETE SET NULL,
  container_number      VARCHAR(15) NOT NULL,
  container_size        VARCHAR(10) NOT NULL DEFAULT '40GP',
  plan_action           VARCHAR(20) NOT NULL DEFAULT 'LOAD' CHECK (plan_action IN ('LOAD', 'DISCHARGE')),
  plan_status           VARCHAR(30) NOT NULL DEFAULT 'PLANNED'
                        CHECK (plan_status IN ('PLANNED', 'EXECUTED', 'CANCELLED', 'INVALIDATED')),
  invalidation_reason   TEXT,
  executed_at           TIMESTAMPTZ,
  executed_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seal_rail_load_plans_train ON seal_rail_load_plans(tenant_id, train_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. GENERAL CARGO HANDLING UNITS & CARGO CONSTRUCTOR
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seal_handling_units (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id        UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  unit_code             VARCHAR(50) NOT NULL,
  unit_type             VARCHAR(30) NOT NULL DEFAULT 'PALLET'
                        CHECK (unit_type IN ('PALLET', 'CRATE', 'BUNDLE', 'DRUM', 'COIL', 'BAG', 'VEHICLE_RORO', 'OVERSIZED_OOG')),
  parent_unit_id        UUID REFERENCES seal_handling_units(id) ON DELETE SET NULL,
  lot_id                UUID REFERENCES seal_lots(id) ON DELETE CASCADE,
  source_container_id   UUID REFERENCES seal_containers(id) ON DELETE SET NULL,
  owner_id              UUID REFERENCES customers(id) ON DELETE RESTRICT,
  quantity              NUMERIC(14,4) NOT NULL DEFAULT 1.0000 CHECK (quantity >= 0),
  uom                   VARCHAR(20) NOT NULL DEFAULT 'PCS',
  length_cm             NUMERIC(8,2),
  width_cm              NUMERIC(8,2),
  height_cm             NUMERIC(8,2),
  gross_weight_kg       NUMERIC(10,2),
  net_weight_kg         NUMERIC(10,2),
  -- Vehicle Ro-Ro specific details
  vin_number            VARCHAR(50),
  make_model            VARCHAR(100),
  color                 VARCHAR(50),
  parking_bay           VARCHAR(30),
  customs_status        TEXT NOT NULL DEFAULT 'DOMESTIC',
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_seal_hu_code UNIQUE (tenant_id, unit_code)
);

CREATE INDEX IF NOT EXISTS idx_seal_hu_lot ON seal_handling_units(tenant_id, lot_id);
CREATE INDEX IF NOT EXISTS idx_seal_hu_parent ON seal_handling_units(parent_unit_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 9. EDI PARTNER MESSAGES (CODECO Gate Reporting & COARRI Vessel Reporting)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seal_edi_messages (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  message_type          VARCHAR(20) NOT NULL CHECK (message_type IN ('CODECO', 'COARRI')),
  message_version       VARCHAR(20) NOT NULL DEFAULT 'D95B',
  direction             VARCHAR(10) NOT NULL DEFAULT 'OUTBOUND' CHECK (direction IN ('INBOUND', 'OUTBOUND')),
  interchange_control_ref VARCHAR(50) NOT NULL,
  partner_code          VARCHAR(50) NOT NULL,
  container_number      VARCHAR(15) NOT NULL,
  event_type            VARCHAR(30) NOT NULL CHECK (event_type IN ('GATE_IN', 'GATE_OUT', 'DISCHARGE', 'LOAD')),
  transmission_status   VARCHAR(30) NOT NULL DEFAULT 'QUEUED'
                        CHECK (transmission_status IN ('QUEUED', 'TRANSMITTED', 'ACCEPTED', 'REJECTED', 'REPLAYED')),
  payload_edi           TEXT NOT NULL,
  partner_ack_ref       VARCHAR(100),
  partner_response_code VARCHAR(50),
  error_detail          TEXT,
  is_test               BOOLEAN NOT NULL DEFAULT false,
  original_message_id   UUID REFERENCES seal_edi_messages(id) ON DELETE SET NULL,
  transmitted_at        TIMESTAMPTZ,
  acknowledged_at       TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seal_edi_status ON seal_edi_messages(tenant_id, transmission_status, message_type);
CREATE INDEX IF NOT EXISTS idx_seal_edi_cnt ON seal_edi_messages(tenant_id, container_number);

-- ─────────────────────────────────────────────────────────────────────────────
-- ROW LEVEL SECURITY ENFORCEMENT
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'seal_container_assets',
      'seal_container_transfers',
      'seal_gate_ocr_scans',
      'seal_container_surveys',
      'seal_container_damage_items',
      'seal_container_repair_estimates',
      'seal_container_services',
      'seal_reefer_plugs',
      'seal_reefer_telemetry',
      'seal_reefer_alerts',
      'seal_rail_tracks',
      'seal_rail_trains',
      'seal_rail_wagons',
      'seal_rail_load_plans',
      'seal_handling_units',
      'seal_edi_messages'
    ])
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I;', tbl);
    EXECUTE format('CREATE POLICY tenant_isolation_policy ON %I FOR ALL ' ||
                   'USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) ' ||
                   'WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid);', tbl);
  END LOOP;
END $$;
