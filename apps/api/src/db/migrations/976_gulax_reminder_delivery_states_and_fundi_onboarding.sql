-- ============================================================================
-- Migration 976: Separate reminder delivery lifecycle states, retry & idempotent
-- callback deduplication, plus fundi qualification/license metadata.
-- ============================================================================

ALTER TABLE gereji_service_reminders
  ADD COLUMN IF NOT EXISTS retry_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS last_callback_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS callback_dedupe_key TEXT;

DO $$
BEGIN
  ALTER TABLE gereji_service_reminders DROP CONSTRAINT IF EXISTS gereji_service_reminders_delivery_state_check;
  ALTER TABLE gereji_service_reminders DROP CONSTRAINT IF EXISTS chk_gereji_service_reminders_delivery_state;
  ALTER TABLE gereji_service_reminders
    ADD CONSTRAINT gereji_service_reminders_delivery_state_check
    CHECK (delivery_state IN (
      'evaluated',
      'suppressed',
      'queued',
      'accepted',
      'delivered',
      'captured_local',
      'sent',
      'failed',
      'not_sent_no_provider',
      'not_sent_allowance_used',
      'cancelled'
    ));
END $$;

CREATE INDEX IF NOT EXISTS idx_gereji_service_reminders_provider_attempt
  ON gereji_service_reminders (tenant_id, provider_attempt_id)
  WHERE provider_attempt_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_gereji_service_reminders_state
  ON gereji_service_reminders (tenant_id, delivery_state);

ALTER TABLE gereji_profiles
  ADD COLUMN IF NOT EXISTS license_number TEXT,
  ADD COLUMN IF NOT EXISTS license_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
