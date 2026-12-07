-- 954: each SEAL facility records its own IANA timezone.
-- Operational dates (expiry/limit "today", dock schedules, shift handover) are the facility's
-- local day, never the server's or the browser's. Existing facilities get the zone of their
-- jurisdiction (TZ/KE/UG/RW/BI); anything else falls back to Africa/Dar_es_Salaam and can be
-- corrected on the facility profile.
ALTER TABLE seal_compartments ADD COLUMN IF NOT EXISTS timezone TEXT;
UPDATE seal_compartments SET timezone = CASE upper(coalesce(jurisdiction, ''))
    WHEN 'KE' THEN 'Africa/Nairobi' WHEN 'UG' THEN 'Africa/Kampala' WHEN 'RW' THEN 'Africa/Kigali'
    WHEN 'BI' THEN 'Africa/Bujumbura' ELSE 'Africa/Dar_es_Salaam' END
  WHERE timezone IS NULL;
ALTER TABLE seal_compartments ALTER COLUMN timezone SET DEFAULT 'Africa/Dar_es_Salaam';
ALTER TABLE seal_compartments ALTER COLUMN timezone SET NOT NULL;
-- Postgres itself must know the zone, or "now() at time zone" fails at query time.
-- (Tried by conversion: pg_timezone_names rereads the zone database per call and is far too slow.)
CREATE OR REPLACE FUNCTION seal_valid_timezone(tz text) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
BEGIN
  PERFORM now() AT TIME ZONE tz;
  RETURN tz = 'UTC' OR tz ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+){1,2}$';
EXCEPTION WHEN others THEN RETURN false;
END $$;
ALTER TABLE seal_compartments DROP CONSTRAINT IF EXISTS seal_compartments_timezone_chk;
ALTER TABLE seal_compartments ADD CONSTRAINT seal_compartments_timezone_chk CHECK (seal_valid_timezone(timezone));
