-- Which industry a workshop record belongs to. Until now every record was assumed to be a car, so an
-- aircon, generator or boat could not be told apart on the Service board or taken through a job card.
ALTER TABLE finance_vehicle_records ADD COLUMN IF NOT EXISTS industry_key TEXT NOT NULL DEFAULT 'cars';

-- Records already tied to an equipment passport take the passport's industry.
UPDATE finance_vehicle_records v
   SET industry_key = a.industry_key
  FROM gulax_assets a
 WHERE a.vehicle_record_id = v.id AND a.tenant_id = v.tenant_id
   AND a.industry_key IS NOT NULL AND a.industry_key <> v.industry_key;

CREATE INDEX IF NOT EXISTS idx_vehicle_records_industry ON finance_vehicle_records (tenant_id, industry_key);
