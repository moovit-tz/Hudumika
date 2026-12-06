-- 950: Gereji parts diagrams — drafts, applicability, assemblies, revision use.
--
-- 943 stored diagrams as immediately-published rows with one part per
-- region. The editor needs:
--   * a draft revision that can be edited and previewed, then published; the
--     previous published revision is archived, never deleted, because
--     completed work may cite it (gereji_diagram_revision_uses);
--   * applicability: which catalogue models / years / serial ranges a
--     diagram is drawn for. A generic diagram (is_generic) applies to none
--     and its regions never assert fitment;
--   * an assembly per region holding several component parts with
--     quantities (gereji_diagram_hotspot_parts), plus a child diagram;
--   * artwork as sanitised SVG or an uploaded raster image, with its rights
--     and source stated (no default rights claim).

ALTER TABLE gereji_diagrams DROP CONSTRAINT IF EXISTS gereji_diagrams_asset_class_check;
ALTER TABLE gereji_diagrams ADD CONSTRAINT gereji_diagrams_asset_class_check CHECK (asset_class IN (
  'car', 'motorcycle', 'commercial', 'trailer', 'tractor', 'implement', 'plant', 'boat', 'yacht', 'aircraft', 'generator', 'engine', 'component'));
ALTER TABLE gereji_diagrams ALTER COLUMN status SET DEFAULT 'draft';
ALTER TABLE gereji_diagrams ALTER COLUMN published_at DROP DEFAULT;
ALTER TABLE gereji_diagrams ALTER COLUMN rights_label DROP DEFAULT;
ALTER TABLE gereji_diagrams
  ADD COLUMN IF NOT EXISTS artwork_kind       TEXT NOT NULL DEFAULT 'svg' CHECK (artwork_kind IN ('svg', 'image')),
  ADD COLUMN IF NOT EXISTS artwork_url        TEXT,
  ADD COLUMN IF NOT EXISTS artwork_width      INT,
  ADD COLUMN IF NOT EXISTS artwork_height     INT,
  ADD COLUMN IF NOT EXISTS rights_source      TEXT,
  ADD COLUMN IF NOT EXISTS applies_to         JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS parent_diagram_code TEXT,
  ADD COLUMN IF NOT EXISTS notes              TEXT,
  ADD COLUMN IF NOT EXISTS created_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS published_by       UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_diagram_code_revision ON gereji_diagrams (tenant_id, lower(code), revision);
-- One live draft and one published revision per diagram code.
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_diagram_one_draft ON gereji_diagrams (tenant_id, lower(code)) WHERE status = 'draft';
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_diagram_one_published ON gereji_diagrams (tenant_id, lower(code)) WHERE status = 'published';

ALTER TABLE gereji_diagram_hotspots
  ADD COLUMN IF NOT EXISTS z_order        INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS child_diagram_code TEXT,
  ADD COLUMN IF NOT EXISTS notes          TEXT;
ALTER TABLE gereji_diagram_hotspots ALTER COLUMN fitment_confirmed SET DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_gereji_hotspots_diagram ON gereji_diagram_hotspots (tenant_id, diagram_id, revision);

CREATE TABLE IF NOT EXISTS gereji_diagram_hotspot_parts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  hotspot_id  UUID NOT NULL REFERENCES gereji_diagram_hotspots(id) ON DELETE CASCADE,
  part_id     UUID NOT NULL REFERENCES gereji_parts_catalog(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'component' CHECK (role IN ('assembly', 'component', 'consumable', 'fastener')),
  quantity    NUMERIC(10,3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  position    TEXT,
  sort_order  INT NOT NULL DEFAULT 0,
  UNIQUE (hotspot_id, part_id, position)
);
CREATE INDEX IF NOT EXISTS idx_gereji_hotspot_parts ON gereji_diagram_hotspot_parts (tenant_id, hotspot_id);

-- Which revision a job, estimate or quote was worked from (so it is never lost).
CREATE TABLE IF NOT EXISTS gereji_diagram_revision_uses (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  diagram_id  UUID NOT NULL REFERENCES gereji_diagrams(id),
  hotspot_id  UUID REFERENCES gereji_diagram_hotspots(id) ON DELETE SET NULL,
  part_id     UUID REFERENCES gereji_parts_catalog(id) ON DELETE SET NULL,
  used_for    TEXT NOT NULL CHECK (used_for IN ('estimate', 'job_card', 'reservation', 'calculation', 'order')),
  reference_id TEXT NOT NULL,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_diagram_uses ON gereji_diagram_revision_uses (tenant_id, diagram_id);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['gereji_diagram_hotspot_parts', 'gereji_diagram_revision_uses'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation_policy ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO hudumika_app', t);
    END IF;
  END LOOP;
END $$;
