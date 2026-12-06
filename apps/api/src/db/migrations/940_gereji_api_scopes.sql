-- 940: Gereji as one app on Hudumika's API.
--
-- The standalone Gereji app (gereji/gereji-app) no longer has its own
-- database: every read and write goes to /v1/gereji/... with the signed-in
-- user's Ondi access token (client 'hudumika-gereji', migration 667).
-- oauthResourceForPath() maps /v1/gereji to the 'gereji' resource;
-- middleware/auth.ts then requires a row here for the request's operation,
-- so every operation the routes use gets one (a missing row is a silent,
-- permanent 403, as migration 742 found for four other resources).
--
-- The tenant's 'gereji' entitlement still applies on every route
-- (requireEntitlement('gereji')), and RLS/withTenant are unchanged: a token
-- only ever acts as its own user in its own tenant.
INSERT INTO oauth_resource_scopes
  (scope, resource, operation, sensitivity_level, data_domain, description,
   requires_tenant_approval, requires_hudumika_verification)
VALUES
  ('gereji.read',   'gereji', 'read',   'MEDIUM', 'CUSTOMER', 'Read Gereji workshop records (vehicles, job cards, estimates, insurance, parts)', false, false),
  ('gereji.write',  'gereji', 'write',  'MEDIUM', 'CUSTOMER', 'Create and update Gereji workshop records', false, false),
  ('gereji.delete', 'gereji', 'delete', 'MEDIUM', 'CUSTOMER', 'Delete Gereji workshop records', false, false),
  ('gereji.export', 'gereji', 'export', 'MEDIUM', 'CUSTOMER', 'Export and download Gereji reports', false, false)
ON CONFLICT (scope) DO NOTHING;
