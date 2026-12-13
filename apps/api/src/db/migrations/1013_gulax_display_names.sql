-- 1013: the product is Gulax (formerly Gereji). Rename the text people still see that
-- earlier code and seeds wrote with the old name. Display text only: identifiers that
-- other systems key on (app id 'gereji', scopes gereji.*, gereji_* tables, product
-- channels) are unchanged here. Issued invoices' notes and posted ledger entries keep
-- their original wording: they are financial records.

-- Default stock place the store creates for a workspace with no inventory set-up.
UPDATE inventory_warehouses w SET code = 'GULAX'
 WHERE w.code = 'GEREJI'
   AND NOT EXISTS (SELECT 1 FROM inventory_warehouses x WHERE x.tenant_id = w.tenant_id AND x.code = 'GULAX');
UPDATE inventory_warehouses SET name = 'Gulax store' WHERE name = 'Gereji store';
UPDATE inventory_locations  SET name = 'Gulax counter' WHERE name = 'Gereji counter';

-- Attribution on the starter parts diagrams.
UPDATE gereji_diagrams SET rights_label = replace(rights_label, 'Hudumika Gereji', 'Hudumika Gulax')
 WHERE rights_label LIKE '%Hudumika Gereji%';

-- Plan feature list and the Ondi consent screen.
UPDATE packages SET features = replace(features::text, 'Gereji workshop management', 'Gulax workshop management')::jsonb
 WHERE features::text LIKE '%Gereji workshop management%';
UPDATE oauth_resource_scopes SET description = replace(description, 'Gereji', 'Gulax')
 WHERE description LIKE '%Gereji%';
