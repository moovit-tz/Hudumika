-- 945: Gereji workspace settings on Hudumika.
--
-- The standalone app kept these in companies.meta (SQLite): document
-- prefixes, workshop defaults, notification switches, module toggles and
-- store terms. They move here, one row per tenant. Mail and AI credentials
-- (smtp*, aiKey) are deliberately NOT carried over: Hudumika owns email
-- delivery and AI, so no Gereji row ever holds a secret.
--
-- prefs and branding are validated by the API (gereji-settings in
-- gereji-workshop.routes.ts) before they are written; branding is the
-- permitted workspace customisation (accent, card radius, density) on top of
-- the gold Gereji defaults. The logo stays the tenant's Hudumika logo.

CREATE TABLE IF NOT EXISTS gereji_workspace_settings (
  tenant_id   UUID PRIMARY KEY REFERENCES tenants(id),
  modules     JSONB NOT NULL DEFAULT '{"marketplace": true, "insurance": true, "finance": true, "anga": true}'::jsonb,
  prefs       JSONB NOT NULL DEFAULT '{}'::jsonb,
  branding    JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE gereji_workspace_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE gereji_workspace_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON gereji_workspace_settings;
CREATE POLICY tenant_isolation_policy ON gereji_workspace_settings
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT, INSERT, UPDATE ON gereji_workspace_settings TO hudumika_app;
  END IF;
END $$;
