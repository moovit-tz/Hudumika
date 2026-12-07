-- 959: SEAL pick waves and reslot decisions.
-- A wave groups existing fulfillment lines (whose stock is already reserved in
-- seal_lots.qty_allocated when the order is created); it never reserves again. A line can be in
-- only ONE live wave (partial unique index). Releasing a wave creates the picking tasks; the picks
-- themselves are still recorded by the existing fulfillment pick endpoint (stock movement 'pick').
-- Reslot decisions record accepted/dismissed suggestions with their evidence and the movement made.
BEGIN;
CREATE TABLE IF NOT EXISTS seal_pick_waves (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE RESTRICT,
  wave_number    TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','released','completed','cancelled')),
  sequence_method TEXT NOT NULL CHECK (sequence_method IN ('as_listed','by_location')),
  estimated_cells INT,
  request_key    TEXT,
  created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  released_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  released_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, wave_number)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_seal_pick_wave_key ON seal_pick_waves(tenant_id, request_key) WHERE request_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS seal_pick_wave_lines (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  wave_id             UUID NOT NULL REFERENCES seal_pick_waves(id) ON DELETE CASCADE,
  fulfillment_line_id UUID NOT NULL REFERENCES seal_fulfillment_lines(id) ON DELETE RESTRICT,
  lot_id              UUID NOT NULL REFERENCES seal_lots(id) ON DELETE RESTRICT,
  location_id         UUID REFERENCES seal_locations(id) ON DELETE SET NULL,
  qty                 NUMERIC(18,4) NOT NULL CHECK (qty > 0),
  pick_sequence       INT NOT NULL,
  active              BOOLEAN NOT NULL DEFAULT true,
  task_id             UUID
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_seal_wave_line_active ON seal_pick_wave_lines(tenant_id, fulfillment_line_id) WHERE active;
CREATE INDEX IF NOT EXISTS idx_seal_wave_lines_wave ON seal_pick_wave_lines(tenant_id, wave_id, pick_sequence);
CREATE TABLE IF NOT EXISTS seal_reslot_decisions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  lot_id           UUID NOT NULL REFERENCES seal_lots(id) ON DELETE CASCADE,
  from_location_id UUID REFERENCES seal_locations(id) ON DELETE SET NULL,
  to_location_id   UUID REFERENCES seal_locations(id) ON DELETE SET NULL,
  decision         TEXT NOT NULL CHECK (decision IN ('accepted','dismissed')),
  evidence         JSONB NOT NULL,
  note             TEXT,
  movement_id      UUID,
  actor_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['seal_pick_waves','seal_pick_wave_lines','seal_reslot_decisions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;
COMMIT;
