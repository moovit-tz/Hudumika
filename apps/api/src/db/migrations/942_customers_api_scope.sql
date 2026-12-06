-- 942: Ondi app access to /v1/customers (oauthResourceForPath → 'customers').
--
-- Gereji's customers are Hudumika's FinOps customers (finance_industry_work
-- and finance_vehicle_records both reference customers(id)), so the
-- standalone app lists and creates them through the real customer routes
-- rather than a copy. Only read and write are registered: middleware/auth.ts
-- refuses any operation without a row, so DELETE /v1/customers/:id and the
-- statement PDF (an 'export') stay closed to Ondi tokens. Each route's own
-- requireRole still applies to the user the token acts as.
INSERT INTO oauth_resource_scopes
  (scope, resource, operation, sensitivity_level, data_domain, description,
   requires_tenant_approval, requires_hudumika_verification)
VALUES
  ('customers.read',  'customers', 'read',  'MEDIUM', 'CUSTOMER', 'Read workspace customers', false, false),
  ('customers.write', 'customers', 'write', 'MEDIUM', 'CUSTOMER', 'Create and update workspace customers', false, false)
ON CONFLICT (scope) DO NOTHING;
