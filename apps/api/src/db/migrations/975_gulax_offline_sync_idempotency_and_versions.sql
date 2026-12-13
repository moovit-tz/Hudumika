-- ============================================================================
-- Migration 975: Offline sync idempotency receipts & optimistic version locks
-- for asset meter readings and service booking transitions.
-- ============================================================================

ALTER TABLE gereji_assets
  ADD COLUMN IF NOT EXISTS sync_version INT NOT NULL DEFAULT 1;

ALTER TABLE gereji_service_bookings
  ADD COLUMN IF NOT EXISTS sync_version INT NOT NULL DEFAULT 1;

ALTER TABLE gereji_meter_readings
  ADD COLUMN IF NOT EXISTS request_key TEXT,
  ADD COLUMN IF NOT EXISTS evidence_ref TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_meter_readings_asset_request_key
  ON gereji_meter_readings (tenant_id, asset_id, request_key)
  WHERE request_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS gereji_offline_sync_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  entity_id UUID NOT NULL,
  request_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INT NOT NULL,
  response_body JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, scope, entity_id, request_key)
);

ALTER TABLE gereji_offline_sync_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE gereji_offline_sync_receipts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_policy ON gereji_offline_sync_receipts;
CREATE POLICY tenant_isolation_policy ON gereji_offline_sync_receipts
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
