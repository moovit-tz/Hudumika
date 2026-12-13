-- ============================================================================
-- Migration 979: Assisted Booking (Workspace Admin & Platform SuperAdmin),
-- channel/actor separation, fleet driver vs financial approver, verbal approval,
-- duplicate due-task guard, unit reservation quantity, and booking audit log.
-- ============================================================================

ALTER TABLE gereji_service_bookings
  ADD COLUMN IF NOT EXISTS booking_channel TEXT NOT NULL DEFAULT 'customer_self_service'
    CHECK (booking_channel IN ('customer_self_service', 'phone', 'walk_in', 'platform_support', 'workshop_admin', 'reminder_link')),
  ADD COLUMN IF NOT EXISTS acting_staff_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS acting_staff_role TEXT,
  ADD COLUMN IF NOT EXISTS acting_staff_name TEXT,
  ADD COLUMN IF NOT EXISTS acting_staff_scope TEXT NOT NULL DEFAULT 'customer'
    CHECK (acting_staff_scope IN ('customer', 'provider', 'workspace_admin', 'platform_superadmin')),
  ADD COLUMN IF NOT EXISTS service_location_type TEXT NOT NULL DEFAULT 'branch'
    CHECK (service_location_type IN ('branch', 'mobile_site')),
  ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES locations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS mobile_site_address TEXT,
  ADD COLUMN IF NOT EXISTS slot_end_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS service_contact_name TEXT,
  ADD COLUMN IF NOT EXISTS service_contact_phone TEXT,
  ADD COLUMN IF NOT EXISTS financial_approver_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS financial_approver_name TEXT,
  ADD COLUMN IF NOT EXISTS financial_approver_role TEXT,
  ADD COLUMN IF NOT EXISTS approval_state TEXT NOT NULL DEFAULT 'none'
    CHECK (approval_state IN ('none', 'pending_customer', 'pending_fleet_approver', 'verbal_recorded', 'approved', 'declined', 'deposit_pending')),
  ADD COLUMN IF NOT EXISTS requires_customer_confirmation BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deposit_required NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS verbal_approval JSONB,
  ADD COLUMN IF NOT EXISTS customer_instructions TEXT,
  ADD COLUMN IF NOT EXISTS staff_only_notes TEXT,
  ADD COLUMN IF NOT EXISTS component_id UUID,
  ADD COLUMN IF NOT EXISTS primary_service_item_id UUID,
  ADD COLUMN IF NOT EXISTS selected_services JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS reserved_parts JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS reserved_rentals JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS notification_log JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_reason TEXT,
  ADD COLUMN IF NOT EXISTS rescheduled_count INT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_gereji_bookings_customer_asset
  ON gereji_service_bookings (tenant_id, customer_id, asset_id, status);

CREATE INDEX IF NOT EXISTS idx_gereji_bookings_provider_slot
  ON gereji_service_bookings (tenant_id, assigned_provider_id, preferred_date, slot_end_at)
  WHERE assigned_provider_id IS NOT NULL AND status NOT IN ('cancelled', 'declined', 'completed', 'partially_completed');

-- Enforces one active booking per due maintenance service item (prevents admin + customer double booking).
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_active_booking_per_service_item
  ON gereji_service_bookings (tenant_id, primary_service_item_id)
  WHERE primary_service_item_id IS NOT NULL
    AND status NOT IN ('completed', 'partially_completed', 'cancelled', 'declined');

ALTER TABLE gereji_unit_commitments
  ADD COLUMN IF NOT EXISTS quantity NUMERIC(14,3) NOT NULL DEFAULT 1;

-- Immutable booking audit trail recording both customer/provider and acting admin/superadmin events.
CREATE TABLE IF NOT EXISTS gereji_booking_audit_log (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  booking_id     UUID NOT NULL REFERENCES gereji_service_bookings(id) ON DELETE CASCADE,
  action         TEXT NOT NULL,
  actor_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role     TEXT NOT NULL,
  actor_name     TEXT,
  actor_scope    TEXT NOT NULL DEFAULT 'workspace_admin',
  channel        TEXT,
  reason         TEXT,
  detail         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gereji_booking_audit_lookup
  ON gereji_booking_audit_log (tenant_id, booking_id, created_at DESC);

ALTER TABLE gereji_booking_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE gereji_booking_audit_log FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_policy ON gereji_booking_audit_log;
CREATE POLICY tenant_isolation_policy ON gereji_booking_audit_log
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT ON gereji_booking_audit_log TO hudumika_app;
  END IF;
END $$;
