-- Full import & workshop vehicle identification fields (model/chassis code, body silhouette type,
-- transmission, steering RHD/LHD, drivetrain, manufacture month, and origin market).
ALTER TABLE finance_vehicle_records
  ADD COLUMN IF NOT EXISTS model_code TEXT,
  ADD COLUMN IF NOT EXISTS body_type TEXT,
  ADD COLUMN IF NOT EXISTS transmission TEXT,
  ADD COLUMN IF NOT EXISTS steering TEXT,
  ADD COLUMN IF NOT EXISTS drive_type TEXT,
  ADD COLUMN IF NOT EXISTS manufacture_month SMALLINT,
  ADD COLUMN IF NOT EXISTS origin_country TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_vehicle_records_manufacture_month'
  ) THEN
    ALTER TABLE finance_vehicle_records
      ADD CONSTRAINT chk_vehicle_records_manufacture_month
      CHECK (manufacture_month IS NULL OR (manufacture_month BETWEEN 1 AND 12));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_vehicle_records_make_body
  ON finance_vehicle_records (tenant_id, make, body_type);
