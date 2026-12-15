-- 1041: Spreadsheet imports into Gulax lists (store products, hire equipment, services, vehicles).
-- The Gulax web app reads the CSV/Excel file, checks each row and writes it through that list's own
-- create/update endpoints, so every row gets the same rules as one added by hand. This table is the
-- record of each import: who ran it, what it did per row, and enough of the previous values to undo it.
--   items: [{ id, action: 'created' | 'updated', key, label, before? }]
--   results of an undo are kept in undo_items the same way.
CREATE TABLE IF NOT EXISTS gulax_list_imports (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('products', 'equipment', 'services', 'vehicles')),
  file_name     TEXT NOT NULL,
  sheet_name    TEXT,
  on_match      TEXT NOT NULL DEFAULT 'update' CHECK (on_match IN ('update', 'skip')),
  status        TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'undoing', 'undone', 'partly_undone')),
  rows_total    INTEGER NOT NULL DEFAULT 0 CHECK (rows_total >= 0),
  rows_created  INTEGER NOT NULL DEFAULT 0 CHECK (rows_created >= 0),
  rows_updated  INTEGER NOT NULL DEFAULT 0 CHECK (rows_updated >= 0),
  rows_skipped  INTEGER NOT NULL DEFAULT 0 CHECK (rows_skipped >= 0),
  rows_failed   INTEGER NOT NULL DEFAULT 0 CHECK (rows_failed >= 0),
  items         JSONB NOT NULL DEFAULT '[]'::jsonb,
  failures      JSONB NOT NULL DEFAULT '[]'::jsonb,
  undo_items    JSONB,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  undo_started_at TIMESTAMPTZ,
  undone_at     TIMESTAMPTZ,
  undone_by     UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_gulax_list_imports_kind ON gulax_list_imports (tenant_id, kind, created_at DESC);

ALTER TABLE gulax_list_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_list_imports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON gulax_list_imports;
CREATE POLICY tenant_isolation ON gulax_list_imports
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
