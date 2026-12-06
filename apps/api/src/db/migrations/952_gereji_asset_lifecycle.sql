-- 952: Gereji asset passport, fuel and lifetime cost, made sound.
--
-- Migration 943 created gereji_assets / _asset_history / _asset_components / _fuel_logs / _asset_costs
-- but nothing could record custody, plate or meter changes, remove a component, or log fuel and
-- costs. The tables are empty (checked 2026-12-06), so this tightens them in place:
--   * an asset links to a workshop vehicle (finance_vehicle_records), an owner (customers) and a
--     branch (locations), and records what it cost and its meter when the tenant took it on, so
--     cost per km/hour counts only the tenant's own use;
--   * history and fuel are append-only (a database trigger refuses UPDATE/DELETE), and a cost is
--     corrected by voiding it with a reason, never by editing or deleting it;
--   * a fuel-card or tank-dispense reference can be imported only once per asset.
-- RLS from 943 (ENABLE + FORCE + tenant policy) already covers all five tables.

BEGIN;

ALTER TABLE gereji_assets
  ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES locations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS acquired_on DATE,
  ADD COLUMN IF NOT EXISTS acquired_meter NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS disposed_on DATE,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE gereji_assets ALTER COLUMN branch_name DROP NOT NULL;
ALTER TABLE gereji_assets ALTER COLUMN branch_name DROP DEFAULT;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gereji_assets_vehicle_fk') THEN
    ALTER TABLE gereji_assets ADD CONSTRAINT gereji_assets_vehicle_fk
      FOREIGN KEY (vehicle_record_id) REFERENCES finance_vehicle_records(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gereji_assets_class_chk') THEN
    ALTER TABLE gereji_assets ADD CONSTRAINT gereji_assets_class_chk CHECK (asset_class IN (
      'car','motorcycle','truck','bus','trailer','plant','generator','marine','aircraft','agricultural','other'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gereji_assets_status_chk') THEN
    ALTER TABLE gereji_assets ADD CONSTRAINT gereji_assets_status_chk CHECK (status IN ('active','off_road','disposed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gereji_assets_meter_chk') THEN
    ALTER TABLE gereji_assets ADD CONSTRAINT gereji_assets_meter_chk CHECK (current_meter >= 0 AND acquired_meter >= 0);
  END IF;
END $$;

-- One passport per workshop vehicle.
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_assets_vehicle
  ON gereji_assets (tenant_id, vehicle_record_id) WHERE vehicle_record_id IS NOT NULL;

-- History: who did it, and the extra events the passport records.
ALTER TABLE gereji_asset_history ADD COLUMN IF NOT EXISTS actor_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE gereji_asset_history DROP CONSTRAINT IF EXISTS gereji_asset_history_event_type_check;
ALTER TABLE gereji_asset_history ADD CONSTRAINT gereji_asset_history_event_type_check CHECK (event_type IN (
  'acquisition','custody_change','plate_change','owner_change','meter_reading','meter_replacement','transfer',
  'status_change','overhaul','recall','inspection','component_installed','component_removed','disposal'));

-- Components: why and by whom a serial came off.
ALTER TABLE gereji_asset_components
  ADD COLUMN IF NOT EXISTS removed_reason TEXT,
  ADD COLUMN IF NOT EXISTS removed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS installed_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- Fuel: who logged it, sane numbers, and a card/dispense reference imported once.
ALTER TABLE gereji_fuel_logs ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id) ON DELETE SET NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gereji_fuel_logs_values_chk') THEN
    ALTER TABLE gereji_fuel_logs ADD CONSTRAINT gereji_fuel_logs_values_chk
      CHECK (litres > 0 AND meter_reading >= 0 AND unit_price >= 0 AND total_cost >= 0);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_fuel_external_ref
  ON gereji_fuel_logs (tenant_id, asset_id, lower(external_ref)) WHERE external_ref IS NOT NULL;

-- Costs: who entered it, and void-with-reason instead of edit/delete.
ALTER TABLE gereji_asset_costs
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS voided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS void_reason TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gereji_asset_costs_amount_chk') THEN
    ALTER TABLE gereji_asset_costs ADD CONSTRAINT gereji_asset_costs_amount_chk CHECK (amount > 0 AND fx_rate > 0);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_asset_costs_source
  ON gereji_asset_costs (tenant_id, asset_id, source_doc_type, source_doc_id)
  WHERE source_doc_id IS NOT NULL AND voided_at IS NULL;

-- Append-only guards.
CREATE OR REPLACE FUNCTION gereji_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;

DROP TRIGGER IF EXISTS gereji_asset_history_append_only ON gereji_asset_history;
CREATE TRIGGER gereji_asset_history_append_only BEFORE UPDATE OR DELETE ON gereji_asset_history
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION gereji_append_only();

DROP TRIGGER IF EXISTS gereji_fuel_logs_append_only ON gereji_fuel_logs;
CREATE TRIGGER gereji_fuel_logs_append_only BEFORE UPDATE OR DELETE ON gereji_fuel_logs
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION gereji_append_only();

-- A cost row may only be voided (once); its figures never change.
CREATE OR REPLACE FUNCTION gereji_asset_cost_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'gereji_asset_costs rows are voided, never deleted' USING ERRCODE = 'P0001'; END IF;
  IF OLD.voided_at IS NOT NULL THEN RAISE EXCEPTION 'cost already voided' USING ERRCODE = 'P0001'; END IF;
  IF (NEW.amount, NEW.category, NEW.currency, NEW.fx_rate, NEW.cost_date, NEW.asset_id)
     IS DISTINCT FROM (OLD.amount, OLD.category, OLD.currency, OLD.fx_rate, OLD.cost_date, OLD.asset_id)
     OR NEW.voided_at IS NULL OR coalesce(trim(NEW.void_reason), '') = '' THEN
    RAISE EXCEPTION 'a cost can only be voided with a reason' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gereji_asset_costs_guard ON gereji_asset_costs;
CREATE TRIGGER gereji_asset_costs_guard BEFORE UPDATE OR DELETE ON gereji_asset_costs
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION gereji_asset_cost_guard();

COMMIT;
