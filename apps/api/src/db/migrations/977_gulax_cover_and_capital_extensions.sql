-- ============================================================================
-- Migration 977 (Antigravity): Cover lines (garage premises, tools, liability,
-- customer custody), commission clawback & interim/final claim payouts, plus
-- Capital facility kinds (equipment, repair, merchant inventory, supplier/invoice).
-- ============================================================================

DO $$
BEGIN
  ALTER TABLE gereji_ins_products DROP CONSTRAINT IF EXISTS gereji_ins_products_line_check;
  ALTER TABLE gereji_ins_products
    ADD CONSTRAINT gereji_ins_products_line_check
    CHECK (line IN (
      'motor','plant','marine','aviation','goods_in_transit',
      'garage_premises','tools_equipment','garage_liability','customer_custody','other'
    ));

  ALTER TABLE gereji_ins_requests DROP CONSTRAINT IF EXISTS gereji_ins_requests_use_type_check;
  ALTER TABLE gereji_ins_requests
    ADD CONSTRAINT gereji_ins_requests_use_type_check
    CHECK (use_type IN ('private','commercial','hire','psv','garage_operations','premises','custody'));

  ALTER TABLE gereji_ins_money DROP CONSTRAINT IF EXISTS gereji_ins_money_kind_check;
  ALTER TABLE gereji_ins_money
    ADD CONSTRAINT gereji_ins_money_kind_check
    CHECK (kind IN (
      'premium_received','premium_refunded','remittance_sent','remittance_received',
      'commission_paid','commission_received','commission_clawback',
      'claim_paid','claim_interim_paid','claim_final_paid','claim_received','excess_received'
    ));
END $$;

ALTER TABLE gereji_ins_bindings
  ADD COLUMN IF NOT EXISTS commission_clawed_back NUMERIC(16,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_clawback_due NUMERIC(16,2) NOT NULL DEFAULT 0;

ALTER TABLE gereji_ins_claims
  ADD COLUMN IF NOT EXISTS insurer_paid_out NUMERIC(16,2) NOT NULL DEFAULT 0;

ALTER TABLE gereji_finance_applications
  ADD COLUMN IF NOT EXISTS facility_kind TEXT NOT NULL DEFAULT 'asset_purchase'
    CHECK (facility_kind IN ('asset_purchase','equipment','repair','merchant_inventory','supplier_invoice')),
  ADD COLUMN IF NOT EXISTS job_card_id UUID,
  ADD COLUMN IF NOT EXISTS source_invoice_id UUID;
