-- 938: workspace logos out of hot rows (Uber review, NOW theme 5, continued
-- from 937 for the platform's own logos).
--
-- A workspace's company logos were stored as base64 data URIs in two places
-- read on almost every request: tenant_settings.settings.company (logoUrl,
-- logoUrlDark, logoVerticalLight, logoVerticalDark) and tenants.logo_url,
-- which ~25 queries select (agency directory, sign pages, emails, identity…).
-- Each logo now lives once here, as bytes; both places keep a short URL,
-- /v1/public/tenant-logo/<tenant>/<slot>?v=<version>, served by
-- routes/tenant-logo.routes.ts. PUT /v1/settings writes here from now on.

CREATE TABLE IF NOT EXISTS tenant_logo_assets (
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  slot        TEXT NOT NULL CHECK (slot IN ('logoUrl', 'logoUrlDark', 'logoVerticalLight', 'logoVerticalDark')),
  mime        TEXT NOT NULL,
  data        BYTEA NOT NULL,
  version     TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, slot)
);

ALTER TABLE tenant_logo_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_logo_assets FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'tenant_isolation_policy' AND polrelid = 'tenant_logo_assets'::regclass) THEN
    CREATE POLICY tenant_isolation_policy ON tenant_logo_assets
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
  END IF;
END $$;

-- 1. Logos inside each workspace's company settings.
INSERT INTO tenant_logo_assets (tenant_id, slot, mime, data, version)
SELECT s.tenant_id, slot.k,
       coalesce(substring(s.settings->'company'->>slot.k FROM '^data:([^;,]+)'), 'image/png'),
       decode(split_part(s.settings->'company'->>slot.k, ',', 2), 'base64'),
       left(md5(s.settings->'company'->>slot.k), 12)
FROM tenant_settings s
JOIN tenants t ON t.id = s.tenant_id
CROSS JOIN (VALUES ('logoUrl'), ('logoUrlDark'), ('logoVerticalLight'), ('logoVerticalDark')) AS slot(k)
WHERE jsonb_typeof(s.settings->'company') = 'object'
  AND coalesce(s.settings->'company'->>slot.k, '') ~ '^data:[^,]*;base64,'
ON CONFLICT (tenant_id, slot) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, version = EXCLUDED.version, updated_at = now();

UPDATE tenant_settings s
SET settings = jsonb_set(s.settings, '{company}', (
      SELECT jsonb_object_agg(e.k, CASE
        WHEN a.slot IS NOT NULL
          THEN to_jsonb('/v1/public/tenant-logo/' || s.tenant_id || '/' || e.k || '?v=' || a.version)
        ELSE e.v END)
      FROM jsonb_each(s.settings->'company') AS e(k, v)
      LEFT JOIN tenant_logo_assets a
        ON a.tenant_id = s.tenant_id AND a.slot = e.k AND coalesce(e.v #>> '{}', '') LIKE 'data:%')),
    updated_at = now()
WHERE jsonb_typeof(s.settings->'company') = 'object'
  AND s.settings->'company' <> '{}'::jsonb
  AND EXISTS (SELECT 1 FROM tenant_logo_assets a WHERE a.tenant_id = s.tenant_id);

-- 2. tenants.logo_url: an inline logo the settings didn't hold becomes the
--    workspace's logoUrl asset; every inline one becomes that asset's URL.
INSERT INTO tenant_logo_assets (tenant_id, slot, mime, data, version)
SELECT t.id, 'logoUrl',
       coalesce(substring(t.logo_url FROM '^data:([^;,]+)'), 'image/png'),
       decode(split_part(t.logo_url, ',', 2), 'base64'),
       left(md5(t.logo_url), 12)
FROM tenants t
WHERE coalesce(t.logo_url, '') ~ '^data:[^,]*;base64,'
ON CONFLICT (tenant_id, slot) DO NOTHING;

UPDATE tenants t
SET logo_url = '/v1/public/tenant-logo/' || t.id || '/logoUrl?v=' || a.version,
    updated_at = now()
FROM tenant_logo_assets a
WHERE a.tenant_id = t.id AND a.slot = 'logoUrl'
  AND coalesce(t.logo_url, '') LIKE 'data:%';
