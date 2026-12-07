-- 963: Warranty recovery reaches the books.
--
-- Settling a warranty claim used to be a status change only. Now POST /v1/gereji/warranty/:id/settle
-- records what the supplier or manufacturer actually paid: Dr the cash/bank account, Cr 5000
-- Direct Purchase & Service Costs (the recovery offsets the cost the workshop carried), and,
-- when the vehicle has a passport the workspace itself owns, a 'recovery' cost line on that
-- passport so its lifetime cost goes down by the same amount.

ALTER TABLE gereji_warranty_claims
  ADD COLUMN IF NOT EXISTS recovered_amount     NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS recovered_on         DATE,
  ADD COLUMN IF NOT EXISTS recovered_into       TEXT,
  ADD COLUMN IF NOT EXISTS recovery_reference   TEXT,
  ADD COLUMN IF NOT EXISTS recovery_journal_id  UUID REFERENCES journal_entries(id),
  ADD COLUMN IF NOT EXISTS recovery_asset_cost_id UUID;

-- Claim numbers were count-based and could repeat after a gap; make repeats impossible.
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_warranty_claim_number ON gereji_warranty_claims(tenant_id, claim_number);
