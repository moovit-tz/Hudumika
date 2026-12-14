-- 1016: a store order whose payment is not yet verified reserves its stock instead of
-- taking it off the shelf. The reservation is the inventory module's own
-- (finance_stock_allocations): every stock issue already subtracts unreleased
-- allocations, so reserved units cannot be sold to anyone else. Verifying the payment
-- releases the reservation and issues the stock; rejecting or cancelling releases it.
ALTER TABLE finance_stock_allocations ALTER COLUMN work_id DROP NOT NULL;
ALTER TABLE finance_stock_allocations
  ADD COLUMN IF NOT EXISTS store_order_id uuid REFERENCES gulax_store_orders(id) ON DELETE CASCADE;
ALTER TABLE finance_stock_allocations DROP CONSTRAINT IF EXISTS finance_stock_allocations_owner_check;
ALTER TABLE finance_stock_allocations
  ADD CONSTRAINT finance_stock_allocations_owner_check CHECK (work_id IS NOT NULL OR store_order_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_finance_stock_allocations_store_order
  ON finance_stock_allocations (tenant_id, store_order_id) WHERE store_order_id IS NOT NULL AND NOT released;

-- Which reservation holds an order line, until it is issued.
ALTER TABLE gulax_store_order_items ADD COLUMN IF NOT EXISTS reservation_id uuid REFERENCES finance_stock_allocations(id) ON DELETE SET NULL;
