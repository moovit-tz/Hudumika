-- ============================================================================
-- Migration 978: Multi-industry priced Service Catalog (LYC automotive pack +
-- bespoke billable service & price packs for all 13 built-in and custom
-- Gulax industries), plus POS order-item link for direct service counter billing.
-- ============================================================================

CREATE TABLE IF NOT EXISTS gereji_service_catalog (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  industry_key      TEXT NOT NULL,
  service_code      TEXT NOT NULL,
  category          TEXT NOT NULL,
  name              TEXT NOT NULL,
  description       TEXT,
  line_type         TEXT NOT NULL DEFAULT 'labour' CHECK (line_type IN ('labour', 'sublet', 'other')),
  unit_label        TEXT NOT NULL DEFAULT 'service',
  currency          TEXT NOT NULL DEFAULT 'TZS',
  default_price     NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (default_price >= 0),
  cost_price        NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  estimated_hours   NUMERIC(6,2) CHECK (estimated_hours IS NULL OR estimated_hours >= 0),
  is_taxable        BOOLEAN NOT NULL DEFAULT true,
  is_active         BOOLEAN NOT NULL DEFAULT true,
  is_default_preset BOOLEAN NOT NULL DEFAULT false,
  sort_order        INT NOT NULL DEFAULT 0,
  created_by        UUID,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, industry_key, service_code)
);

CREATE INDEX IF NOT EXISTS idx_gereji_service_catalog_tenant_industry
  ON gereji_service_catalog (tenant_id, industry_key, is_active, sort_order, name);

ALTER TABLE gereji_service_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE gereji_service_catalog FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_policy ON gereji_service_catalog;
CREATE POLICY tenant_isolation_policy ON gereji_service_catalog
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE gereji_store_order_items
  ADD COLUMN IF NOT EXISTS service_catalog_id UUID REFERENCES gereji_service_catalog(id) ON DELETE SET NULL;
