-- Gulax: a workshop can withdraw a warranty claim it lodged by mistake, before the
-- supplier decides. The claim is kept (status 'withdrawn'), never deleted.
ALTER TABLE gereji_warranty_claims DROP CONSTRAINT IF EXISTS gereji_warranty_claims_status_check;
ALTER TABLE gereji_warranty_claims ADD CONSTRAINT gereji_warranty_claims_status_check
  CHECK (status IN ('submitted','under_review','approved','partially_approved','rejected','settled','withdrawn'));
