-- 923_seal_stock_account_valuation_basis.sql
-- Says where each stock-account line's duty/tax figure came from:
--   'ledger'        — the sum of the lot's movement duty/tax deltas up to the
--                     period end, so regenerating the period later gives the
--                     same figure even after the lot was released or revalued;
--   'current_value' — the lot's value when the period was generated, used for
--                     lots received before movements carried deltas.
-- Every existing line was generated from current values, so that is the default.
ALTER TABLE seal_stock_account_lines
  ADD COLUMN IF NOT EXISTS valuation_basis TEXT NOT NULL DEFAULT 'current_value'
    CHECK (valuation_basis IN ('ledger', 'current_value'));
