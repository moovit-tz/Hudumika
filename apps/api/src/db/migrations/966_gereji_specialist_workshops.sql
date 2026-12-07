-- 966: Specialist workshops (journey G).
--
-- 1. Who pays for a job line. gereji_job_line_meta marks a line as charged to the customer,
--    to a warranty (with its claim) or as goodwill/internal; anything not charged to the customer
--    is non-billable, so it never reaches the customer's invoice. A line can also name the
--    component it was done on (port engine, onboard generator…), which keeps that component's
--    own service history while its cost stays on the vessel's job card (no double counting).
-- 2. Offline field work: gereji_offline_sync_queue (943, unused until now) becomes the replay log.
--    Every op carries the device's own id as the idempotency key, so a replayed batch applies
--    nothing twice; ops that can't apply become conflicts someone must resolve.
-- 3. Marine yard spaces: berths and dry docks (haul-outs use the existing reservations).
-- 4. Generator load tests with operating-load context.
-- 5. ANGA component jobs and release to service, signed only by certifying staff whose
--    authorisation covers the part, with every finding closed.

ALTER TABLE gereji_yard_spaces DROP CONSTRAINT IF EXISTS gereji_yard_spaces_space_type_check;
ALTER TABLE gereji_yard_spaces ADD CONSTRAINT gereji_yard_spaces_space_type_check
  CHECK (space_type IN ('parking','wash_lane','reception','inspection','workshop_bay','secure_storage','collection','berth','dry_dock'));

CREATE TABLE IF NOT EXISTS gereji_job_line_meta (
  work_line_id      UUID PRIMARY KEY REFERENCES finance_industry_work_lines(id) ON DELETE CASCADE,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  charge_to         TEXT NOT NULL DEFAULT 'customer' CHECK (charge_to IN ('customer','warranty','goodwill','internal')),
  warranty_claim_id UUID REFERENCES gereji_warranty_claims(id) ON DELETE SET NULL,
  component_id      UUID REFERENCES gereji_asset_components(id) ON DELETE SET NULL,
  position_code     TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_job_line_meta_component ON gereji_job_line_meta(tenant_id, component_id);
CREATE INDEX IF NOT EXISTS idx_gereji_job_line_meta_claim ON gereji_job_line_meta(tenant_id, warranty_claim_id);

ALTER TABLE gereji_offline_sync_queue
  ADD COLUMN IF NOT EXISTS op_type      TEXT,
  ADD COLUMN IF NOT EXISTS job_card_id  UUID,
  ADD COLUMN IF NOT EXISTS asset_id     UUID,
  ADD COLUMN IF NOT EXISTS captured_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS http_status  INT,
  ADD COLUMN IF NOT EXISTS result       JSONB,
  ADD COLUMN IF NOT EXISTS submitted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS resolved_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS resolved_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resolution   TEXT;
ALTER TABLE gereji_offline_sync_queue DROP CONSTRAINT IF EXISTS gereji_offline_sync_queue_status_check;
ALTER TABLE gereji_offline_sync_queue ADD CONSTRAINT gereji_offline_sync_queue_status_check
  CHECK (status IN ('queued','synced','conflict','superseded','discarded','rejected'));
CREATE INDEX IF NOT EXISTS idx_gereji_offline_conflicts ON gereji_offline_sync_queue(tenant_id, status, created_at) WHERE status = 'conflict';

CREATE TABLE IF NOT EXISTS gereji_load_tests (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_id          UUID NOT NULL REFERENCES gereji_assets(id) ON DELETE CASCADE,
  job_card_id       UUID,
  tested_at         TIMESTAMPTZ NOT NULL,
  rated_kw          NUMERIC(10,2) NOT NULL CHECK (rated_kw > 0),
  load_kw           NUMERIC(10,2) NOT NULL CHECK (load_kw >= 0),
  duration_minutes  NUMERIC(8,2) NOT NULL CHECK (duration_minutes > 0),
  fuel_litres       NUMERIC(10,3) CHECK (fuel_litres IS NULL OR fuel_litres >= 0),
  voltage_v         NUMERIC(8,2), frequency_hz NUMERIC(6,2),
  meter_start       NUMERIC(14,2), meter_end NUMERIC(14,2),
  meter_source      TEXT NOT NULL DEFAULT 'controller' CHECK (meter_source IN ('controller','hour_meter','telemetry','manual')),
  result            TEXT NOT NULL CHECK (result IN ('pass','fail')),
  notes             TEXT,
  tested_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (load_kw <= rated_kw * 1.2),
  CHECK (meter_end IS NULL OR meter_start IS NULL OR meter_end >= meter_start)
);
CREATE INDEX IF NOT EXISTS idx_gereji_load_tests_asset ON gereji_load_tests(tenant_id, asset_id, tested_at DESC);

CREATE TABLE IF NOT EXISTS gereji_anga_certifying_staff (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  authorisation_ref  TEXT NOT NULL,
  release_types      TEXT[] NOT NULL CHECK (cardinality(release_types) > 0),
  ata_chapters       TEXT[] NOT NULL DEFAULT '{}',          -- empty = every chapter the organisation is approved for
  valid_from         DATE NOT NULL,
  valid_to           DATE NOT NULL,
  granted_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  revoked_at         TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (valid_to >= valid_from)
);
CREATE INDEX IF NOT EXISTS idx_gereji_anga_cert_staff ON gereji_anga_certifying_staff(tenant_id, user_id);

CREATE TABLE IF NOT EXISTS gereji_anga_component_jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_number      TEXT NOT NULL,
  stock_unit_id   UUID NOT NULL REFERENCES gereji_anga_stock_units(id),
  work_type       TEXT NOT NULL CHECK (work_type IN ('inspection','test','repair','overhaul','modification')),
  work_scope      TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','work_complete','released','scrapped')),
  performed_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  work_completed_at TIMESTAMPTZ,
  opened_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_anga_component_job_no ON gereji_anga_component_jobs(tenant_id, job_number);

CREATE TABLE IF NOT EXISTS gereji_anga_job_findings (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id       UUID NOT NULL REFERENCES gereji_anga_component_jobs(id) ON DELETE CASCADE,
  description  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','rectified','deferred_not_allowed')),
  rectification TEXT,
  raised_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_at    TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every release attempt is kept, refused ones included, with why.
CREATE TABLE IF NOT EXISTS gereji_anga_release_attempts (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id           UUID NOT NULL REFERENCES gereji_anga_component_jobs(id) ON DELETE CASCADE,
  attempted_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  release_type     TEXT NOT NULL,
  outcome          TEXT NOT NULL CHECK (outcome IN ('released','blocked')),
  reasons          JSONB NOT NULL DEFAULT '[]'::jsonb,
  authorisation_ref TEXT,
  certificate_id   UUID REFERENCES gereji_anga_certificates(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['gereji_job_line_meta','gereji_load_tests','gereji_anga_certifying_staff','gereji_anga_component_jobs','gereji_anga_job_findings','gereji_anga_release_attempts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS gereji_anga_release_attempts_append_only ON gereji_anga_release_attempts;
CREATE TRIGGER gereji_anga_release_attempts_append_only BEFORE UPDATE OR DELETE ON gereji_anga_release_attempts
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
DROP TRIGGER IF EXISTS gereji_load_tests_append_only ON gereji_load_tests;
CREATE TRIGGER gereji_load_tests_append_only BEFORE UPDATE OR DELETE ON gereji_load_tests
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
