-- 999: Gulax (client 'hudumika-gereji') manages the workspace's shared customers and
-- suppliers, including removing them (user directive 2026-12-09: every Gulax record
-- can be added, edited and removed).
--
-- customers.delete reaches DELETE /v1/customers/:id, which only archives (deleted_at,
-- active=false) and only for SUPER_ADMIN/ADMIN/TENANT_ADMIN. suppliers.* reaches
-- /v1/suppliers (oauthResourceForPath → 'suppliers'); its DELETE only sets the supplier
-- inactive, also admin-only, and PATCH keeps its own role list. A token acts as its own
-- user in its own tenant, so these scopes add no access the user doesn't already have.
INSERT INTO oauth_resource_scopes
  (scope, resource, operation, sensitivity_level, data_domain, description,
   requires_tenant_approval, requires_hudumika_verification)
VALUES
  ('customers.delete', 'customers', 'delete', 'MEDIUM', 'CUSTOMER', 'Archive workspace customers', false, false),
  ('suppliers.read',   'suppliers', 'read',   'MEDIUM', 'CUSTOMER', 'Read workspace suppliers', false, false),
  ('suppliers.write',  'suppliers', 'write',  'MEDIUM', 'CUSTOMER', 'Create and update workspace suppliers', false, false),
  ('suppliers.delete', 'suppliers', 'delete', 'MEDIUM', 'CUSTOMER', 'Deactivate workspace suppliers', false, false)
ON CONFLICT (scope) DO NOTHING;
