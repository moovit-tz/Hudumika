-- 928_seal_facility_profiles.sql
-- Facility profiles: what kind of warehouse or yard a SEAL facility is and
-- what it is licensed to do. Until now warehouse_type was a label that only
-- decided which menus showed. The catalogue (types, functions, defaults,
-- sources) lives in packages/types/src/seal-facility.ts; this migration adds
-- the columns the API enforces against.
--
-- 1. New licence categories: ECD, non-bonded container yard, open yard,
--    transit shed, motor vehicle bond, manufacture under bond.
-- 2. functions TEXT[]: the operations the facility may perform. An ICD with a
--    CFS on site is an ICD with stuffing/destuffing on, not another type.
-- 3. custody_scope + keeper_owner_id: a private bond holds only the keeper's
--    own goods (EACCMA s.62(2), URA Warehousing Manual s.2).
-- 4. Time limits per facility (EACCMA s.57 warehousing and re-warehousing;
--    21 days for uncleared cargo) and approved holding capacity in TEU
--    (Dry Port Regulations 2016 reg 15(1)(l)).
-- 5. seal_facility_licences: an ICD holds a customs licence AND a dry-port
--    licence; one licence_number column could not say that.
-- 6. Containers: full/empty, and the gate-out release record (SEAL had no
--    gate-out of its own; only the HuduFreight interchange set gate_out_at).
-- 7. Lots: re-warehousing record.

ALTER TABLE seal_compartments DROP CONSTRAINT IF EXISTS seal_compartments_warehouse_type_check;
ALTER TABLE seal_compartments ADD CONSTRAINT seal_compartments_warehouse_type_check
  CHECK (warehouse_type IN (
    'public_bonded','private_bonded','motor_vehicle_bond','manufacture_under_bond',
    'free_zone','duty_free_retail','excise',
    'icd','cfs','virtual_icd','transit_shed',
    'ecd','container_yard','open_yard',
    'standard_warehouse','sorting_centre','fulfillment_centre'
  ));

ALTER TABLE seal_compartments
  ADD COLUMN IF NOT EXISTS functions TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS custody_scope TEXT NOT NULL DEFAULT 'common_user',
  ADD COLUMN IF NOT EXISTS keeper_owner_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS warehousing_period_days INTEGER NOT NULL DEFAULT 180,
  ADD COLUMN IF NOT EXISTS rewarehouse_period_days INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS temporary_storage_days INTEGER NOT NULL DEFAULT 21,
  ADD COLUMN IF NOT EXISTS approved_capacity_teu INTEGER;

ALTER TABLE seal_compartments DROP CONSTRAINT IF EXISTS seal_compartments_functions_check;
ALTER TABLE seal_compartments ADD CONSTRAINT seal_compartments_functions_check
  CHECK (functions <@ ARRAY['goods_storage','bonded_storage','temporary_storage','customs_examination',
    'laden_containers','empty_containers','destuffing','stuffing','vehicle_storage','container_repair','dangerous_goods']::text[]);
ALTER TABLE seal_compartments DROP CONSTRAINT IF EXISTS seal_compartments_custody_scope_check;
ALTER TABLE seal_compartments ADD CONSTRAINT seal_compartments_custody_scope_check
  CHECK (custody_scope IN ('common_user','own_goods'));
ALTER TABLE seal_compartments DROP CONSTRAINT IF EXISTS seal_compartments_limits_check;
ALTER TABLE seal_compartments ADD CONSTRAINT seal_compartments_limits_check
  CHECK (warehousing_period_days BETWEEN 1 AND 3650 AND rewarehouse_period_days BETWEEN 0 AND 3650
     AND temporary_storage_days BETWEEN 1 AND 365 AND (approved_capacity_teu IS NULL OR approved_capacity_teu > 0));

-- Backfill existing facilities with their type's defaults (same lists as
-- SEAL_FACILITY_TYPE_INFO), then keep whatever each one already does.
UPDATE seal_compartments SET functions = CASE warehouse_type
    WHEN 'public_bonded' THEN ARRAY['goods_storage','bonded_storage','customs_examination']
    WHEN 'private_bonded' THEN ARRAY['goods_storage','bonded_storage','customs_examination']
    WHEN 'free_zone' THEN ARRAY['goods_storage','bonded_storage']
    WHEN 'duty_free_retail' THEN ARRAY['goods_storage','bonded_storage']
    WHEN 'excise' THEN ARRAY['goods_storage','bonded_storage']
    WHEN 'icd' THEN ARRAY['laden_containers','empty_containers','temporary_storage','customs_examination','destuffing','stuffing','goods_storage']
    WHEN 'cfs' THEN ARRAY['laden_containers','destuffing','stuffing','goods_storage','temporary_storage','customs_examination']
    WHEN 'virtual_icd' THEN ARRAY['laden_containers','destuffing','goods_storage','temporary_storage','customs_examination']
    WHEN 'standard_warehouse' THEN ARRAY['goods_storage','destuffing']
    WHEN 'fulfillment_centre' THEN ARRAY['goods_storage','destuffing']
    ELSE ARRAY['goods_storage'] END
  WHERE functions = '{}';
UPDATE seal_compartments SET custody_scope = 'own_goods'
  WHERE warehouse_type IN ('private_bonded','free_zone','duty_free_retail','excise','virtual_icd') AND custody_scope = 'common_user';

-- A facility already holding containers keeps container handling and destuffing.
UPDATE seal_compartments c SET functions = (
    SELECT ARRAY(SELECT DISTINCT unnest(c.functions || ARRAY['laden_containers','destuffing','goods_storage'])))
  WHERE NOT ('laden_containers' = ANY(c.functions))
    AND EXISTS (SELECT 1 FROM seal_consignments k JOIN seal_containers sc ON sc.consignment_id = k.id
                WHERE k.compartment_id = c.id AND k.tenant_id = c.tenant_id);
-- A facility already holding dangerous goods keeps that function.
UPDATE seal_compartments c SET functions = c.functions || ARRAY['dangerous_goods']
  WHERE NOT ('dangerous_goods' = ANY(c.functions))
    AND EXISTS (SELECT 1 FROM seal_lots l WHERE l.compartment_id = c.id AND l.tenant_id = c.tenant_id AND l.is_dangerous_goods);
-- A non-customs facility already holding foreign lots: leave the lots alone,
-- but the new receive rules apply from now on.

-- Licences ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS seal_facility_licences (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id   UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  authority        TEXT NOT NULL,
  category         TEXT NOT NULL,
  licence_number   TEXT,
  issued_on        DATE,
  expires_on       DATE,
  conditions       TEXT,
  document_id      UUID,
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT seal_facility_licences_dates CHECK (issued_on IS NULL OR expires_on IS NULL OR expires_on >= issued_on)
);
CREATE INDEX IF NOT EXISTS idx_seal_facility_licences_comp ON seal_facility_licences(tenant_id, compartment_id);
CREATE INDEX IF NOT EXISTS idx_seal_facility_licences_expiry ON seal_facility_licences(tenant_id, expires_on);

ALTER TABLE seal_facility_licences ENABLE ROW LEVEL SECURITY;
ALTER TABLE seal_facility_licences FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON seal_facility_licences;
CREATE POLICY tenant_isolation_policy ON seal_facility_licences
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- The single licence on the facility becomes its first licence row.
INSERT INTO seal_facility_licences (tenant_id, compartment_id, authority, category, licence_number, expires_on)
SELECT c.tenant_id, c.id,
       CASE c.jurisdiction WHEN 'KE' THEN 'KRA' WHEN 'UG' THEN 'URA' WHEN 'RW' THEN 'RRA' ELSE 'TRA' END,
       'Customs licence', c.licence_number, c.licence_expiry
  FROM seal_compartments c
 WHERE c.licence_number IS NOT NULL AND c.licence_number <> ''
   AND NOT EXISTS (SELECT 1 FROM seal_facility_licences f WHERE f.compartment_id = c.id);

-- Containers ----------------------------------------------------------------
ALTER TABLE seal_containers
  ADD COLUMN IF NOT EXISTS load_status TEXT NOT NULL DEFAULT 'full',
  ADD COLUMN IF NOT EXISTS release_reference TEXT,
  ADD COLUMN IF NOT EXISTS gate_out_vehicle_reg TEXT,
  ADD COLUMN IF NOT EXISTS gate_out_driver_name TEXT,
  ADD COLUMN IF NOT EXISTS gate_out_seal_number TEXT,
  ADD COLUMN IF NOT EXISTS gate_out_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE seal_containers DROP CONSTRAINT IF EXISTS seal_containers_load_status_check;
ALTER TABLE seal_containers ADD CONSTRAINT seal_containers_load_status_check CHECK (load_status IN ('full','empty'));
-- A container already stripped is empty now.
UPDATE seal_containers SET load_status = 'empty' WHERE devanned_at IS NOT NULL AND load_status = 'full';
CREATE INDEX IF NOT EXISTS idx_seal_containers_in_yard ON seal_containers(tenant_id, consignment_id) WHERE gate_in_at IS NOT NULL AND gate_out_at IS NULL;

-- Lots ----------------------------------------------------------------------
ALTER TABLE seal_lots
  ADD COLUMN IF NOT EXISTS rewarehouse_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rewarehouse_reference TEXT;
