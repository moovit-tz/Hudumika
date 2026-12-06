-- 944: the Gereji spares store on Hudumika's own records.
--
-- Gereji's store (gereji/gereji-app ▸ Marketplace/Store) had its own
-- products, categories, orders and stock in a separate SQLite file. On
-- Hudumika each concern already has an owner:
--   catalogue + price  → products (tagged 'gereji_store' in products.channels),
--                        categories in product_categories
--   stock              → inventory_items (product_id) + inventory_movements
--   money              → a FinOps sales invoice per order (tax code, ledger,
--                        payments via recordInvoicePayment, TRA fiscalisation)
-- What an invoice cannot hold is the order's fulfilment: its status, the
-- delivery details, and which product and stock movement each line came
-- from. That is all these two tables keep. request_key makes a retried
-- order (a double-click, or a client retry after a timeout) return the
-- order already created instead of a second sale and a second stock issue.

CREATE TABLE IF NOT EXISTS gereji_store_orders (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  order_number     TEXT NOT NULL,
  invoice_id       UUID NOT NULL REFERENCES sales_invoices(id),
  customer_id      UUID REFERENCES customers(id),
  customer_name    TEXT NOT NULL,
  customer_email   TEXT,
  customer_phone   TEXT,
  status           TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled')),
  payment_method   TEXT,
  shipping_address JSONB,
  notes            TEXT,
  source           TEXT NOT NULL DEFAULT 'manual',
  request_key      TEXT,
  created_by       UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_at     TIMESTAMPTZ,
  UNIQUE (tenant_id, order_number),
  UNIQUE (tenant_id, invoice_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_store_orders_request_key
  ON gereji_store_orders (tenant_id, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gereji_store_orders_status ON gereji_store_orders (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS gereji_store_order_items (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id),
  order_id           UUID NOT NULL REFERENCES gereji_store_orders(id) ON DELETE CASCADE,
  product_id         TEXT REFERENCES products(id),
  inventory_item_id  UUID REFERENCES inventory_items(id),
  name               TEXT NOT NULL,
  quantity           NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
  unit_price         NUMERIC(18,2) NOT NULL CHECK (unit_price >= 0),
  invoice_line_id    UUID REFERENCES sales_invoice_lines(id),
  -- The 'issue' movement that took this line's stock; NULL for an
  -- untracked product (a service) or once the stock has been returned.
  issue_movement_id  BIGINT REFERENCES inventory_movements(id),
  return_movement_id BIGINT REFERENCES inventory_movements(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_store_order_items_order ON gereji_store_order_items (tenant_id, order_id);
CREATE INDEX IF NOT EXISTS idx_gereji_store_order_items_product ON gereji_store_order_items (tenant_id, product_id);

ALTER TABLE gereji_store_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE gereji_store_orders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON gereji_store_orders;
CREATE POLICY tenant_isolation_policy ON gereji_store_orders
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE gereji_store_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE gereji_store_order_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON gereji_store_order_items;
CREATE POLICY tenant_isolation_policy ON gereji_store_order_items
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- The app role reads and writes through RLS like every other tenant table.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON gereji_store_orders, gereji_store_order_items TO hudumika_app;
  END IF;
END $$;
