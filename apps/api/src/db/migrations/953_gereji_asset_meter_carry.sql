-- 953: keep "use since acquisition" true across a replaced or reset meter.
-- When a meter is replaced, the old meter's run (final reading − start) is added to
-- meter_carried and the new meter becomes the start. Use = meter_carried + current − acquired.
ALTER TABLE gereji_assets ADD COLUMN IF NOT EXISTS meter_carried NUMERIC(14,2) NOT NULL DEFAULT 0
  CHECK (meter_carried >= 0);
