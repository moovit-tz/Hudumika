-- ============================================================================
-- Migration 971: Deduplicate historical store order numbers, enforce unique
-- (tenant_id, order_number), and harden payment verification status check.
-- ============================================================================

-- 1. Safely disambiguate any historical duplicate (tenant_id, order_number)
-- rows (e.g. concurrent early runs sharing ORD-00003) before unique index.
WITH ranked AS (
  SELECT id,
         order_number,
         ROW_NUMBER() OVER (PARTITION BY tenant_id, order_number ORDER BY created_at ASC, id ASC) AS rn
  FROM gereji_store_orders
)
UPDATE gereji_store_orders o
SET order_number = o.order_number || '-DUP-' || ranked.rn::text,
    updated_at = now()
FROM ranked
WHERE o.id = ranked.id
  AND ranked.rn > 1;

-- 2. Enforce per-tenant uniqueness of store order numbers
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_store_orders_tenant_order_number
  ON gereji_store_orders (tenant_id, order_number);

-- 3. Add rejection reason + enforce allowed payment_verification_status values
ALTER TABLE gereji_store_orders
  ADD COLUMN IF NOT EXISTS payment_rejected_reason TEXT;

UPDATE gereji_store_orders
SET payment_verification_status = 'unverified'
WHERE payment_verification_status NOT IN ('not_required', 'unverified', 'verified', 'rejected');

DO $$
BEGIN
  ALTER TABLE gereji_store_orders DROP CONSTRAINT IF EXISTS chk_gereji_store_orders_verification_status;
  ALTER TABLE gereji_store_orders
    ADD CONSTRAINT chk_gereji_store_orders_verification_status
    CHECK (payment_verification_status IN ('not_required', 'unverified', 'verified', 'rejected'));
END $$;
