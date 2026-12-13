-- Gulax: a reserved hire contract's dates, notes or customer can be corrected before it
-- goes out. Each correction is logged as an 'amended' event with what changed.
ALTER TABLE gereji_hire_events DROP CONSTRAINT IF EXISTS gereji_hire_events_kind_check;
ALTER TABLE gereji_hire_events ADD CONSTRAINT gereji_hire_events_kind_check
  CHECK (kind IN ('reserved','extended','amended','deposit_received','out','returned','damage_assessed','invoiced','deposit_applied','deposit_refunded','cancelled'));
