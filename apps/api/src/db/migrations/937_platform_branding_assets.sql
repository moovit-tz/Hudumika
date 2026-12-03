-- 937: platform app logos out of the global settings row (Uber review,
-- NOW theme 5: no blobs or base64 in hot rows).
--
-- SuperAdmin branding stored every app's logo as a base64 data URI inside
-- tenant_settings (GLOBAL row): ~9 MB of JSON in one TOAST value. Every
-- /branding/app-icon/:id request, every 30 s settings refresh and every
-- settings write decompressed or rewrote all of it. Logos now live one row
-- per app here, as bytes; the settings JSON keeps only the icon URL and a
-- short content hash (logoVersion) the web client uses to cache-bust.
-- PUT /v1/platform/branding writes here (routes/platform.routes.ts).

CREATE TABLE IF NOT EXISTS platform_branding_assets (
  app_id      TEXT PRIMARY KEY CHECK (app_id ~ '^[a-z0-9_-]{1,32}$'),
  mime        TEXT NOT NULL,
  data        BYTEA NOT NULL,
  version     TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Platform-only (served publicly by the API through dbPlatform).
ALTER TABLE platform_branding_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_branding_assets FORCE ROW LEVEL SECURITY;

-- Move the existing base64 logos.
INSERT INTO platform_branding_assets (app_id, mime, data, version)
SELECT e.k,
       coalesce(substring(e.v->>'logo' FROM '^data:([^;,]+)'), 'image/png'),
       decode(split_part(e.v->>'logo', ',', 2), 'base64'),
       left(md5(e.v->>'logo'), 12)
FROM tenant_settings s, jsonb_each(s.settings->'branding'->'apps') AS e(k, v)
WHERE s.tenant_id = '00000000-0000-0000-0000-000000000000'
  AND jsonb_typeof(s.settings->'branding'->'apps') = 'object'
  AND jsonb_typeof(e.v) = 'object'
  AND e.k ~ '^[a-z0-9_-]{1,32}$'
  AND coalesce(e.v->>'logo', '') ~ '^data:[^,]*;base64,'
ON CONFLICT (app_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, version = EXCLUDED.version, updated_at = now();

-- Replace each moved logo in the JSON by its URL + version.
UPDATE tenant_settings s
SET settings = jsonb_set(s.settings, '{branding,apps}', (
      SELECT jsonb_object_agg(e.k, CASE
        WHEN a.app_id IS NOT NULL
          THEN (e.v - 'logo'::text) || jsonb_build_object('logo', '/v1/platform/branding/app-icon/' || e.k, 'logoVersion', a.version)
        ELSE e.v END)
      FROM jsonb_each(s.settings->'branding'->'apps') AS e(k, v)
      LEFT JOIN platform_branding_assets a ON a.app_id = e.k AND coalesce(e.v->>'logo', '') LIKE 'data:%')),
    updated_at = now()
WHERE s.tenant_id = '00000000-0000-0000-0000-000000000000'
  AND jsonb_typeof(s.settings->'branding'->'apps') = 'object'
  AND s.settings->'branding'->'apps' <> '{}'::jsonb;
