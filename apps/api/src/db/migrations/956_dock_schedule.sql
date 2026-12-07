-- 956: one truck-to-dock workflow across HuduFreight and SEAL.
--
-- Ownership of each state (documented in docs/hudufreight-seal-dock.md):
--   PLAN      warehouse_dock_appointments (HuduFreight): which door, when, for how long, for which trip.
--             Created / moved / cancelled / released only by the dock appointment service.
--   PHYSICAL  seal_appointments = the SEAL gate visit: arrived_at (truck at the gate), docked_at /
--             undocked_at (door actually occupied), handling_started_at / handling_completed_at
--             (cargo worked), gate_out_at (left). Recorded only by SEAL gate events.
--   RELEASE   customs release and goods receipt stay with SEAL declarations / lots.
-- A booking never implies arrival, occupancy, release or receipt, and an unslotted gate visit
-- (walk-in, door assigned later) stays valid with no booking at all.
--
-- warehouse_dock_appointments had no rows when this ran (checked 2026-12-06); seal_appointments
-- had 20 and keep every value. Old appointments without a door or duration stay readable and are
-- listed for reconciliation rather than given an invented door or end time.

BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ── Doors: SEAL locations of type 'dock' on the facility plan ─────────────────────────────
ALTER TABLE seal_locations
  ADD COLUMN IF NOT EXISTS dock_direction TEXT,
  ADD COLUMN IF NOT EXISTS reefer_power BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS dock_equipment TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS blocked_reason TEXT,
  ADD COLUMN IF NOT EXISTS blocked_since TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0;
ALTER TABLE seal_locations DROP CONSTRAINT IF EXISTS seal_locations_dock_direction_chk;
ALTER TABLE seal_locations ADD CONSTRAINT seal_locations_dock_direction_chk
  CHECK (dock_direction IS NULL OR dock_direction IN ('inbound','outbound','both'));

-- Closed periods: a whole facility (door_location_id NULL) or one door.
CREATE TABLE IF NOT EXISTS seal_dock_closures (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id   UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  door_location_id UUID REFERENCES seal_locations(id) ON DELETE CASCADE,
  starts_at        TIMESTAMPTZ NOT NULL,
  ends_at          TIMESTAMPTZ NOT NULL,
  reason           TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_seal_dock_closures_span ON seal_dock_closures(tenant_id, compartment_id, starts_at, ends_at);

-- ── Trips: a revised ETA with its evidence ─────────────────────────────────────────────────
ALTER TABLE trips
  ADD COLUMN IF NOT EXISTS eta_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS eta_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS eta_source TEXT,
  ADD COLUMN IF NOT EXISTS requires_reefer BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cargo_temp_min_c NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS cargo_temp_max_c NUMERIC(5,2);
ALTER TABLE trips DROP CONSTRAINT IF EXISTS trips_eta_source_chk;
ALTER TABLE trips ADD CONSTRAINT trips_eta_source_chk
  CHECK (eta_source IS NULL OR eta_source IN ('driver','dispatcher','telematics','carrier','import','fixture'));
ALTER TABLE trips DROP CONSTRAINT IF EXISTS trips_temp_band_chk;
ALTER TABLE trips ADD CONSTRAINT trips_temp_band_chk
  CHECK (cargo_temp_min_c IS NULL OR cargo_temp_max_c IS NULL OR cargo_temp_min_c <= cargo_temp_max_c);

CREATE TABLE IF NOT EXISTS trip_eta_updates (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trip_id      UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  previous_eta TIMESTAMPTZ,
  eta_at       TIMESTAMPTZ NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('driver','dispatcher','telematics','carrier','import','fixture')),
  observed_at  TIMESTAMPTZ NOT NULL,
  note         TEXT,
  recorded_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trip_eta_updates_trip ON trip_eta_updates(tenant_id, trip_id, created_at DESC);

-- ── Plan: the dock appointment ─────────────────────────────────────────────────────────────
ALTER TABLE warehouse_dock_appointments
  ADD COLUMN IF NOT EXISTS compartment_id UUID REFERENCES seal_compartments(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS door_location_id UUID REFERENCES seal_locations(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS planned_end_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS trip_id UUID REFERENCES trips(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS consignment_id UUID REFERENCES seal_consignments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS requires_reefer BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS revision INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_scheduled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS original_planned_end_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS original_door_location_id UUID REFERENCES seal_locations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS request_key TEXT,
  ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_reason TEXT,
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE warehouse_dock_appointments DROP CONSTRAINT IF EXISTS warehouse_dock_appointments_span_chk;
ALTER TABLE warehouse_dock_appointments ADD CONSTRAINT warehouse_dock_appointments_span_chk
  CHECK (planned_end_at IS NULL OR planned_end_at > scheduled_at);
-- Legacy rows may have a free-text dock_number only; new ones carry the door.
ALTER TABLE warehouse_dock_appointments ALTER COLUMN dock_number DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_dock_appt_request_key ON warehouse_dock_appointments(tenant_id, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_dock_appt_door_time ON warehouse_dock_appointments(tenant_id, compartment_id, scheduled_at);

-- The database, not a read-then-write check, refuses two live reservations of one door that
-- overlap. Half-open intervals: a booking ending 10:00 and one starting 10:00 are both allowed.
ALTER TABLE warehouse_dock_appointments DROP CONSTRAINT IF EXISTS dock_appt_no_overlap;
ALTER TABLE warehouse_dock_appointments ADD CONSTRAINT dock_appt_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, door_location_id WITH =, tstzrange(scheduled_at, planned_end_at, '[)') WITH &&)
  WHERE (door_location_id IS NOT NULL AND planned_end_at IS NOT NULL AND status IN ('SCHEDULED','CHECKED_IN'));

-- Every change, append-only: the original plan, each revision, reason, who and when.
CREATE TABLE IF NOT EXISTS warehouse_dock_appointment_revisions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id   UUID NOT NULL REFERENCES warehouse_dock_appointments(id) ON DELETE CASCADE,
  revision         INT NOT NULL,
  action           TEXT NOT NULL CHECK (action IN ('created','moved','door_assigned','cancelled','released','linked','legacy_import')),
  from_door_id     UUID, from_start TIMESTAMPTZ, from_end TIMESTAMPTZ,
  to_door_id       UUID, to_start TIMESTAMPTZ, to_end TIMESTAMPTZ,
  reason           TEXT,
  proposal_id      UUID,
  actor_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (appointment_id, revision, action)
);
CREATE INDEX IF NOT EXISTS idx_dock_appt_rev ON warehouse_dock_appointment_revisions(tenant_id, appointment_id, created_at);

-- ── Physical: the SEAL gate visit ──────────────────────────────────────────────────────────
ALTER TABLE seal_appointments
  ADD COLUMN IF NOT EXISTS dock_appointment_id UUID REFERENCES warehouse_dock_appointments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS trip_id UUID REFERENCES trips(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS docked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS undocked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dock_location_id UUID REFERENCES seal_locations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS handling_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS handling_completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS arrived_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS docked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS departed_by UUID REFERENCES users(id) ON DELETE SET NULL;
-- One gate visit per booking.
CREATE UNIQUE INDEX IF NOT EXISTS uq_seal_appt_dock_appt ON seal_appointments(dock_appointment_id) WHERE dock_appointment_id IS NOT NULL;
-- One truck physically on a door at a time.
CREATE UNIQUE INDEX IF NOT EXISTS uq_seal_appt_door_occupied ON seal_appointments(tenant_id, dock_location_id)
  WHERE dock_location_id IS NOT NULL AND docked_at IS NOT NULL AND undocked_at IS NULL;
ALTER TABLE seal_appointments DROP CONSTRAINT IF EXISTS seal_appointments_physical_order_chk;
ALTER TABLE seal_appointments ADD CONSTRAINT seal_appointments_physical_order_chk CHECK (
  (undocked_at IS NULL OR docked_at IS NOT NULL) AND (undocked_at IS NULL OR undocked_at >= docked_at)
  AND (handling_completed_at IS NULL OR handling_started_at IS NOT NULL)) NOT VALID;

-- ── RLS on the new tables ──────────────────────────────────────────────────────────────────
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['seal_dock_closures','trip_eta_updates','warehouse_dock_appointment_revisions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

-- Revisions and ETA history are append-only.
CREATE OR REPLACE FUNCTION hudumika_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001'; END $$;
DROP TRIGGER IF EXISTS dock_appt_rev_append_only ON warehouse_dock_appointment_revisions;
CREATE TRIGGER dock_appt_rev_append_only BEFORE UPDATE OR DELETE ON warehouse_dock_appointment_revisions
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
DROP TRIGGER IF EXISTS trip_eta_updates_append_only ON trip_eta_updates;
CREATE TRIGGER trip_eta_updates_append_only BEFORE UPDATE OR DELETE ON trip_eta_updates
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();

COMMIT;
