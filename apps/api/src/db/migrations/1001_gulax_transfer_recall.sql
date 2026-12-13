-- Gulax: a branch transfer still in transit can be called back. The stock moves from the
-- transit location back to the sending branch; the transfer is kept as 'returned' with why.
ALTER TABLE gereji_stock_transfers DROP CONSTRAINT IF EXISTS gereji_stock_transfers_status_check;
ALTER TABLE gereji_stock_transfers ADD CONSTRAINT gereji_stock_transfers_status_check
  CHECK (status IN ('in_transit','received','returned'));
ALTER TABLE gereji_stock_transfers ADD COLUMN IF NOT EXISTS return_reason TEXT;
ALTER TABLE gereji_stock_transfers ADD COLUMN IF NOT EXISTS return_movement_id BIGINT;
