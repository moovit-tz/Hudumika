-- 924_seal_yard_moves.sql
-- Confirmed container moves in the SEAL yard.
--
-- Until now a container's yard slot was a single field anyone could
-- overwrite, with no record of who moved the box, with which machine, or
-- whether the move actually happened. A move is now its own record that
-- goes planned → accepted → done (or aborted), and the container's position
-- changes only when a move is done, in the same transaction.
--
-- Positions get a block / row / tier address; a slot's capacity stays in TEU
-- and is checked at completion (20 ft = 1 TEU, 40/45 ft = 2).

ALTER TABLE seal_yard_slots
  ADD COLUMN IF NOT EXISTS block    VARCHAR(20),
  ADD COLUMN IF NOT EXISTS row_no   INTEGER CHECK (row_no IS NULL OR row_no > 0),
  ADD COLUMN IF NOT EXISTS max_tier INTEGER NOT NULL DEFAULT 1 CHECK (max_tier BETWEEN 1 AND 9);

ALTER TABLE seal_containers
  ADD COLUMN IF NOT EXISTS yard_tier INTEGER CHECK (yard_tier IS NULL OR yard_tier BETWEEN 1 AND 9),
  ADD COLUMN IF NOT EXISTS position_confirmed_at TIMESTAMPTZ;

-- Container-handling machines alongside the existing warehouse equipment.
ALTER TABLE seal_equipment DROP CONSTRAINT IF EXISTS seal_equipment_equipment_type_check;
ALTER TABLE seal_equipment ADD CONSTRAINT seal_equipment_equipment_type_check CHECK (equipment_type IN (
  'forklift','pallet_jack','reach_truck','scanner','racking','conveyor',
  'reefer_unit','generator','hvac','scale','other',
  'reachstacker','empty_handler','straddle_carrier','terminal_tractor','gantry_crane'
));

CREATE TABLE IF NOT EXISTS seal_yard_moves (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  compartment_id  UUID NOT NULL REFERENCES seal_compartments(id) ON DELETE CASCADE,
  container_id    UUID NOT NULL REFERENCES seal_containers(id) ON DELETE CASCADE,
  move_type       TEXT NOT NULL CHECK (move_type IN ('to_stack','shift','to_devanning','to_gate','direct')),
  from_slot_id    UUID REFERENCES seal_yard_slots(id) ON DELETE SET NULL,
  from_tier       INTEGER,
  to_slot_id      UUID REFERENCES seal_yard_slots(id) ON DELETE SET NULL,
  to_tier         INTEGER CHECK (to_tier IS NULL OR to_tier BETWEEN 1 AND 9),
  equipment_id    UUID REFERENCES seal_equipment(id) ON DELETE SET NULL,
  status          TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','accepted','done','aborted')),
  priority        TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','urgent')),
  note            TEXT,
  requested_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_to     UUID REFERENCES users(id) ON DELETE SET NULL,
  accepted_at     TIMESTAMPTZ,
  completed_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  completed_at    TIMESTAMPTZ,
  aborted_at      TIMESTAMPTZ,
  abort_reason    TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'aborted' OR abort_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_seal_yard_moves_queue ON seal_yard_moves(tenant_id, compartment_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_seal_yard_moves_container ON seal_yard_moves(tenant_id, container_id, created_at DESC);
-- One open move per container at a time.
CREATE UNIQUE INDEX IF NOT EXISTS uq_seal_yard_moves_open
  ON seal_yard_moves(container_id) WHERE status IN ('planned','accepted');

ALTER TABLE seal_yard_moves ENABLE ROW LEVEL SECURITY;
ALTER TABLE seal_yard_moves FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON seal_yard_moves;
CREATE POLICY tenant_isolation_policy ON seal_yard_moves
  FOR ALL USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- hudumika_app gets table privileges from migration 241's default privileges.
