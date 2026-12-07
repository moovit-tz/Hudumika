-- 957: last-mile dispatch execution (HuduFreight).
--
-- A trip had one origin and one destination as text; the route planner put its waypoints into
-- trips.notes. This adds what running a delivery day needs:
--   trip_stops               one delivery (or pickup) OBLIGATION each, with its promised window,
--                            instructions, handling, proof-of-delivery requirement and measured load.
--                            trip_id NULL = in the unassigned queue.
--   trip_stop_attempts       every attempt (append-only). At most ONE successful delivery per
--                            obligation, enforced by a partial unique index, so a reattempt after a
--                            failure can never record a second success.
--   trip_itinerary_revisions what the driver is meant to follow: an immutable snapshot, published
--                            explicitly by a dispatcher. Editing the plan never changes a published one.
--   driver_itinerary_links   per-revision link sent to the driver (token stored hashed), with the
--                            evidence the system actually has: send result, first/last open, acknowledgement.
--   dispatch_settings        the stated assumptions behind every estimated ETA (speed, road factor,
--                            service minutes), per workspace; nothing estimated is hidden.

BEGIN;

ALTER TABLE trips
  ADD COLUMN IF NOT EXISTS depot_latitude NUMERIC(9,6),
  ADD COLUMN IF NOT EXISTS depot_longitude NUMERIC(9,6),
  ADD COLUMN IF NOT EXISTS plan_version INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS published_revision INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS trip_stops (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trip_id         UUID REFERENCES trips(id) ON DELETE SET NULL,
  sequence        INT,
  kind            TEXT NOT NULL DEFAULT 'drop' CHECK (kind IN ('pickup','drop')),
  customer_id     UUID REFERENCES customers(id) ON DELETE SET NULL,
  contact_name    TEXT,
  contact_phone   TEXT,
  address         TEXT NOT NULL CHECK (length(trim(address)) > 0),
  latitude        NUMERIC(9,6),
  longitude       NUMERIC(9,6),
  window_start    TIMESTAMPTZ,
  window_end      TIMESTAMPTZ,
  instructions    TEXT,
  handling        TEXT[] NOT NULL DEFAULT '{}',
  pod_required    TEXT NOT NULL DEFAULT 'none' CHECK (pod_required IN ('none','signature','photo','signature_and_photo')),
  parcels         INT CHECK (parcels IS NULL OR parcels >= 0),
  weight_kg       NUMERIC(10,1) CHECK (weight_kg IS NULL OR weight_kg >= 0),
  reference       TEXT,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','arrived','delivered','failed','returned','cancelled')),
  eta_at          TIMESTAMPTZ,
  eta_computed_at TIMESTAMPTZ,
  arrived_at      TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (window_end IS NULL OR window_start IS NULL OR window_end > window_start),
  CHECK ((trip_id IS NULL) = (sequence IS NULL)),
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);
-- One position per run; deferrable so a reorder can swap positions inside one transaction.
ALTER TABLE trip_stops DROP CONSTRAINT IF EXISTS trip_stops_seq_unique;
ALTER TABLE trip_stops ADD CONSTRAINT trip_stops_seq_unique UNIQUE (trip_id, sequence) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX IF NOT EXISTS idx_trip_stops_trip ON trip_stops(tenant_id, trip_id, sequence);
CREATE INDEX IF NOT EXISTS idx_trip_stops_queue ON trip_stops(tenant_id, status) WHERE trip_id IS NULL OR status = 'failed';

CREATE TABLE IF NOT EXISTS trip_stop_attempts (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  stop_id          UUID NOT NULL REFERENCES trip_stops(id) ON DELETE CASCADE,
  trip_id          UUID REFERENCES trips(id) ON DELETE SET NULL,
  attempt_no       INT NOT NULL,
  outcome          TEXT NOT NULL CHECK (outcome IN ('delivered','failed')),
  failure_reason   TEXT CHECK (failure_reason IS NULL OR failure_reason IN ('recipient_absent','refused','address_not_found','access_denied','damaged','closed','other')),
  notes            TEXT,
  received_by_name TEXT,
  evidence_url     TEXT,
  recorded_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  via_driver_link  UUID,
  itinerary_revision INT,
  recorded_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (stop_id, attempt_no),
  CHECK (outcome = 'delivered' OR failure_reason IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_trip_stop_one_delivery ON trip_stop_attempts(stop_id) WHERE outcome = 'delivered';

CREATE TABLE IF NOT EXISTS trip_itinerary_revisions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trip_id       UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  revision      INT NOT NULL,
  plan_version  INT NOT NULL,
  snapshot      JSONB NOT NULL,
  reason        TEXT,
  published_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  published_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (trip_id, revision)
);

CREATE TABLE IF NOT EXISTS driver_itinerary_links (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trip_id          UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  driver_id        UUID REFERENCES drivers(id) ON DELETE SET NULL,
  revision         INT NOT NULL,
  token_hash       TEXT NOT NULL UNIQUE,
  channel          TEXT NOT NULL CHECK (channel IN ('sms','none')),
  send_status      TEXT NOT NULL DEFAULT 'pending' CHECK (send_status IN ('pending','sent','failed','not_sent')),
  send_error       TEXT,
  sms_message_id   UUID,
  send_attempts    INT NOT NULL DEFAULT 0,
  first_opened_at  TIMESTAMPTZ,
  last_opened_at   TIMESTAMPTZ,
  acknowledged_at  TIMESTAMPTZ,
  expires_at       TIMESTAMPTZ NOT NULL,
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_driver_links_trip ON driver_itinerary_links(tenant_id, trip_id, revision DESC);

CREATE TABLE IF NOT EXISTS dispatch_settings (
  tenant_id            UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  average_speed_kmh    NUMERIC(5,1) NOT NULL DEFAULT 35 CHECK (average_speed_kmh BETWEEN 5 AND 120),
  road_factor          NUMERIC(4,2) NOT NULL DEFAULT 1.30 CHECK (road_factor BETWEEN 1 AND 3),
  service_minutes      INT NOT NULL DEFAULT 10 CHECK (service_minutes BETWEEN 0 AND 240),
  fuel_litres_per_100km NUMERIC(5,1) CHECK (fuel_litres_per_100km IS NULL OR fuel_litres_per_100km > 0),
  fuel_price_per_litre NUMERIC(12,2) CHECK (fuel_price_per_litre IS NULL OR fuel_price_per_litre > 0),
  currency             CHAR(3),
  updated_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['trip_stops','trip_stop_attempts','trip_itinerary_revisions','driver_itinerary_links','dispatch_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS trip_stop_attempts_append_only ON trip_stop_attempts;
CREATE TRIGGER trip_stop_attempts_append_only BEFORE UPDATE OR DELETE ON trip_stop_attempts
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
DROP TRIGGER IF EXISTS trip_itinerary_revisions_append_only ON trip_itinerary_revisions;
CREATE TRIGGER trip_itinerary_revisions_append_only BEFORE UPDATE OR DELETE ON trip_itinerary_revisions
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();

COMMIT;
