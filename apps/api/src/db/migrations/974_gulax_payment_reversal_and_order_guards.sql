-- ============================================================================
-- Migration 974: Authoritative FinOps invoice payment reversals & store
-- verification/reversal guards.
-- ============================================================================

-- 1. Append-only reversal columns on invoice_payments (never delete/rewrite money)
ALTER TABLE invoice_payments
  ADD COLUMN IF NOT EXISTS reverses_payment_id UUID REFERENCES invoice_payments(id),
  ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reversed_by UUID,
  ADD COLUMN IF NOT EXISTS reversal_reason TEXT,
  ADD COLUMN IF NOT EXISTS reversal_journal_entry_id UUID;

-- One compensating reversal row per original payment per tenant
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_payments_reverses_payment_id
  ON invoice_payments (tenant_id, reverses_payment_id)
  WHERE reverses_payment_id IS NOT NULL;

-- Ensure request_key idempotency index exists when request_key is supplied
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_payments_tenant_invoice_request_key
  ON invoice_payments (tenant_id, invoice_id, request_key)
  WHERE request_key IS NOT NULL;

-- 2. Verification replay key + reversal tracking on gereji_store_orders
ALTER TABLE gereji_store_orders
  ADD COLUMN IF NOT EXISTS payment_verification_request_key TEXT,
  ADD COLUMN IF NOT EXISTS payment_reversed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_reversed_by UUID,
  ADD COLUMN IF NOT EXISTS payment_reversal_reason TEXT;

DO $$
BEGIN
  ALTER TABLE gereji_store_orders DROP CONSTRAINT IF EXISTS chk_gereji_store_orders_verification_status;
  ALTER TABLE gereji_store_orders
    ADD CONSTRAINT chk_gereji_store_orders_verification_status
    CHECK (payment_verification_status IN ('not_required', 'unverified', 'verified', 'rejected', 'reversed'));
END $$;
