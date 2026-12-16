-- A marketplace purchase now writes the buyer's supplier bill, and a return writes the seller's
-- credit note. The order links to both, so a retry never makes a second one.
ALTER TABLE gulax_marketplace_orders
  ADD COLUMN IF NOT EXISTS buyer_bill_id UUID,
  ADD COLUMN IF NOT EXISTS buyer_bill_number TEXT,
  ADD COLUMN IF NOT EXISTS refused_credited_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refused_credit_note_id UUID,
  ADD COLUMN IF NOT EXISTS refused_credit_note_number TEXT,
  ADD COLUMN IF NOT EXISTS return_credit_note_id UUID,
  ADD COLUMN IF NOT EXISTS return_credit_note_number TEXT;
CREATE INDEX IF NOT EXISTS gulax_mkt_orders_invoice_idx ON gulax_marketplace_orders (seller_invoice_id) WHERE seller_invoice_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS gulax_mkt_orders_bill_idx ON gulax_marketplace_orders (buyer_bill_id) WHERE buyer_bill_id IS NOT NULL;
