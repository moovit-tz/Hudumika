-- 935: dead-letter replay/discard log for the staff console
-- (services/dead-letters.service.ts, /console/products/dead-letters).
--
-- Every queue keeps its own "gave up" state (email_outbox failed at
-- max_attempts, studio/lens 'dead', zentra failed at its retry cap,
-- durable_jobs 'failed', accounting FAILED/RECONCILE). Nothing
-- showed those rows or let anyone act on them. Staff can now replay a row
-- (put it back in its queue) or discard it (hide it from the dead-letter
-- list). The queue tables keep their own status vocabularies; this table
-- records who did what, and a discard is just a row here.

CREATE TABLE IF NOT EXISTS dead_letter_actions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue          TEXT NOT NULL CHECK (queue IN ('email', 'studio', 'zentra', 'lens', 'durable_job', 'accounting')),
  item_id        UUID NOT NULL,
  -- NULL for platform queues (lens)
  tenant_id      UUID REFERENCES tenants(id) ON DELETE CASCADE,
  action         TEXT NOT NULL CHECK (action IN ('replay', 'discard')),
  reason         TEXT,
  -- the error the row carried when it was acted on
  last_error     TEXT,
  actor_user_id  UUID,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dead_letter_actions_item ON dead_letter_actions (queue, item_id, created_at DESC);

-- Platform-only, like the staff tables (919): no tenant policy, so the
-- tenant role sees nothing; the console reads it through dbPlatform.
ALTER TABLE dead_letter_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE dead_letter_actions FORCE ROW LEVEL SECURITY;
