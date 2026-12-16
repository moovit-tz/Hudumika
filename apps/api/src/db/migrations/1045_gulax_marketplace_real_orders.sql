-- 1045_gulax_marketplace_real_orders.sql
-- The shared marketplace on real records: a listing points at a real product, an order is a real
-- store order in the seller's workspace (stock hold, invoice, payment), delivery is a real Tuma
-- parcel, and receipt puts stock on the buyer's shelf. Replaces the parallel records of 1044.
-- Additive: nothing is deleted.

-- ── Listings ────────────────────────────────────────────────────────────────
-- products.id is text ('PRD-…'), so a uuid product_id could never match a real product.
DO $$ BEGIN
  IF (SELECT data_type FROM information_schema.columns WHERE table_schema = 'public'
        AND table_name = 'gulax_marketplace_listings' AND column_name = 'product_id') = 'uuid' THEN
    ALTER TABLE gulax_marketplace_listings ALTER COLUMN product_id TYPE TEXT USING product_id::text;
  END IF;
END $$;

ALTER TABLE gulax_marketplace_listings
  ADD COLUMN IF NOT EXISTS product_active BOOLEAN NOT NULL DEFAULT true;

-- Rows written without a product behind them can't be sold: take them off the market, keep the row.
UPDATE gulax_marketplace_listings l
   SET moderation_status = 'withdrawn', visibility = 'private', updated_at = now()
 WHERE l.visibility <> 'private'
   AND NOT EXISTS (SELECT 1 FROM products p WHERE p.id = l.product_id AND p.tenant_id = l.seller_tenant_id);

-- The listing follows its product: name, price, picture and on/off sale can't drift apart.
CREATE OR REPLACE FUNCTION gulax_listing_follow_product() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE gulax_marketplace_listings SET
    title = NEW.name, sku = NULLIF(NEW.code, ''), brand = NEW.brand, category_name = NEW.category,
    description = NEW.description, unit = COALESCE(NEW.unit, 'each'),
    thumbnail = NEW.image_urls->>0, images = COALESCE(NEW.image_urls, '[]'::jsonb),
    retail_price = NEW.sale_price, trade_price = NEW.trade_price, currency = COALESCE(NEW.currency, 'TZS'),
    product_active = (NEW.status = 'active'), updated_at = now()
  WHERE product_id = NEW.id AND seller_tenant_id = NEW.tenant_id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_gulax_listing_follow_product ON products;
CREATE TRIGGER trg_gulax_listing_follow_product
  AFTER UPDATE OF name, code, brand, category, description, unit, image_urls, sale_price, trade_price, currency, status ON products
  FOR EACH ROW EXECUTE FUNCTION gulax_listing_follow_product();

-- ── What a seller offers ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS gulax_marketplace_seller_settings (
  seller_tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  collection_enabled BOOLEAN NOT NULL DEFAULT true,
  collection_address TEXT,
  seller_delivery_enabled BOOLEAN NOT NULL DEFAULT false,
  seller_delivery_fee NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (seller_delivery_fee >= 0),
  tuma_enabled BOOLEAN NOT NULL DEFAULT false,
  tuma_delivery_fee NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (tuma_delivery_fee >= 0),
  tuma_origin_office_id UUID REFERENCES tuma_booking_offices(id) ON DELETE SET NULL,
  allow_pay_on_delivery BOOLEAN NOT NULL DEFAULT false,
  payment_instructions TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE gulax_marketplace_seller_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_marketplace_seller_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gulax_mkt_seller_settings_tenant ON gulax_marketplace_seller_settings;
CREATE POLICY gulax_mkt_seller_settings_tenant ON gulax_marketplace_seller_settings
  USING (seller_tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (seller_tenant_id = current_setting('app.tenant_id', true)::uuid);

-- One row per buying workspace a seller deals with. Trade prices are the seller's decision:
-- both sides can read the row, only the seller can write it.
CREATE TABLE IF NOT EXISTS gulax_marketplace_buyers (
  seller_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  buyer_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  buyer_name TEXT NOT NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  trade_status TEXT NOT NULL DEFAULT 'none' CHECK (trade_status IN ('none', 'requested', 'approved', 'declined')),
  trade_note TEXT,
  trade_decided_by UUID,
  trade_decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (seller_tenant_id, buyer_tenant_id),
  CHECK (seller_tenant_id <> buyer_tenant_id)
);
ALTER TABLE gulax_marketplace_buyers ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_marketplace_buyers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gulax_mkt_buyers_read ON gulax_marketplace_buyers;
CREATE POLICY gulax_mkt_buyers_read ON gulax_marketplace_buyers FOR SELECT
  USING (seller_tenant_id = current_setting('app.tenant_id', true)::uuid OR buyer_tenant_id = current_setting('app.tenant_id', true)::uuid);
DROP POLICY IF EXISTS gulax_mkt_buyers_write ON gulax_marketplace_buyers;
CREATE POLICY gulax_mkt_buyers_write ON gulax_marketplace_buyers FOR ALL
  USING (seller_tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (seller_tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ── Orders ──────────────────────────────────────────────────────────────────
ALTER TABLE gulax_marketplace_orders
  ADD COLUMN IF NOT EXISTS payment_method TEXT,
  ADD COLUMN IF NOT EXISTS payment_reference TEXT,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS payment_note TEXT,
  ADD COLUMN IF NOT EXISTS seller_invoice_id UUID,
  ADD COLUMN IF NOT EXISTS seller_invoice_number TEXT,
  ADD COLUMN IF NOT EXISTS price_tier TEXT NOT NULL DEFAULT 'retail',
  ADD COLUMN IF NOT EXISTS recipient_name TEXT,
  ADD COLUMN IF NOT EXISTS recipient_phone TEXT,
  ADD COLUMN IF NOT EXISTS tuma_dest_office_id UUID,
  ADD COLUMN IF NOT EXISTS buyer_notes TEXT,
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by_tenant UUID,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT,
  ADD COLUMN IF NOT EXISTS return_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS return_reason TEXT,
  ADD COLUMN IF NOT EXISTS returned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_due NUMERIC(14,2) NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS gulax_mkt_orders_seller_order_uq ON gulax_marketplace_orders (seller_order_id) WHERE seller_order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS gulax_mkt_orders_parcel_uq ON gulax_marketplace_orders (tuma_parcel_id) WHERE tuma_parcel_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS gulax_marketplace_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES gulax_marketplace_orders(id) ON DELETE CASCADE,
  buyer_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  seller_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  listing_id UUID NOT NULL,
  product_id TEXT NOT NULL,
  title TEXT NOT NULL,
  sku TEXT,
  unit TEXT NOT NULL DEFAULT 'each',
  quantity NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  accepted_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  rejected_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  issued_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  buyer_product_id TEXT,
  sort_order INT NOT NULL DEFAULT 0,
  CHECK (accepted_qty >= 0 AND rejected_qty >= 0 AND accepted_qty + rejected_qty <= quantity),
  CHECK (issued_qty >= 0 AND issued_qty <= accepted_qty)
);
CREATE INDEX IF NOT EXISTS idx_gulax_mkt_order_items_order ON gulax_marketplace_order_items (order_id, sort_order);

-- Each delivery the buyer counted in: what was accepted, what was refused, and the stock movements it made.
CREATE TABLE IF NOT EXISTS gulax_marketplace_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES gulax_marketplace_orders(id) ON DELETE CASCADE,
  buyer_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  seller_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  request_key TEXT NOT NULL,
  lines JSONB NOT NULL,
  note TEXT,
  received_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, request_key)
);

-- Which of the buyer's own parts a listing becomes when it is received.
CREATE TABLE IF NOT EXISTS gulax_marketplace_product_links (
  buyer_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES gulax_marketplace_listings(id) ON DELETE CASCADE,
  buyer_product_id TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (buyer_tenant_id, listing_id)
);

DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['gulax_marketplace_order_items', 'gulax_marketplace_receipts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_party', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (buyer_tenant_id = current_setting(''app.tenant_id'', true)::uuid OR seller_tenant_id = current_setting(''app.tenant_id'', true)::uuid)
      WITH CHECK (buyer_tenant_id = current_setting(''app.tenant_id'', true)::uuid OR seller_tenant_id = current_setting(''app.tenant_id'', true)::uuid)', t || '_party', t);
  END LOOP;
END $$;
ALTER TABLE gulax_marketplace_product_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_marketplace_product_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gulax_mkt_product_links_tenant ON gulax_marketplace_product_links;
CREATE POLICY gulax_mkt_product_links_tenant ON gulax_marketplace_product_links
  USING (buyer_tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (buyer_tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ── Quote requests ──────────────────────────────────────────────────────────
ALTER TABLE gulax_marketplace_rfqs
  ADD COLUMN IF NOT EXISTS history JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS delivery_address TEXT,
  ADD COLUMN IF NOT EXISTS recipient_name TEXT,
  ADD COLUMN IF NOT EXISTS recipient_phone TEXT,
  ADD COLUMN IF NOT EXISTS tuma_dest_office_id UUID;

-- ── The seller's own screens and Tuma drive the shared order ────────────────
-- Payment is decided on the store order (verify, reject, reverse); the buyer sees the result.
CREATE OR REPLACE FUNCTION gulax_mkt_order_follow_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE gulax_marketplace_orders SET
    payment_status = NEW.payment_verification_status,
    payment_reference = NEW.submitted_payment_ref,
    payment_note = NEW.payment_rejected_reason,
    updated_at = now()
  WHERE seller_order_id = NEW.id AND seller_tenant_id = NEW.tenant_id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_gulax_mkt_order_follow_payment ON gulax_store_orders;
CREATE TRIGGER trg_gulax_mkt_order_follow_payment
  AFTER UPDATE OF payment_verification_status, submitted_payment_ref, payment_rejected_reason ON gulax_store_orders
  FOR EACH ROW EXECUTE FUNCTION gulax_mkt_order_follow_payment();

-- The parcel's own status is the delivery status. A cancelled parcel frees the order to be sent again.
CREATE OR REPLACE FUNCTION gulax_mkt_order_follow_parcel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE gulax_marketplace_orders SET
    tuma_delivery_status = NEW.status,
    pod_reference = CASE WHEN NEW.status IN ('DELIVERED', 'PICKED_UP') THEN NEW.parcel_number ELSE pod_reference END,
    status = CASE WHEN NEW.status = 'CANCELED' AND status = 'dispatched' THEN 'delivery_failed' ELSE status END,
    updated_at = now()
  WHERE tuma_parcel_id = NEW.id AND seller_tenant_id = NEW.tenant_id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_gulax_mkt_order_follow_parcel ON tuma_parcels;
CREATE TRIGGER trg_gulax_mkt_order_follow_parcel
  AFTER UPDATE OF status ON tuma_parcels
  FOR EACH ROW EXECUTE FUNCTION gulax_mkt_order_follow_parcel();

-- ── Finance: working-capital applications were refused by the 977 check ─────
DO $$ DECLARE c TEXT; BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'gulax_finance_applications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%facility_kind%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE gulax_finance_applications DROP CONSTRAINT %I', c); END IF;
  ALTER TABLE gulax_finance_applications ADD CONSTRAINT gulax_finance_applications_facility_kind_check
    CHECK (facility_kind IN ('asset_purchase', 'equipment', 'repair', 'merchant_inventory', 'supplier_invoice', 'working_capital'));
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON gulax_marketplace_seller_settings, gulax_marketplace_buyers,
      gulax_marketplace_order_items, gulax_marketplace_receipts, gulax_marketplace_product_links TO hudumika_app;
  END IF;
END $$;
