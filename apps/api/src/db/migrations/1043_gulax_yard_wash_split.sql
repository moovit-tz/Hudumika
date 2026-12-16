-- 1043: Yard & Wash splits into two add-ons, switched and priced separately, charged in the workspace's own currency.
--   gulax-yard  Gulax Yard & Parking  TZS 15,000 a month (feature gulax.yard)
--   gulax-wash  Gulax Wash Bays       TZS 10,000 a month (feature gulax.wash)
-- The US dollar prices are for workspaces outside Tanzania. Yearly prices keep the platform's 30% saving.
UPDATE package_addons SET name = 'Gulax Yard & Parking',
  description = 'Yard map and bays, check-in and check-out, parking charges and online parking bookings for your garage.',
  monthly_price = 5.50, annual_price = 46.20, local_prices = '{"TZS":{"monthly":15000,"annual":126000}}'::jsonb
WHERE code = 'gulax-yard';

INSERT INTO package_addons (code, name, description, feature_key, monthly_price, annual_price, color, sort_order, local_prices)
VALUES ('gulax-wash', 'Gulax Wash Bays',
  'Wash lanes, services and prices, hourly wash bookings, prepaid packages and online wash bookings for your garage.',
  'gulax.wash', 3.50, 29.40, '#ff9900', 4, '{"TZS":{"monthly":10000,"annual":84000}}'::jsonb)
ON CONFLICT (code) DO NOTHING;

-- Whoever has the combined add-on keeps washing on the same terms (free stays free).
INSERT INTO tenant_addons (tenant_id, addon_code, status, complimentary, started_at)
SELECT a.tenant_id, 'gulax-wash', 'active', a.complimentary, a.started_at FROM tenant_addons a
WHERE a.addon_code = 'gulax-yard' AND a.status = 'active'
  AND NOT EXISTS (SELECT 1 FROM tenant_addons w WHERE w.tenant_id = a.tenant_id AND w.addon_code = 'gulax-wash');

-- One invoice holds one currency, so add-ons priced in another currency than the plan get their own
-- invoice each period (kind 'addons'): at most one per currency, like the period invoice itself.
ALTER TABLE subscription_invoices DROP CONSTRAINT IF EXISTS subscription_invoices_kind_valid;
ALTER TABLE subscription_invoices ADD CONSTRAINT subscription_invoices_kind_valid CHECK (kind IN ('period', 'proration', 'data_product', 'addons'));
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscription_invoices_addons ON subscription_invoices (tenant_id, period_start, currency) WHERE kind = 'addons';
