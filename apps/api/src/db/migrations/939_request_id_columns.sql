-- 939: one request id end to end (Uber review, NOW theme 10).
--
-- The API now gives every request an id (lib/request-context.ts: the
-- gateway's X-Request-ID, echoed on the response, in every log line and as
-- the Postgres application_name). These are the rows a request leaves
-- behind that support needs to find again from a ticket: the cross-app event
-- log, the staff audit trail, the mail and SMS queues (what was sent because
-- of which click) and agent runs. NULL means a background job, or a row
-- written before this migration.
--
-- Nullable, no default: adding these is a catalogue change only, no rewrite
-- and no long lock. No indexes yet; add one concurrently if lookups by
-- request id become routine.

ALTER TABLE domain_events   ADD COLUMN IF NOT EXISTS request_id TEXT;
ALTER TABLE staff_audit_log ADD COLUMN IF NOT EXISTS request_id TEXT;
ALTER TABLE email_outbox    ADD COLUMN IF NOT EXISTS request_id TEXT;
ALTER TABLE sms_messages    ADD COLUMN IF NOT EXISTS request_id TEXT;
ALTER TABLE agent_runs      ADD COLUMN IF NOT EXISTS request_id TEXT;
