-- The insurance marketplace offers shop stock, business interruption and hired equipment cover,
-- but the cover-line check still listed only the earlier ten, so publishing those products failed.
ALTER TABLE gulax_ins_products DROP CONSTRAINT IF EXISTS gulax_ins_products_line_check;
ALTER TABLE gulax_ins_products ADD CONSTRAINT gulax_ins_products_line_check CHECK (line IN (
  'motor', 'plant', 'marine', 'aviation', 'goods_in_transit', 'garage_premises', 'tools_equipment',
  'garage_liability', 'customer_custody', 'shop_stock', 'business_interruption', 'hired_equipment', 'other'));
