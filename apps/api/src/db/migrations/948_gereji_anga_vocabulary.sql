-- 948: ANGA value sets used by the Gereji app, on Hudumika's ANGA tables.
--
-- Gereji's ANGA screens and Hudumika's ANGA routes were built against slightly
-- different vocabularies. Synonyms are translated by the Gereji app (quote
-- 'issued' = 'sent', 'declined' = 'rejected', ownership 'CONSIGNED' =
-- 'CONSIGNMENT'); the values below are genuinely different states that one
-- side had and the other didn't, so the CHECKs now admit both. Nothing is
-- renamed and no row changes.

ALTER TABLE gereji_anga_rfqs DROP CONSTRAINT IF EXISTS gereji_anga_rfqs_source_check;
ALTER TABLE gereji_anga_rfqs ADD CONSTRAINT gereji_anga_rfqs_source_check
  CHECK (source IN ('phone', 'email', 'portal', 'walk_in', 'other', 'whatsapp', 'marketplace'));

ALTER TABLE gereji_anga_rfqs DROP CONSTRAINT IF EXISTS gereji_anga_rfqs_status_check;
ALTER TABLE gereji_anga_rfqs ADD CONSTRAINT gereji_anga_rfqs_status_check
  CHECK (status IN ('new', 'sourcing', 'quoted', 'won', 'lost', 'expired', 'closed', 'cancelled'));

ALTER TABLE gereji_anga_suppliers DROP CONSTRAINT IF EXISTS gereji_anga_suppliers_approval_status_check;
ALTER TABLE gereji_anga_suppliers ADD CONSTRAINT gereji_anga_suppliers_approval_status_check
  CHECK (approval_status IN ('pending', 'approved', 'suspended', 'rejected', 'expired'));

ALTER TABLE gereji_anga_stock_units DROP CONSTRAINT IF EXISTS gereji_anga_stock_units_ownership_check;
ALTER TABLE gereji_anga_stock_units ADD CONSTRAINT gereji_anga_stock_units_ownership_check
  CHECK (ownership IN ('OWNED', 'CONSIGNMENT', 'CUSTOMER_OWNED', 'LOANED_IN', 'POOL'));

ALTER TABLE gereji_anga_stock_units DROP CONSTRAINT IF EXISTS gereji_anga_stock_units_customs_status_check;
ALTER TABLE gereji_anga_stock_units ADD CONSTRAINT gereji_anga_stock_units_customs_status_check
  CHECK (customs_status IN ('DUTY_PAID', 'BONDED', 'FREE_ZONE', 'TEMPORARY_IMPORT', 'IN_TRANSIT', 'EXPORTED', 'DUTY_SUSPENDED_AIRWORTHINESS'));
