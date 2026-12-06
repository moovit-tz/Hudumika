-- 947: Gereji estimates — revisions, per-line approval, price provenance.
--
-- An estimate the customer has seen is evidence: what was offered, at what
-- price, who approved which lines and for how much. Editing it in place
-- destroyed that, so a change to a sent estimate now creates a new revision
-- (same estimate_number, revision + 1) and the old one becomes 'superseded'.
--
-- Each line records the catalogue price and its source/effective date at the
-- moment it was quoted, and its own decision (approved / declined), so a
-- later catalogue price change never alters an agreed job and a partially
-- approved estimate converts only what the customer accepted.
--
-- A supplementary estimate (kind = 'supplementary') is extra work found on an
-- open job card; converting it appends its approved lines to that job.
-- request_key makes a retried create return the first estimate.

ALTER TABLE gereji_estimates DROP CONSTRAINT IF EXISTS gereji_estimates_status_check;
ALTER TABLE gereji_estimates ADD CONSTRAINT gereji_estimates_status_check
  CHECK (status IN ('draft', 'sent', 'approved', 'partially_approved', 'rejected', 'expired', 'converted', 'superseded'));

ALTER TABLE gereji_estimates
  ADD COLUMN IF NOT EXISTS revision           INT NOT NULL DEFAULT 1 CHECK (revision >= 1),
  ADD COLUMN IF NOT EXISTS supersedes_id      UUID REFERENCES gereji_estimates(id),
  ADD COLUMN IF NOT EXISTS kind               TEXT NOT NULL DEFAULT 'estimate' CHECK (kind IN ('estimate', 'supplementary')),
  ADD COLUMN IF NOT EXISTS parent_job_card_id UUID REFERENCES finance_job_cards(id),
  ADD COLUMN IF NOT EXISTS tax_code_id        UUID,
  ADD COLUMN IF NOT EXISTS tax_pct            NUMERIC(7,4),
  ADD COLUMN IF NOT EXISTS approved_amount    NUMERIC(18,2),
  ADD COLUMN IF NOT EXISTS approved_by_name   TEXT,
  ADD COLUMN IF NOT EXISTS approval_channel   TEXT CHECK (approval_channel IS NULL OR approval_channel IN ('in_person', 'phone', 'email', 'whatsapp', 'portal', 'fleet_requisition')),
  ADD COLUMN IF NOT EXISTS approval_note      TEXT,
  ADD COLUMN IF NOT EXISTS sent_at            TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS request_key        TEXT;

-- One row per (number, revision): revisions share the customer-facing number.
ALTER TABLE gereji_estimates DROP CONSTRAINT IF EXISTS gereji_estimates_tenant_id_estimate_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_estimates_number_revision ON gereji_estimates (tenant_id, estimate_number, revision);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_estimates_request_key ON gereji_estimates (tenant_id, request_key) WHERE request_key IS NOT NULL;
-- At most one live (non-superseded) revision per estimate number.
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_estimates_live_revision ON gereji_estimates (tenant_id, estimate_number) WHERE status <> 'superseded';
CREATE INDEX IF NOT EXISTS idx_gereji_estimates_vehicle ON gereji_estimates (tenant_id, vehicle_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gereji_estimates_job ON gereji_estimates (tenant_id, parent_job_card_id) WHERE parent_job_card_id IS NOT NULL;

ALTER TABLE gereji_estimate_lines
  ADD COLUMN IF NOT EXISTS product_id          TEXT REFERENCES products(id),
  ADD COLUMN IF NOT EXISTS decision            TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'approved', 'declined')),
  ADD COLUMN IF NOT EXISTS catalogue_price     NUMERIC(18,2),
  ADD COLUMN IF NOT EXISTS price_source        TEXT,
  ADD COLUMN IF NOT EXISTS price_effective_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cost_rate           NUMERIC(18,4),
  ADD COLUMN IF NOT EXISTS work_line_id        UUID REFERENCES finance_industry_work_lines(id) ON DELETE SET NULL;

-- Existing rows: an already-approved or converted estimate's lines were all accepted.
UPDATE gereji_estimate_lines l SET decision = 'approved'
  FROM gereji_estimates e
  WHERE e.id = l.estimate_id AND e.tenant_id = l.tenant_id AND e.status IN ('approved', 'converted') AND l.decision = 'pending';
UPDATE gereji_estimates SET approved_amount = grand_total
  WHERE status IN ('approved', 'converted') AND approved_amount IS NULL;
