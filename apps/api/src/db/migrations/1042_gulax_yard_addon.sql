-- 1042: Yard & Wash becomes a paid add-on a Gulax workspace switches on and off.
-- The purchase record, invoicing and entitlement are the platform's existing add-on system
-- (376_package_addons.sql); this adds the product plus the two things that system lacked:
--   package_addons.local_prices   price in a plan's own currency, e.g. {"TZS":{"monthly":25000,"annual":210000}}.
--                                 monthly_price / annual_price stay the US dollar price.
--   tenant_addons.complimentary   granted free: never put on an invoice.
ALTER TABLE package_addons ADD COLUMN IF NOT EXISTS local_prices JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE tenant_addons ADD COLUMN IF NOT EXISTS complimentary BOOLEAN NOT NULL DEFAULT false;

INSERT INTO package_addons (code, name, description, feature_key, monthly_price, annual_price, color, sort_order, local_prices)
VALUES ('gulax-yard', 'Gulax Yard & Wash',
  'Yard map and bays, parking charges, wash bay bookings and an online booking link for your garage.',
  'gulax.yard', 9.00, 75.60, '#ff9900', 3, '{"TZS":{"monthly":25000,"annual":210000}}'::jsonb)
ON CONFLICT (code) DO NOTHING;

-- Workspaces already running a yard keep it, free: nobody is billed for something they never chose to buy.
INSERT INTO tenant_addons (tenant_id, addon_code, status, complimentary)
SELECT t.id, 'gulax-yard', 'active', true FROM tenants t
WHERE (EXISTS (SELECT 1 FROM gulax_yard_spaces s WHERE s.tenant_id = t.id)
    OR EXISTS (SELECT 1 FROM gulax_visits v WHERE v.tenant_id = t.id))
  AND NOT EXISTS (SELECT 1 FROM tenant_addons a WHERE a.tenant_id = t.id AND a.addon_code = 'gulax-yard');
