-- 969: Gereji Asset Service Plans, Component Intervals, Fundi Bookings, Digital Service Cards & Actionable Reminders
-- Additive, reversible migration with strict tenant isolation & append-only card amendments.

-- 1. Extend existing asset passports & components for multi-industry service planning
ALTER TABLE gereji_assets
  ADD COLUMN IF NOT EXISTS industry_key TEXT NOT NULL DEFAULT 'cars',
  ADD COLUMN IF NOT EXISTS make TEXT,
  ADD COLUMN IF NOT EXISTS model TEXT,
  ADD COLUMN IF NOT EXISTS model_year INT,
  ADD COLUMN IF NOT EXISTS optional_identifiers JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS last_meter_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_meter_source TEXT DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS history_visibility_on_transfer TEXT NOT NULL DEFAULT 'service_summary_only';

ALTER TABLE gereji_asset_components
  ADD COLUMN IF NOT EXISTS component_type TEXT NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS position TEXT,
  ADD COLUMN IF NOT EXISTS meter_at_install NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS component_meter NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS component_meter_unit TEXT NOT NULL DEFAULT 'km',
  ADD COLUMN IF NOT EXISTS wear_mm NUMERIC(6,2),
  ADD COLUMN IF NOT EXISTS rotation_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 2. Meter Readings Ledger (supports corrections, replacements, customer submissions, stale-meter detection)
CREATE TABLE IF NOT EXISTS gereji_meter_readings (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id              UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  component_id          UUID REFERENCES gereji_asset_components(id) ON DELETE SET NULL,
  reading_value         NUMERIC(14,2) NOT NULL CHECK (reading_value >= 0),
  unit                  TEXT NOT NULL CHECK (unit IN ('km','miles','engine_hours','hydraulic_hours','flight_hours','cycles')),
  source                TEXT NOT NULL DEFAULT 'manual' CHECK (source IN (
    'manual','service_visit','customer_submission','telematics','correction','meter_replacement'
  )),
  recorded_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  supersedes_reading_id UUID REFERENCES gereji_meter_readings(id) ON DELETE SET NULL,
  correction_reason     TEXT,
  recorded_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_meter_readings_asset ON gereji_meter_readings(tenant_id, asset_id, recorded_at DESC);

-- 3. Versioned Editable Service Templates (9 built-in industries + custom)
CREATE TABLE IF NOT EXISTS gereji_service_templates (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  industry_key           TEXT NOT NULL,
  name                   TEXT NOT NULL,
  version                INT NOT NULL DEFAULT 1,
  is_illustrative        BOOLEAN NOT NULL DEFAULT true,
  is_active              BOOLEAN NOT NULL DEFAULT true,
  equipment_make         TEXT,
  equipment_model        TEXT,
  qualification_required TEXT,
  report_fields          JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by             UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, industry_key, name, version)
);

CREATE TABLE IF NOT EXISTS gereji_service_template_tasks (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  template_id       UUID NOT NULL REFERENCES gereji_service_templates(id) ON DELETE CASCADE,
  task_code         TEXT NOT NULL,
  title             TEXT NOT NULL,
  component_scope   TEXT NOT NULL DEFAULT 'asset',
  interval_days     INT,
  interval_meter    NUMERIC(14,2),
  meter_unit        TEXT DEFAULT 'km',
  rule_mode         TEXT NOT NULL DEFAULT 'whichever_first' CHECK (rule_mode IN ('calendar_only','meter_only','whichever_first')),
  lead_days         INT NOT NULL DEFAULT 14,
  lead_meter        NUMERIC(14,2) NOT NULL DEFAULT 500,
  requires_sign_off BOOLEAN NOT NULL DEFAULT false,
  sort_order        INT NOT NULL DEFAULT 0,
  UNIQUE (template_id, task_code)
);

-- 4. Per-Asset / Per-Component Service Schedule Items
CREATE TABLE IF NOT EXISTS gereji_asset_service_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id              UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  component_id          UUID REFERENCES gereji_asset_components(id) ON DELETE SET NULL,
  template_id           UUID REFERENCES gereji_service_templates(id) ON DELETE SET NULL,
  template_version      INT NOT NULL DEFAULT 1,
  task_code             TEXT NOT NULL,
  title                 TEXT NOT NULL,
  interval_days         INT,
  interval_meter        NUMERIC(14,2),
  meter_unit            TEXT DEFAULT 'km',
  rule_mode             TEXT NOT NULL DEFAULT 'whichever_first' CHECK (rule_mode IN ('calendar_only','meter_only','whichever_first')),
  lead_days             INT NOT NULL DEFAULT 14,
  lead_meter            NUMERIC(14,2) NOT NULL DEFAULT 500,
  last_completed_at     TIMESTAMPTZ,
  last_completed_meter  NUMERIC(14,2),
  last_completed_source TEXT,
  next_due_at           TIMESTAMPTZ,
  next_due_meter        NUMERIC(14,2),
  status                TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','due_soon','due','overdue','deferred','declined')),
  due_basis             TEXT NOT NULL DEFAULT 'none' CHECK (due_basis IN ('actual_threshold','usage_estimate','calendar','none')),
  due_reason            TEXT,
  deferred_reason       TEXT,
  declined_reason       TEXT,
  requires_sign_off     BOOLEAN NOT NULL DEFAULT false,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_asi_asset_status ON gereji_asset_service_items(tenant_id, asset_id, status);

-- 5. Fundi-to-Customer Service Bookings & Work Execution
CREATE TABLE IF NOT EXISTS gereji_service_bookings (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  booking_number           TEXT NOT NULL,
  customer_id              UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  asset_id                 UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  industry_key             TEXT NOT NULL DEFAULT 'cars',
  source_reminder_id       UUID,
  requested_tasks          JSONB NOT NULL DEFAULT '[]'::jsonb,
  preferred_date           TIMESTAMPTZ,
  status                   TEXT NOT NULL DEFAULT 'requested' CHECK (status IN (
    'requested','assigned','accepted','in_inspection','estimated','approved',
    'in_progress','completed','partially_completed','rescheduled','cancelled','declined'
  )),
  assigned_provider_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  contractor_assignment_id UUID REFERENCES gereji_contractor_assignments(id) ON DELETE SET NULL,
  inspection_findings      JSONB NOT NULL DEFAULT '[]'::jsonb,
  internal_notes           TEXT,
  internal_cost_breakdown  JSONB NOT NULL DEFAULT '{}'::jsonb,
  customer_estimate_total  NUMERIC(14,2) NOT NULL DEFAULT 0,
  currency                 TEXT NOT NULL DEFAULT 'TZS',
  estimate_status          TEXT NOT NULL DEFAULT 'none' CHECK (estimate_status IN ('none','sent','approved','declined')),
  estimate_decided_at      TIMESTAMPTZ,
  job_card_id              UUID,
  invoice_id               UUID,
  completion_evidence      JSONB NOT NULL DEFAULT '[]'::jsonb,
  signed_off_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  signed_off_at            TIMESTAMPTZ,
  created_by               UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, booking_number)
);
CREATE INDEX IF NOT EXISTS idx_gereji_bookings_tenant_status ON gereji_service_bookings(tenant_id, status, preferred_date);

-- 6. Digital Service Cards & Append-Only Auditable Amendments
CREATE TABLE IF NOT EXISTS gereji_digital_service_cards (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  card_number         TEXT NOT NULL,
  asset_id            UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  customer_id         UUID REFERENCES customers(id) ON DELETE SET NULL,
  booking_id          UUID REFERENCES gereji_service_bookings(id) ON DELETE SET NULL,
  job_card_id         UUID,
  provider_name       TEXT NOT NULL,
  provider_user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  service_date        TIMESTAMPTZ NOT NULL DEFAULT now(),
  meter_reading       NUMERIC(14,2),
  meter_unit          TEXT DEFAULT 'km',
  template_snapshot   JSONB NOT NULL DEFAULT '{}'::jsonb,
  components_serviced JSONB NOT NULL DEFAULT '[]'::jsonb,
  parts_fitted        JSONB NOT NULL DEFAULT '[]'::jsonb,
  findings            TEXT,
  deferred_work       JSONB NOT NULL DEFAULT '[]'::jsonb,
  next_due_summary    JSONB NOT NULL DEFAULT '[]'::jsonb,
  signed_off_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  signed_off_name     TEXT,
  signed_off_at       TIMESTAMPTZ,
  share_link_id       UUID REFERENCES gereji_share_links(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, card_number)
);
CREATE INDEX IF NOT EXISTS idx_gereji_service_cards_asset ON gereji_digital_service_cards(tenant_id, asset_id, service_date DESC);

CREATE TABLE IF NOT EXISTS gereji_service_card_amendments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  card_id         UUID NOT NULL REFERENCES gereji_digital_service_cards(id) ON DELETE CASCADE,
  reason          TEXT NOT NULL,
  patch_summary   JSONB NOT NULL DEFAULT '{}'::jsonb,
  amended_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  amended_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_card_amendments ON gereji_service_card_amendments(tenant_id, card_id, created_at);

-- 7. Actionable Reminders, Customer Comm Preferences & Local Demo Comms Capture
CREATE TABLE IF NOT EXISTS gereji_customer_comm_prefs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id       UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  consent_in_app    BOOLEAN NOT NULL DEFAULT true,
  consent_email     BOOLEAN NOT NULL DEFAULT true,
  consent_sms       BOOLEAN NOT NULL DEFAULT true,
  consent_whatsapp  BOOLEAN NOT NULL DEFAULT false,
  preferred_channel TEXT NOT NULL DEFAULT 'in_app' CHECK (preferred_channel IN ('in_app','email','sms','whatsapp')),
  timezone          TEXT NOT NULL DEFAULT 'Africa/Dar_es_Salaam',
  quiet_hours_start TEXT,
  quiet_hours_end   TEXT,
  suppressed_until  TIMESTAMPTZ,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, customer_id)
);

CREATE TABLE IF NOT EXISTS gereji_service_reminders (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  dedupe_key        TEXT NOT NULL,
  asset_id          UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  component_id      UUID REFERENCES gereji_asset_components(id) ON DELETE SET NULL,
  service_item_id   UUID REFERENCES gereji_asset_service_items(id) ON DELETE SET NULL,
  customer_id       UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  reminder_kind     TEXT NOT NULL CHECK (reminder_kind IN ('upcoming','due','overdue','manual')),
  trigger_reason    TEXT NOT NULL,
  trigger_reading   NUMERIC(14,2),
  trigger_unit      TEXT,
  trigger_date      TIMESTAMPTZ,
  sent_by_user_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  sent_by_name      TEXT,
  channel           TEXT NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app','email','sms','whatsapp')),
  delivery_state    TEXT NOT NULL DEFAULT 'queued' CHECK (delivery_state IN (
    'queued','sent','delivered','failed','captured_local','cancelled','suppressed'
  )),
  action_booking_id UUID REFERENCES gereji_service_bookings(id) ON DELETE SET NULL,
  cancelled_reason  TEXT,
  payload           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_gereji_reminders_customer ON gereji_service_reminders(tenant_id, customer_id, delivery_state, created_at DESC);

CREATE TABLE IF NOT EXISTS gereji_local_comms_capture (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reminder_id  UUID REFERENCES gereji_service_reminders(id) ON DELETE SET NULL,
  channel      TEXT NOT NULL,
  recipient    TEXT NOT NULL,
  subject      TEXT NOT NULL,
  body         TEXT NOT NULL,
  action_links JSONB NOT NULL DEFAULT '{}'::jsonb,
  captured_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_comms_capture_tenant ON gereji_local_comms_capture(tenant_id, captured_at DESC);

-- Enable & Force Row-Level Security on all new tables
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY[
    'gereji_meter_readings',
    'gereji_service_templates',
    'gereji_service_template_tasks',
    'gereji_asset_service_items',
    'gereji_service_bookings',
    'gereji_digital_service_cards',
    'gereji_service_card_amendments',
    'gereji_customer_comm_prefs',
    'gereji_service_reminders',
    'gereji_local_comms_capture'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

-- Append-only guard on service card amendments
DROP TRIGGER IF EXISTS gereji_service_card_amendments_append_only ON gereji_service_card_amendments;
CREATE TRIGGER gereji_service_card_amendments_append_only BEFORE UPDATE OR DELETE ON gereji_service_card_amendments
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();

-- Grant permissions to restricted app role hudumika_app if it exists
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      gereji_meter_readings,
      gereji_service_templates,
      gereji_service_template_tasks,
      gereji_asset_service_items,
      gereji_service_bookings,
      gereji_digital_service_cards,
      gereji_service_card_amendments,
      gereji_customer_comm_prefs,
      gereji_service_reminders,
      gereji_local_comms_capture
    TO hudumika_app;
  END IF;
END $$;
