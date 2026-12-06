-- 943: motor insurance as a workshop records it, on Hudumika's insurance tables.
--
-- Gereji's insurance screens (gereji/gereji-app ▸ Insurance) record a
-- vehicle's policy with an outside insurer and the claims raised against it,
-- tied to the vehicle and the repair job card. finance_insurance_policies /
-- _claims were modelled from the insurer's side (holder, underwriter), so
-- the vehicle lived only in finance_industry_work.specifications->>'vehicle_id'
-- and there was nowhere for the insurer's name, cover type, add-ons, the
-- incident type, the job card or the adjuster.
--
-- Additive and nullable: the apps/web Gereji pages and other industries'
-- policies are unaffected. Existing motor policies get vehicle_id/customer_id
-- backfilled from their work header (both foreign keys checked against the
-- same tenant so a malformed JSON value can never link across tenants).

ALTER TABLE finance_insurance_policies
  ADD COLUMN IF NOT EXISTS vehicle_id   UUID REFERENCES finance_vehicle_records(id),
  ADD COLUMN IF NOT EXISTS customer_id  UUID REFERENCES customers(id),
  ADD COLUMN IF NOT EXISTS insurer_name TEXT,
  ADD COLUMN IF NOT EXISTS cover_type   TEXT CHECK (cover_type IN ('comprehensive', 'tpft', 'tpo', 'act_only')),
  ADD COLUMN IF NOT EXISTS addons       JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE finance_insurance_claims
  ADD COLUMN IF NOT EXISTS vehicle_id    UUID REFERENCES finance_vehicle_records(id),
  ADD COLUMN IF NOT EXISTS job_card_id   UUID REFERENCES finance_job_cards(id),
  ADD COLUMN IF NOT EXISTS incident_type TEXT,
  ADD COLUMN IF NOT EXISTS adjuster_name TEXT,
  ADD COLUMN IF NOT EXISTS inspected_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS notes         TEXT;

UPDATE finance_insurance_policies p
   SET vehicle_id = v.id
  FROM finance_industry_work w
  JOIN finance_vehicle_records v
    ON v.tenant_id = w.tenant_id
   AND v.id::text = w.specifications->>'vehicle_id'
 WHERE p.work_id = w.id
   AND p.tenant_id = w.tenant_id
   AND p.policy_type = 'motor'
   AND p.vehicle_id IS NULL;

UPDATE finance_insurance_policies p
   SET customer_id = w.customer_id
  FROM finance_industry_work w
 WHERE p.work_id = w.id
   AND p.tenant_id = w.tenant_id
   AND p.policy_type = 'motor'
   AND p.customer_id IS NULL;

UPDATE finance_insurance_claims c
   SET vehicle_id = p.vehicle_id
  FROM finance_insurance_policies p
 WHERE c.policy_id = p.id
   AND c.tenant_id = p.tenant_id
   AND c.vehicle_id IS NULL
   AND p.vehicle_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_fin_ins_policies_vehicle ON finance_insurance_policies (tenant_id, vehicle_id);
CREATE INDEX IF NOT EXISTS idx_fin_ins_claims_vehicle   ON finance_insurance_claims (tenant_id, vehicle_id);
CREATE INDEX IF NOT EXISTS idx_fin_ins_claims_job_card  ON finance_insurance_claims (tenant_id, job_card_id);
