-- 965: Two more inventory location types, both never pickable by the Gereji paths:
--   transit     stock dispatched to another branch and not yet received (gereji_stock_transfers)
--   quarantine  stock held back, e.g. a recalled batch (gereji_recalls)
ALTER TABLE inventory_locations DROP CONSTRAINT IF EXISTS inventory_locations_location_type_check;
ALTER TABLE inventory_locations ADD CONSTRAINT inventory_locations_location_type_check
  CHECK (location_type IN ('bin','shelf','floor','staging','transit','quarantine'));
