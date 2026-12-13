-- ============================================================================
-- Migration 973: Trade vs retail marketplace pricing & verification +
-- SMS allowance / provider outcome fields on service reminders.
-- ============================================================================

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS trade_price NUMERIC(18,2);

ALTER TABLE gereji_profiles
  ADD COLUMN IF NOT EXISTS trade_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS trade_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS trade_verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS trade_verification_doc TEXT;

ALTER TABLE gereji_service_reminders
  ADD COLUMN IF NOT EXISTS provider_attempt_id TEXT,
  ADD COLUMN IF NOT EXISTS allowance_status TEXT NOT NULL DEFAULT 'not_checked',
  ADD COLUMN IF NOT EXISTS hudumika_notification_id UUID;

DO $$
BEGIN
  ALTER TABLE gereji_service_reminders DROP CONSTRAINT IF EXISTS gereji_service_reminders_delivery_state_check;
  ALTER TABLE gereji_service_reminders
    ADD CONSTRAINT gereji_service_reminders_delivery_state_check
    CHECK (delivery_state IN (
      'queued', 'sent', 'delivered', 'failed', 'captured_local',
      'cancelled', 'suppressed', 'not_sent_no_provider', 'not_sent_allowance_used',
      'fallback_in_app_email'
    ));

  ALTER TABLE gereji_service_reminders DROP CONSTRAINT IF EXISTS gereji_service_reminders_reminder_kind_check;
  ALTER TABLE gereji_service_reminders
    ADD CONSTRAINT gereji_service_reminders_reminder_kind_check
    CHECK (reminder_kind IN ('upcoming', 'due', 'overdue', 'manual', 'policy_renewal', 'loan_instalment'));
END $$;
