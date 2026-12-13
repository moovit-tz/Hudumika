-- Gulax job cards: when the vehicle should come back next.
-- Set on the job card (usually at hand-over); shown on the job cards list.
ALTER TABLE finance_job_cards ADD COLUMN IF NOT EXISTS next_service_date DATE;
ALTER TABLE finance_job_cards ADD COLUMN IF NOT EXISTS next_service_km INTEGER CHECK (next_service_km IS NULL OR next_service_km >= 0);
CREATE INDEX IF NOT EXISTS idx_finance_job_cards_next_service
  ON finance_job_cards (tenant_id, next_service_date) WHERE next_service_date IS NOT NULL;
