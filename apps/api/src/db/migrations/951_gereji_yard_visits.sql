-- 951: Gereji yard, parking, wash and visits — rebuilt on Hudumika records.
--
-- 943 created yard/visit/wash tables keyed by a free-text branch ("Dar Main"
-- by default), with fees the client computed and nothing ever invoiced. They
-- are empty; this replaces them (the DO block refuses if any row exists).
--
-- Now:
--   * spaces belong to a real branch (locations) and say what fits;
--   * parking tariffs are dated per branch; the fee is computed by the server
--     from the visit's own movement log (gereji-yard.routes.ts);
--   * a visit links the customer, vehicle (finance_vehicle_records) and job
--     card, logs every move, key hand-over, photo and hold, and settles into
--     ONE FinOps invoice whose lines trace back to parking, washes and the job;
--   * a space can't hold two vehicles or two overlapping reservations, and a
--     wash lane can't take overlapping bookings — enforced by the database
--     (unique index / exclusion constraints), not by a read-then-write check;
--   * prepaid wash packages are redeemed at most once per booking.

DO $$ BEGIN
  IF (SELECT count(*) FROM gereji_visits) + (SELECT count(*) FROM gereji_yard_spaces) + (SELECT count(*) FROM gereji_wash_bookings) + (SELECT count(*) FROM gereji_visit_movements) > 0 THEN
    RAISE EXCEPTION '951: the 943 yard tables hold data; migrate it before replacing them';
  END IF;
END $$;
DROP TABLE IF EXISTS gereji_wash_bookings, gereji_visit_movements, gereji_visits, gereji_yard_spaces CASCADE;

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE gereji_yard_spaces (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id     UUID NOT NULL REFERENCES locations(id),
  zone          TEXT NOT NULL,
  code          TEXT NOT NULL,
  space_type    TEXT NOT NULL CHECK (space_type IN ('parking', 'wash_lane', 'reception', 'inspection', 'workshop_bay', 'secure_storage', 'collection')),
  size_class    TEXT NOT NULL DEFAULT 'large' CHECK (size_class IN ('small', 'medium', 'large', 'heavy')),
  max_length_m  NUMERIC(5,2),
  active        BOOLEAN NOT NULL DEFAULT true,
  blocked_reason TEXT,
  plan_x        NUMERIC(6,2), plan_y NUMERIC(6,2), plan_w NUMERIC(6,2), plan_h NUMERIC(6,2),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_gereji_yard_space_code ON gereji_yard_spaces (tenant_id, branch_id, lower(code));

CREATE TABLE gereji_parking_tariffs (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id             UUID NOT NULL REFERENCES locations(id),
  name                  TEXT NOT NULL,
  currency              CHAR(3) NOT NULL,
  grace_minutes         INT NOT NULL CHECK (grace_minutes >= 0),
  hourly_rate           NUMERIC(14,2) NOT NULL CHECK (hourly_rate >= 0),
  daily_cap             NUMERIC(14,2) CHECK (daily_cap IS NULL OR daily_cap >= 0),
  overnight_fee         NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (overnight_fee >= 0),
  overnight_cutoff      TIME NOT NULL DEFAULT '22:00',
  lost_ticket_fee       NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (lost_ticket_fee >= 0),
  charge_during_service BOOLEAN NOT NULL DEFAULT false,
  effective_from        DATE NOT NULL,
  effective_to          DATE,
  created_by            UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE INDEX idx_gereji_tariffs_branch ON gereji_parking_tariffs (tenant_id, branch_id, effective_from DESC);

CREATE TABLE gereji_visits (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  visit_number    TEXT NOT NULL,
  branch_id       UUID NOT NULL REFERENCES locations(id),
  customer_id     UUID REFERENCES customers(id),
  vehicle_id      UUID REFERENCES finance_vehicle_records(id),
  registration    TEXT NOT NULL,
  size_class      TEXT NOT NULL DEFAULT 'medium' CHECK (size_class IN ('small', 'medium', 'large', 'heavy')),
  driver_name     TEXT,
  driver_phone    TEXT,
  arrival_type    TEXT NOT NULL CHECK (arrival_type IN ('booking', 'walk_in', 'tow', 'fleet_requisition')),
  booking_ref     TEXT,
  job_card_id     UUID REFERENCES finance_job_cards(id),
  status          TEXT NOT NULL DEFAULT 'expected' CHECK (status IN ('expected', 'on_site', 'ready_collection', 'collected', 'cancelled')),
  current_space_id UUID REFERENCES gereji_yard_spaces(id),
  next_action     TEXT,
  expected_at     TIMESTAMPTZ,
  arrived_at      TIMESTAMPTZ,
  collected_at    TIMESTAMPTZ,
  collected_by_name TEXT,
  tariff_id       UUID REFERENCES gereji_parking_tariffs(id),
  keys_holder     TEXT,
  handover_acknowledged BOOLEAN NOT NULL DEFAULT false,
  parking_waived  BOOLEAN NOT NULL DEFAULT false,
  waiver_reason   TEXT,
  waived_by       UUID REFERENCES users(id),
  lost_ticket     BOOLEAN NOT NULL DEFAULT false,
  invoice_id      UUID REFERENCES sales_invoices(id),
  request_key     TEXT,
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, visit_number)
);
CREATE UNIQUE INDEX uq_gereji_visit_request_key ON gereji_visits (tenant_id, request_key) WHERE request_key IS NOT NULL;
-- One vehicle per space.
CREATE UNIQUE INDEX uq_gereji_visit_space_occupied ON gereji_visits (tenant_id, current_space_id)
  WHERE current_space_id IS NOT NULL AND status IN ('on_site', 'ready_collection');
-- One open visit per vehicle registration per branch.
CREATE UNIQUE INDEX uq_gereji_visit_open_reg ON gereji_visits (tenant_id, branch_id, upper(regexp_replace(registration, '\s', '', 'g')))
  WHERE status IN ('expected', 'on_site', 'ready_collection');
CREATE INDEX idx_gereji_visits_branch ON gereji_visits (tenant_id, branch_id, status, created_at DESC);

CREATE TABLE gereji_visit_movements (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  visit_id      UUID NOT NULL REFERENCES gereji_visits(id) ON DELETE CASCADE,
  from_space_id UUID REFERENCES gereji_yard_spaces(id),
  to_space_id   UUID REFERENCES gereji_yard_spaces(id),
  moved_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  moved_by      UUID REFERENCES users(id),
  notes         TEXT
);
CREATE INDEX idx_gereji_visit_movements ON gereji_visit_movements (tenant_id, visit_id, moved_at);

CREATE TABLE gereji_visit_keys (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  visit_id    UUID NOT NULL REFERENCES gereji_visits(id) ON DELETE CASCADE,
  action      TEXT NOT NULL CHECK (action IN ('received', 'transferred', 'returned_to_owner')),
  holder      TEXT NOT NULL,
  key_tag     TEXT,
  note        TEXT,
  recorded_by UUID REFERENCES users(id),
  at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE gereji_visit_photos (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  visit_id  UUID NOT NULL REFERENCES gereji_visits(id) ON DELETE CASCADE,
  stage     TEXT NOT NULL CHECK (stage IN ('arrival', 'condition', 'before_wash', 'after_wash', 'collection')),
  url       TEXT NOT NULL,
  note      TEXT,
  taken_by  UUID REFERENCES users(id),
  at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE gereji_visit_holds (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  visit_id   UUID NOT NULL REFERENCES gereji_visits(id) ON DELETE CASCADE,
  reason     TEXT NOT NULL,
  placed_by  UUID REFERENCES users(id),
  placed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  cleared_by UUID REFERENCES users(id),
  cleared_at TIMESTAMPTZ,
  clear_note TEXT
);

CREATE TABLE gereji_space_reservations (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  space_id     UUID NOT NULL REFERENCES gereji_yard_spaces(id),
  visit_id     UUID REFERENCES gereji_visits(id) ON DELETE SET NULL,
  registration TEXT NOT NULL,
  period       TSTZRANGE NOT NULL,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  created_by   UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  EXCLUDE USING gist (space_id WITH =, period WITH &&) WHERE (status = 'active')
);

CREATE TABLE gereji_wash_services (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id        UUID REFERENCES locations(id),
  name             TEXT NOT NULL,
  size_class       TEXT NOT NULL CHECK (size_class IN ('small', 'medium', 'large', 'heavy')),
  duration_minutes INT NOT NULL CHECK (duration_minutes BETWEEN 5 AND 600),
  price            NUMERIC(14,2) NOT NULL CHECK (price >= 0),
  currency         CHAR(3) NOT NULL,
  active           BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE gereji_wash_packages (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id   UUID NOT NULL REFERENCES customers(id),
  service_id    UUID REFERENCES gereji_wash_services(id),
  name          TEXT NOT NULL,
  total_washes  INT NOT NULL CHECK (total_washes > 0),
  price         NUMERIC(14,2) NOT NULL CHECK (price >= 0),
  currency      CHAR(3) NOT NULL,
  invoice_id    UUID REFERENCES sales_invoices(id),
  sold_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'exhausted', 'expired', 'cancelled')),
  created_by    UUID REFERENCES users(id)
);

CREATE TABLE gereji_wash_bookings (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id      UUID NOT NULL REFERENCES locations(id),
  lane_space_id  UUID NOT NULL REFERENCES gereji_yard_spaces(id),
  service_id     UUID NOT NULL REFERENCES gereji_wash_services(id),
  visit_id       UUID REFERENCES gereji_visits(id) ON DELETE SET NULL,
  customer_id    UUID REFERENCES customers(id),
  registration   TEXT NOT NULL,
  slot           TSTZRANGE NOT NULL,
  price          NUMERIC(14,2) NOT NULL CHECK (price >= 0),
  currency       CHAR(3) NOT NULL,
  deposit_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  status         TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'in_progress', 'completed', 'cancelled', 'no_show')),
  invoice_id     UUID REFERENCES sales_invoices(id),
  request_key    TEXT,
  created_by     UUID REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  EXCLUDE USING gist (lane_space_id WITH =, slot WITH &&) WHERE (status IN ('booked', 'in_progress'))
);
CREATE UNIQUE INDEX uq_gereji_wash_request_key ON gereji_wash_bookings (tenant_id, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX idx_gereji_wash_day ON gereji_wash_bookings (tenant_id, branch_id, lower(slot));

CREATE TABLE gereji_wash_redemptions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  package_id  UUID NOT NULL REFERENCES gereji_wash_packages(id),
  booking_id  UUID NOT NULL UNIQUE REFERENCES gereji_wash_bookings(id),
  redeemed_by UUID REFERENCES users(id),
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['gereji_yard_spaces', 'gereji_parking_tariffs', 'gereji_visits', 'gereji_visit_movements', 'gereji_visit_keys',
    'gereji_visit_photos', 'gereji_visit_holds', 'gereji_space_reservations', 'gereji_wash_services', 'gereji_wash_packages',
    'gereji_wash_bookings', 'gereji_wash_redemptions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation_policy ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO hudumika_app', t);
    END IF;
  END LOOP;
END $$;
