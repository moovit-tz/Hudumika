-- 1015: finish 1014 — trigger functions named after Gereji, and a stored entity type.
-- Triggers point at functions by OID, so renaming keeps every trigger wired up.
ALTER FUNCTION public.sync_gereji_anga_customer_party() RENAME TO sync_gulax_anga_customer_party;
ALTER FUNCTION public.sync_gereji_anga_supplier_party() RENAME TO sync_gulax_anga_supplier_party;
ALTER FUNCTION public.gereji_append_only() RENAME TO gulax_append_only;
ALTER FUNCTION public.gereji_finance_application_guard() RENAME TO gulax_finance_application_guard;
-- The code now names service-reminder notifications 'gulax_service_reminder'.
UPDATE notifications SET entity_type = 'gulax_service_reminder' WHERE entity_type = 'gereji_service_reminder';
