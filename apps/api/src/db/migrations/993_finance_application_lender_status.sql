-- 993: the lender of record may move a financed application's status (funded / reopened after a failed payout /
-- closed when paid off). Without this, the "parties" policy's WITH CHECK (origin only) refuses the lender's
-- status change and the payout fails with 42501.
--
-- Scope is deliberately narrow:
--   * the UPDATE policy admits only a tenant that is the provider on an agreement for that application;
--   * a guard trigger refuses any change by a non-dealer to anything except status and updated_at, and only to the
--     statuses a lender legitimately drives.

DROP POLICY IF EXISTS lender_status ON gereji_finance_applications;
CREATE POLICY lender_status ON gereji_finance_applications FOR UPDATE
  USING (EXISTS (SELECT 1 FROM gereji_finance_agreements g WHERE g.application_id = gereji_finance_applications.id
                 AND g.provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid))
  WITH CHECK (EXISTS (SELECT 1 FROM gereji_finance_agreements g WHERE g.application_id = gereji_finance_applications.id
                 AND g.provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid));

CREATE OR REPLACE FUNCTION gereji_finance_application_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE me uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
BEGIN
  IF me IS NULL OR me = OLD.origin_tenant_id THEN RETURN NEW; END IF;   -- the dealer (or a platform job) is unrestricted
  IF (to_jsonb(NEW) - 'status' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at') THEN
    RAISE EXCEPTION 'A lender may only change the status of a financed application' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('funded', 'submitted', 'closed') THEN
    RAISE EXCEPTION 'A lender may not set an application to %', NEW.status USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS gereji_finance_application_guard ON gereji_finance_applications;
CREATE TRIGGER gereji_finance_application_guard BEFORE UPDATE ON gereji_finance_applications
  FOR EACH ROW EXECUTE FUNCTION gereji_finance_application_guard();
