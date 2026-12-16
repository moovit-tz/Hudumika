-- Money a seller pays back on a marketplace order. The seller records that it was sent, which settles
-- the seller's books; the buyer confirms it arrived, which settles the buyer's. No money moves here.
CREATE TABLE IF NOT EXISTS gulax_marketplace_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES gulax_marketplace_orders(id) ON DELETE CASCADE,
  buyer_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  seller_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('bank', 'mpesa', 'tigopesa', 'airtel', 'halotel', 'cash')),
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'not_found', 'received')),
  buyer_note TEXT,
  request_key TEXT NOT NULL,
  seller_payment_id UUID,
  buyer_payment_id UUID,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, request_key)
);
CREATE INDEX IF NOT EXISTS gulax_mkt_refunds_buyer_idx ON gulax_marketplace_refunds (buyer_tenant_id);
CREATE INDEX IF NOT EXISTS gulax_mkt_refunds_seller_idx ON gulax_marketplace_refunds (seller_tenant_id);

ALTER TABLE gulax_marketplace_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_marketplace_refunds FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gulax_marketplace_refunds_party ON gulax_marketplace_refunds;
CREATE POLICY gulax_marketplace_refunds_party ON gulax_marketplace_refunds
  USING (buyer_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR seller_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (buyer_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR seller_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON gulax_marketplace_refunds TO hudumika_app;
  END IF;
END $$;
