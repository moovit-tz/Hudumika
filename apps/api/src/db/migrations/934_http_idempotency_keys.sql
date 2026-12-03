-- 934: platform-wide Idempotency-Key support for POST requests
-- (middleware/idempotency.ts).
--
-- A client that retries a POST after a timeout must not create a second
-- invoice, payment or shipment. Every authenticated POST that carries an
-- Idempotency-Key header gets one row here, keyed by tenant + actor + key:
--   in_flight  the first request is still running; a parallel retry gets 409
--   done       the first request succeeded; a retry replays its stored response
-- A failed first request deletes its row so the retry runs for real. Rows
-- live 24 hours.

CREATE TABLE IF NOT EXISTS http_idempotency_keys (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- user id, or 'apikey:<id>' for API-key callers (request.user.sub)
  actor            TEXT NOT NULL,
  idem_key         TEXT NOT NULL,
  -- sha256 of method + route + params + body: the same key with a different
  -- request is a client bug and is refused, never silently replayed
  request_hash     TEXT NOT NULL,
  state            TEXT NOT NULL DEFAULT 'in_flight' CHECK (state IN ('in_flight', 'done')),
  response_status  INTEGER,
  content_type     TEXT,
  response_body    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at     TIMESTAMPTZ,
  UNIQUE (tenant_id, actor, idem_key)
);

CREATE INDEX IF NOT EXISTS idx_http_idempotency_keys_created ON http_idempotency_keys (tenant_id, created_at);

ALTER TABLE http_idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE http_idempotency_keys FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'tenant_isolation_policy' AND polrelid = 'http_idempotency_keys'::regclass) THEN
    CREATE POLICY tenant_isolation_policy ON http_idempotency_keys
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
  END IF;
END $$;
