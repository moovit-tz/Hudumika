-- 946: parts issued from stock to a Gereji job card.
--
-- An issue is three facts that must stay together: the stock that left
-- (an 'issue' inventory movement), what the customer is charged for it (a
-- billable 'material' line on the job's work order, invoiced with the rest
-- of the job), and which product/part went into which job and vehicle
-- (traceability for warranty and recalls). inventory_movements has no job
-- column, so this row is the link. request_key makes a retried issue (a
-- double tap, a timeout and retry) return the first issue instead of taking
-- the stock twice. A return writes return_movement_id and removes the
-- not-yet-invoiced line; an invoiced issue can only be credited, not undone.

CREATE TABLE IF NOT EXISTS gereji_job_part_issues (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id),
  job_card_id         UUID NOT NULL REFERENCES finance_job_cards(id),
  work_id             UUID NOT NULL REFERENCES finance_industry_work(id),
  product_id          TEXT REFERENCES products(id),
  inventory_item_id   UUID NOT NULL REFERENCES inventory_items(id),
  location_id         UUID NOT NULL,
  quantity            NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
  uom                 TEXT NOT NULL,
  batch_no            TEXT,
  unit_price          NUMERIC(18,2) NOT NULL CHECK (unit_price >= 0),
  unit_cost           NUMERIC(18,4),
  issue_movement_id   BIGINT NOT NULL REFERENCES inventory_movements(id),
  work_line_id        UUID REFERENCES finance_industry_work_lines(id) ON DELETE SET NULL,
  return_movement_id  BIGINT REFERENCES inventory_movements(id),
  returned_at         TIMESTAMPTZ,
  request_key         TEXT,
  notes               TEXT,
  created_by          UUID REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_job_part_issues_request_key
  ON gereji_job_part_issues (tenant_id, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gereji_job_part_issues_job ON gereji_job_part_issues (tenant_id, job_card_id, created_at);
CREATE INDEX IF NOT EXISTS idx_gereji_job_part_issues_product ON gereji_job_part_issues (tenant_id, product_id);
CREATE INDEX IF NOT EXISTS idx_gereji_job_part_issues_batch ON gereji_job_part_issues (tenant_id, batch_no) WHERE batch_no IS NOT NULL;

ALTER TABLE gereji_job_part_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE gereji_job_part_issues FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON gereji_job_part_issues;
CREATE POLICY tenant_isolation_policy ON gereji_job_part_issues
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE ON gereji_job_part_issues TO hudumika_app;
  END IF;
END $$;
