-- 941: what the standalone Gereji workshop UI records, on Hudumika's tables.
--
-- Gereji now has no database of its own (migration 940). Its vehicle and
-- job-card screens capture more than finance_vehicle_records /
-- finance_job_cards held: fuel type and engine size, and at check-in the
-- priority, fuel level, check-in checklist, body-damage map, inspection
-- results, the insurer details and mileage out. All additive and nullable
-- (or defaulted), so the apps/web Gereji pages and every existing row are
-- unaffected. The JSON columns hold the UI's own structures as-is.
--
-- 'cancelled' joins the job-card statuses: a car that leaves without the
-- work being done needs an end state that isn't "delivered".

ALTER TABLE finance_vehicle_records
  ADD COLUMN IF NOT EXISTS fuel_type   TEXT,
  ADD COLUMN IF NOT EXISTS engine_size TEXT;

ALTER TABLE finance_job_cards
  ADD COLUMN IF NOT EXISTS priority            TEXT NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  ADD COLUMN IF NOT EXISTS mileage_out         INT,
  ADD COLUMN IF NOT EXISTS fuel_level          INT CHECK (fuel_level BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS checkin_items       JSONB,
  ADD COLUMN IF NOT EXISTS scratch_map         JSONB,
  ADD COLUMN IF NOT EXISTS inspection          JSONB,
  ADD COLUMN IF NOT EXISTS insurance_company   TEXT,
  ADD COLUMN IF NOT EXISTS insurance_policy_no TEXT,
  ADD COLUMN IF NOT EXISTS insurance_cover     TEXT,
  ADD COLUMN IF NOT EXISTS insurance_expiry    DATE,
  ADD COLUMN IF NOT EXISTS cancelled_at        TIMESTAMPTZ;

ALTER TABLE finance_job_cards DROP CONSTRAINT IF EXISTS finance_job_cards_status_check;
ALTER TABLE finance_job_cards ADD CONSTRAINT finance_job_cards_status_check
  CHECK (status IN ('received', 'diagnosing', 'awaiting_parts', 'in_progress', 'quality_check', 'ready', 'delivered', 'cancelled'));
