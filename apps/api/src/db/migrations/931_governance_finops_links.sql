-- Migration 931: links FinOps purchase orders to the tender they came from.
--
-- A FinOps PO previously had no way to say which tender it was awarded from,
-- so the governance register could only ever report "no tender". rfq_id points
-- at the Projects RFQ (the only tender record in the platform today); a PO
-- awarded to anyone but the lowest bidder records why in award_reason; sent_at
-- is when it actually left Draft, which the approval-timing check needs (the
-- typed order_date is only a date and can be back-dated).
--
-- Rollback: drop the three columns.

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS rfq_id UUID REFERENCES project_rfqs(id) ON DELETE SET NULL;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS award_reason TEXT;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_purchase_orders_rfq ON purchase_orders (tenant_id, rfq_id) WHERE rfq_id IS NOT NULL;
