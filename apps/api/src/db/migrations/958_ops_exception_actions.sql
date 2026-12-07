-- 958: decisions on operational exceptions (HuduFreight + SEAL).
-- Exceptions themselves are DERIVED from records (late ETA vs dock slot, booking on a blocked or
-- closed door, temperature reading outside the cargo band); they are not stored, so they cannot
-- drift from the facts. What people decide about them is stored here, append-only: reviewed,
-- assigned, dismissed (with reason), approved (with the proposal and the resulting change).
-- exception_key = type:subject:evidence-fingerprint, so new evidence is a new exception.
BEGIN;
CREATE TABLE IF NOT EXISTS ops_exception_actions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  exception_key  TEXT NOT NULL,
  exception_type TEXT NOT NULL CHECK (exception_type IN ('dock_late_eta','dock_door_unavailable','temperature_excursion')),
  subject_type   TEXT NOT NULL CHECK (subject_type IN ('dock_appointment','trip')),
  subject_id     UUID NOT NULL,
  action         TEXT NOT NULL CHECK (action IN ('reviewed','assigned','dismissed','approved','note')),
  assignee_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  note           TEXT,
  proposal       JSONB,
  result         JSONB,
  actor_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (action <> 'dismissed' OR length(trim(coalesce(note, ''))) > 0),
  CHECK (action <> 'assigned' OR assignee_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_ops_exc_actions_key ON ops_exception_actions(tenant_id, exception_key, created_at);
CREATE INDEX IF NOT EXISTS idx_ops_exc_actions_time ON ops_exception_actions(tenant_id, created_at DESC);
ALTER TABLE ops_exception_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_exception_actions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ops_exception_actions;
CREATE POLICY tenant_isolation ON ops_exception_actions USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP TRIGGER IF EXISTS ops_exception_actions_append_only ON ops_exception_actions;
CREATE TRIGGER ops_exception_actions_append_only BEFORE UPDATE OR DELETE ON ops_exception_actions
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
COMMIT;
