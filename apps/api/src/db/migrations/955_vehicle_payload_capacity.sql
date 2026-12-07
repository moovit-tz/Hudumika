-- 955: a vehicle's rated payload, so load utilisation is measured weight ÷ rated capacity.
-- Until now the route planner showed "Cargo weight: Not recorded" next to "0% of capacity",
-- because vehicles carried no capacity at all and an unknown load fell back to 0.
-- NULL = not recorded (utilisation unknown), never 0.
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS payload_capacity_kg NUMERIC(10,1);
ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_payload_capacity_chk;
ALTER TABLE vehicles ADD CONSTRAINT vehicles_payload_capacity_chk CHECK (payload_capacity_kg IS NULL OR payload_capacity_kg > 0);
ALTER TABLE trips DROP CONSTRAINT IF EXISTS trips_cargo_weight_chk;
ALTER TABLE trips ADD CONSTRAINT trips_cargo_weight_chk CHECK (cargo_weight_kg IS NULL OR cargo_weight_kg >= 0) NOT VALID;
