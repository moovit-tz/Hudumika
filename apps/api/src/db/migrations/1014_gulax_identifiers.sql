-- 1014: Gereji → Gulax, the identifiers (the display text was migration 1013).
-- One cutover, matched by the code change that ships with it:
--   * every gereji_* table, and its constraints, indexes, sequences, triggers, policies,
--     types and the cost-guard function, is renamed gulax_* (foreign keys, RLS policies
--     and triggers follow a rename by OID, so isolation and integrity are unchanged);
--   * the app / entitlement id 'gereji' (and 'gereji.<feature>') becomes 'gulax' in the
--     live configuration that grants access;
--   * the Ondi scopes gereji.* become gulax.* (consents and dev credentials too; the API
--     still accepts gereji.* on tokens issued before this, see ondi-oauth-access.ts);
--   * product channels gereji_store / gereji_parts become gulax_store / gulax_parts;
--   * the data-products catalogue points at the new table names.
-- History is not rewritten: audit trails (zentra_*, staff_audit_log), domain events, API
-- usage history, sent SMS and _migrations keep what was true when they were written.
-- Already-applied migration files keep their names (the runner tracks file names).

-- ── Tables and everything named after them ────────────────────────────────
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname LIKE 'gereji\_%' LOOP
    EXECUTE format('ALTER TABLE public.%I RENAME TO %I', r.relname, 'gulax_' || substr(r.relname, 8));
  END LOOP;

  FOR r IN SELECT con.conname, cls.relname AS tbl FROM pg_constraint con
           JOIN pg_class cls ON cls.oid = con.conrelid JOIN pg_namespace n ON n.oid = cls.relnamespace
           WHERE n.nspname = 'public' AND con.conname LIKE '%gereji%' LOOP
    EXECUTE format('ALTER TABLE public.%I RENAME CONSTRAINT %I TO %I', r.tbl, r.conname, replace(r.conname, 'gereji', 'gulax'));
  END LOOP;

  -- Indexes left over (constraint-backed ones were renamed with their constraint).
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind = 'i' AND c.relname LIKE '%gereji%' LOOP
    EXECUTE format('ALTER INDEX public.%I RENAME TO %I', r.relname, replace(r.relname, 'gereji', 'gulax'));
  END LOOP;

  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind = 'S' AND c.relname LIKE '%gereji%' LOOP
    EXECUTE format('ALTER SEQUENCE public.%I RENAME TO %I', r.relname, replace(r.relname, 'gereji', 'gulax'));
  END LOOP;

  FOR r IN SELECT t.tgname, c.relname AS tbl FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND NOT t.tgisinternal AND t.tgname LIKE '%gereji%' LOOP
    EXECUTE format('ALTER TRIGGER %I ON public.%I RENAME TO %I', r.tgname, r.tbl, replace(r.tgname, 'gereji', 'gulax'));
  END LOOP;

  FOR r IN SELECT policyname, tablename FROM pg_policies WHERE schemaname = 'public' AND policyname LIKE '%gereji%' LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I RENAME TO %I', r.policyname, r.tablename, replace(r.policyname, 'gereji', 'gulax'));
  END LOOP;

  FOR r IN SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
           WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd', 'c') AND t.typname LIKE '%gereji%'
             AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.reltype = t.oid) LOOP
    EXECUTE format('ALTER TYPE public.%I RENAME TO %I', r.typname, replace(r.typname, 'gereji', 'gulax'));
  END LOOP;
END $$;

-- The append-only guard on asset costs: same trigger, function renamed, message updated.
ALTER FUNCTION public.gereji_asset_cost_guard() RENAME TO gulax_asset_cost_guard;
CREATE OR REPLACE FUNCTION public.gulax_asset_cost_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'gulax_asset_costs rows are voided, never deleted' USING ERRCODE = 'P0001'; END IF;
  IF OLD.voided_at IS NOT NULL THEN RAISE EXCEPTION 'cost already voided' USING ERRCODE = 'P0001'; END IF;
  IF (NEW.amount, NEW.category, NEW.currency, NEW.fx_rate, NEW.cost_date, NEW.asset_id)
     IS DISTINCT FROM (OLD.amount, OLD.category, OLD.currency, OLD.fx_rate, OLD.cost_date, OLD.asset_id)
     OR NEW.voided_at IS NULL OR coalesce(trim(NEW.void_reason), '') = '' THEN
    RAISE EXCEPTION 'a cost can only be voided with a reason' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $function$;

-- ── App / entitlement id ──────────────────────────────────────────────────
UPDATE app_status SET app_id = 'gulax' WHERE app_id = 'gereji';
UPDATE industry_app_capabilities SET app_id = 'gulax' WHERE app_id = 'gereji';
UPDATE package_features SET feature_key = 'gulax' || substr(feature_key, 7)
 WHERE (feature_key = 'gereji' OR feature_key LIKE 'gereji.%')
   AND NOT EXISTS (SELECT 1 FROM package_features p2 WHERE p2.package_code = package_features.package_code AND p2.feature_key = 'gulax' || substr(package_features.feature_key, 7));
DELETE FROM package_features WHERE feature_key = 'gereji' OR feature_key LIKE 'gereji.%';
UPDATE tenant_settings
   SET settings = jsonb_set(settings #- '{enabled-apps,gereji}', '{enabled-apps,gulax}', settings #> '{enabled-apps,gereji}')
 WHERE settings #> '{enabled-apps,gereji}' IS NOT NULL;
UPDATE notifications SET app = 'gulax' WHERE app = 'gereji';
-- Usage counters: fold any gulax row into the renamed one, then rename.
UPDATE tenant_app_usage_counters u SET count = u.count + coalesce((
         SELECT x.count FROM tenant_app_usage_counters x WHERE x.tenant_id = u.tenant_id AND x.period = u.period
            AND x.app_id = 'gulax' || substr(u.app_id, 7)), 0)
 WHERE u.app_id = 'gereji' OR u.app_id LIKE 'gereji.%';
DELETE FROM tenant_app_usage_counters x
 WHERE (x.app_id = 'gulax' OR x.app_id LIKE 'gulax.%')
   AND EXISTS (SELECT 1 FROM tenant_app_usage_counters u WHERE u.tenant_id = x.tenant_id AND u.period = x.period AND u.app_id = 'gereji' || substr(x.app_id, 6));
UPDATE tenant_app_usage_counters SET app_id = 'gulax' || substr(app_id, 7) WHERE app_id = 'gereji' OR app_id LIKE 'gereji.%';
-- Saved automations that notify "the Gulax app".
UPDATE workflow_studio_apps SET nodes = replace(nodes::text, '"app": "gereji"', '"app": "gulax"')::jsonb
 WHERE nodes::text LIKE '%"app": "gereji"%';

-- ── Ondi scopes ───────────────────────────────────────────────────────────
UPDATE oauth_resource_scopes SET scope = 'gulax' || substr(scope, 7), resource = 'gulax'
 WHERE scope LIKE 'gereji.%' AND NOT EXISTS (SELECT 1 FROM oauth_resource_scopes o2 WHERE o2.scope = 'gulax' || substr(oauth_resource_scopes.scope, 7));
UPDATE oauth_resource_scopes SET resource = 'gulax' WHERE resource = 'gereji';
UPDATE ondi_oauth_consents SET scopes = replace(scopes::text, '"gereji.', '"gulax.')::jsonb WHERE scopes::text LIKE '%"gereji.%';
UPDATE dev_credentials SET scopes = replace(scopes::text, '"gereji.', '"gulax.')::jsonb WHERE scopes::text LIKE '%"gereji.%';

-- ── Product channels ──────────────────────────────────────────────────────
UPDATE products SET channels = replace(replace(channels::text, '"gereji_store"', '"gulax_store"'), '"gereji_parts"', '"gulax_parts"')::jsonb
 WHERE channels::text ~ 'gereji_(store|parts)';

-- ── Data products catalogue (points at tables and apps by name) ───────────
UPDATE data_field_catalog SET source_table = replace(source_table, 'gereji_', 'gulax_') WHERE source_table LIKE '%gereji\_%';
UPDATE data_field_catalog SET owner_app = 'gulax' WHERE owner_app = 'gereji';
UPDATE data_dataset_definitions SET lineage = replace(lineage::text, 'gereji_', 'gulax_')::jsonb WHERE lineage::text LIKE '%gereji\_%';
UPDATE data_products SET rights = replace(rights::text, 'gereji_', 'gulax_')::jsonb WHERE rights::text LIKE '%gereji\_%';
UPDATE data_product_versions SET methodology = replace(methodology::text, 'gereji_', 'gulax_')::jsonb WHERE methodology::text LIKE '%gereji\_%';
