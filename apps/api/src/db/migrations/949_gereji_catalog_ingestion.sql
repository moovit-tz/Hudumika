-- 949: Gereji catalogue ingestion — preview, idempotent apply, rollback,
-- source identity and honest provenance.
--
-- 943 created the reference catalogue (models, parts, fitment, media) with an
-- import that only inserted new rows. A real catalogue feed needs:
--   * every record keyed by its source and the source's own id, so a rerun
--     updates what changed instead of duplicating or silently skipping;
--   * a preview batch (validated rows, counts, row errors) before anything
--     is written, and a per-row change log so an applied batch can be undone;
--   * licence, source URL and effective date on the batch and each record;
--   * no unearned claims: 943 defaulted every image to "depicts the exact
--     item" and every record's licence to "Internal / Permitted". Those
--     defaults are removed; an import must say what it knows.
-- The reference catalogue is what a manufacturer or supplier says exists and
-- fits. What the workshop stocks stays in Hudumika products/inventory;
-- product_id links a catalogue part to the product it is sold as.

-- Sources ------------------------------------------------------------------
ALTER TABLE gereji_catalog_imports
  ADD COLUMN IF NOT EXISTS kind            TEXT NOT NULL DEFAULT 'parts' CHECK (kind IN ('models', 'parts', 'fitment', 'images')),
  ADD COLUMN IF NOT EXISTS source_url      TEXT,
  ADD COLUMN IF NOT EXISTS license_url     TEXT,
  ADD COLUMN IF NOT EXISTS effective_date  DATE,
  ADD COLUMN IF NOT EXISTS mapping         JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS staged_rows     JSONB,
  ADD COLUMN IF NOT EXISTS row_errors      JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS rows_rejected   INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rows_unchanged  INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS applied_at      TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rolled_back_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rolled_back_by  UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE gereji_catalog_imports ALTER COLUMN status SET DEFAULT 'preview';
ALTER TABLE gereji_catalog_imports ALTER COLUMN territory DROP DEFAULT;

-- Models ---------------------------------------------------------------------
ALTER TABLE gereji_model_catalog
  ADD COLUMN IF NOT EXISTS source_record_id TEXT,
  ADD COLUMN IF NOT EXISTS source_url       TEXT,
  ADD COLUMN IF NOT EXISTS body_type        TEXT,
  ADD COLUMN IF NOT EXISTS import_batch_id  UUID REFERENCES gereji_catalog_imports(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS content_hash     TEXT,
  ADD COLUMN IF NOT EXISTS revision         INT NOT NULL DEFAULT 1;
ALTER TABLE gereji_model_catalog ALTER COLUMN source_license DROP DEFAULT;
ALTER TABLE gereji_model_catalog ALTER COLUMN source_name DROP DEFAULT;
ALTER TABLE gereji_model_catalog ALTER COLUMN market DROP DEFAULT;
ALTER TABLE gereji_model_catalog ALTER COLUMN source_territory DROP DEFAULT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_model_source_record
  ON gereji_model_catalog (tenant_id, source_name, source_record_id) WHERE source_record_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gereji_model_lookup ON gereji_model_catalog (tenant_id, asset_class, lower(make), lower(model));

-- Parts ----------------------------------------------------------------------
ALTER TABLE gereji_parts_catalog
  ADD COLUMN IF NOT EXISTS brand            TEXT,
  ADD COLUMN IF NOT EXISTS source_name      TEXT,
  ADD COLUMN IF NOT EXISTS source_record_id TEXT,
  ADD COLUMN IF NOT EXISTS source_url       TEXT,
  ADD COLUMN IF NOT EXISTS supersedes_pn    TEXT,
  ADD COLUMN IF NOT EXISTS kit_components   JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS product_id       TEXT REFERENCES products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS content_hash     TEXT,
  ADD COLUMN IF NOT EXISTS revision         INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS effective_date   DATE;
ALTER TABLE gereji_parts_catalog ALTER COLUMN provenance_tier SET DEFAULT 'unverified';
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_parts_source_record
  ON gereji_parts_catalog (tenant_id, source_name, source_record_id) WHERE source_record_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gereji_parts_pn ON gereji_parts_catalog (tenant_id, lower(oem_pn));
CREATE INDEX IF NOT EXISTS idx_gereji_parts_sku ON gereji_parts_catalog (tenant_id, lower(sku));

-- Fitment: one row per part × model × constraints; evidence is required by the API.
ALTER TABLE gereji_part_fitment
  ADD COLUMN IF NOT EXISTS fits            BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS evidence_source TEXT,
  ADD COLUMN IF NOT EXISTS import_batch_id UUID REFERENCES gereji_catalog_imports(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_fitment_key ON gereji_part_fitment
  (tenant_id, part_id, model_catalog_id, coalesce(engine_code, ''), coalesce(year_from, 0), coalesce(year_to, 0), coalesce(serial_from, ''), coalesce(serial_to, ''));

-- Media: no assumed exactness or rights.
ALTER TABLE gereji_media_assets
  ADD COLUMN IF NOT EXISTS source_url      TEXT,
  ADD COLUMN IF NOT EXISTS license_url     TEXT,
  ADD COLUMN IF NOT EXISTS width           INT,
  ADD COLUMN IF NOT EXISTS height          INT,
  ADD COLUMN IF NOT EXISTS import_batch_id UUID REFERENCES gereji_catalog_imports(id) ON DELETE SET NULL;
ALTER TABLE gereji_media_assets ALTER COLUMN depicts_exact_item SET DEFAULT false;
ALTER TABLE gereji_media_assets ALTER COLUMN rights DROP DEFAULT;
ALTER TABLE gereji_media_assets ALTER COLUMN source DROP DEFAULT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_media_entity_url ON gereji_media_assets (tenant_id, entity_type, entity_id, url);

-- Change log: what an applied batch did, so it can be undone ------------------
CREATE TABLE IF NOT EXISTS gereji_catalog_import_changes (
  id          BIGSERIAL PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  batch_id    UUID NOT NULL REFERENCES gereji_catalog_imports(id) ON DELETE CASCADE,
  entity      TEXT NOT NULL CHECK (entity IN ('model', 'part', 'fitment', 'media')),
  entity_id   UUID NOT NULL,
  action      TEXT NOT NULL CHECK (action IN ('insert', 'update')),
  before      JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_catalog_changes_batch ON gereji_catalog_import_changes (tenant_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_gereji_catalog_changes_entity ON gereji_catalog_import_changes (tenant_id, entity, entity_id, id);

ALTER TABLE gereji_catalog_import_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE gereji_catalog_import_changes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON gereji_catalog_import_changes;
CREATE POLICY tenant_isolation_policy ON gereji_catalog_import_changes
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON gereji_catalog_import_changes TO hudumika_app;
    GRANT USAGE, SELECT ON SEQUENCE gereji_catalog_import_changes_id_seq TO hudumika_app;
  END IF;
END $$;
