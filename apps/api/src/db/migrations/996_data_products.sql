-- 996 — SuperAdmin data control plane and commercial data products (Gereji brief §8).
--
-- Three separately authorised activities, each with its own staff permissions
-- (packages/types/src/staff.ts):
--   monitoring       aggregates only; tenant names only within the viewer's customer scope
--   investigation    identifiable records, purpose + case reference, masked by default
--   commercial       governed datasets → products → versions → entitlements
--
-- Tables below are platform-only (RLS enabled and forced, no tenant policy: only
-- the audited dbPlatform role reads them) except three a tenant sees its own rows of:
--   data_participation   the tenant's own consent to commercial use of its data
--   data_entitlements    products the tenant (as buyer) is entitled to
--   data_usage           the buyer's own metered usage
--
-- Nothing here weakens RLS on operational tables: products are computed by the
-- platform role into derived, suppressed aggregates; buyers read only those.

-- ── Tenant consent (the tenant decides; staff cannot opt a tenant in) ───────
CREATE TABLE IF NOT EXISTS data_participation (
  tenant_id        UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  commercial       TEXT NOT NULL DEFAULT 'opted_out' CHECK (commercial IN ('opted_in', 'opted_out')),
  consent_version  TEXT NOT NULL,
  decided_by       UUID NOT NULL REFERENCES users(id),
  decided_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Contractual terms recorded by the platform (data.govern): exclusions, and explicit
-- rights for restricted sources (insurance/finance portfolios). Never implies consent.
CREATE TABLE IF NOT EXISTS data_participation_terms (
  tenant_id          UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  contract_ref       TEXT,
  excluded_sources   TEXT[] NOT NULL DEFAULT '{}',
  restricted_rights  TEXT[] NOT NULL DEFAULT '{}',
  notes              TEXT,
  recorded_by        UUID NOT NULL REFERENCES users(id),
  recorded_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── Field inventory and classification ──────────────────────────────────────
-- Unclassified fields default to 'unreviewed' (internal review): not usable
-- commercially or exportable until someone with data.govern decides.
CREATE TABLE IF NOT EXISTS data_field_catalog (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_table         TEXT NOT NULL,
  column_name          TEXT NOT NULL,
  data_type            TEXT,
  owner_app            TEXT NOT NULL,
  description          TEXT,
  classification       TEXT NOT NULL DEFAULT 'unreviewed'
                         CHECK (classification IN ('unreviewed', 'public', 'internal', 'confidential', 'personal', 'sensitive')),
  authorized_uses      TEXT[] NOT NULL DEFAULT '{operations}',
  commercial_eligible  BOOLEAN NOT NULL DEFAULT false,
  export_eligible      BOOLEAN NOT NULL DEFAULT false,
  retention_days       INTEGER,
  notes                TEXT,
  reviewed_by          UUID REFERENCES users(id),
  reviewed_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_table, column_name),
  -- Personal and sensitive fields can never feed a commercial product.
  CONSTRAINT data_field_personal_not_commercial CHECK (NOT (commercial_eligible AND classification IN ('personal', 'sensitive', 'unreviewed')))
);

-- ── Suppression and limits policy (single row, versioned by audit) ──────────
CREATE TABLE IF NOT EXISTS data_policy (
  id                         INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  min_tenants                INTEGER NOT NULL DEFAULT 3  CHECK (min_tenants >= 2),
  min_records                INTEGER NOT NULL DEFAULT 10 CHECK (min_records >= 1),
  dominance_pct              NUMERIC(5,2) NOT NULL DEFAULT 60 CHECK (dominance_pct > 0 AND dominance_pct <= 100),
  restricted_min_tenants     INTEGER NOT NULL DEFAULT 5  CHECK (restricted_min_tenants >= 2),
  rare_value_min_tenants     INTEGER NOT NULL DEFAULT 3  CHECK (rare_value_min_tenants >= 1),
  max_preview_rows           INTEGER NOT NULL DEFAULT 200,
  max_export_rows            INTEGER NOT NULL DEFAULT 50000,
  max_period_months          INTEGER NOT NULL DEFAULT 36,
  export_expiry_days         INTEGER NOT NULL DEFAULT 30,
  investigation_hours        INTEGER NOT NULL DEFAULT 4,
  identifiable_export_needs_approval BOOLEAN NOT NULL DEFAULT true,
  derived_retention_days     INTEGER NOT NULL DEFAULT 400,
  updated_by                 UUID REFERENCES users(id),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO data_policy (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ── Dataset definitions (versioned) and extraction runs ────────────────────
CREATE TABLE IF NOT EXISTS data_dataset_definitions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  def_key       TEXT NOT NULL,
  version       INTEGER NOT NULL,
  name          TEXT NOT NULL,
  source        TEXT NOT NULL,
  purpose       TEXT NOT NULL CHECK (purpose IN ('commercial', 'operational')),
  measures      TEXT[] NOT NULL,
  dimensions    TEXT[] NOT NULL DEFAULT '{}',
  grain         TEXT NOT NULL DEFAULT 'month' CHECK (grain IN ('month', 'quarter', 'year')),
  period_from   DATE NOT NULL,
  period_to     DATE NOT NULL,
  filters       JSONB NOT NULL DEFAULT '{}',
  schedule      TEXT NOT NULL DEFAULT 'none' CHECK (schedule IN ('none', 'weekly', 'monthly')),
  lineage       JSONB NOT NULL DEFAULT '[]',
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_by    UUID NOT NULL REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  next_run_at   TIMESTAMPTZ,
  UNIQUE (def_key, version),
  CHECK (period_to >= period_from)
);

CREATE TABLE IF NOT EXISTS data_extract_runs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  definition_id    UUID NOT NULL REFERENCES data_dataset_definitions(id),
  kind             TEXT NOT NULL CHECK (kind IN ('extract', 'refresh', 'check')),
  status           TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  requested_by     UUID REFERENCES users(id),
  purpose          TEXT NOT NULL,
  policy_snapshot  JSONB,
  row_count        INTEGER,
  suppressed_cells INTEGER,
  quality          JSONB,
  lineage          JSONB,
  result           JSONB,
  error            TEXT,
  queued_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,
  expires_at       TIMESTAMPTZ,
  purged_at        TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_data_runs_queue ON data_extract_runs(status, queued_at) WHERE status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS idx_data_runs_def ON data_extract_runs(definition_id, queued_at DESC);

-- ── Products, versions, lifecycle events ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS data_products (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_key        TEXT NOT NULL UNIQUE,
  name               TEXT NOT NULL,
  source             TEXT NOT NULL,
  restricted         BOOLEAN NOT NULL DEFAULT false,
  audience           TEXT NOT NULL,
  question           TEXT NOT NULL,
  methodology        TEXT NOT NULL,
  limitations        TEXT NOT NULL,
  permitted_use      TEXT NOT NULL,
  refresh_cadence    TEXT NOT NULL,
  delivery_formats   TEXT[] NOT NULL DEFAULT '{dashboard,download,api}',
  price_usd          NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (price_usd >= 0),
  pricing_note       TEXT,
  status             TEXT NOT NULL DEFAULT 'proposed'
                       CHECK (status IN ('proposed', 'rights_approved', 'defined', 'checked', 'in_review', 'published', 'withdrawn', 'revoked')),
  rights             JSONB NOT NULL DEFAULT '{}',
  definition_id      UUID REFERENCES data_dataset_definitions(id),
  check_run_id       UUID REFERENCES data_extract_runs(id),
  checks             JSONB,
  proposed_by        UUID NOT NULL REFERENCES users(id),
  rights_approved_by UUID REFERENCES users(id),
  submitted_by       UUID REFERENCES users(id),
  approved_by        UUID REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS data_product_versions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id       UUID NOT NULL REFERENCES data_products(id),
  version          INTEGER NOT NULL,
  definition_id    UUID NOT NULL REFERENCES data_dataset_definitions(id),
  run_id           UUID NOT NULL REFERENCES data_extract_runs(id),
  result           JSONB,
  row_count        INTEGER NOT NULL,
  coverage         JSONB NOT NULL,
  methodology      JSONB NOT NULL,
  sample           JSONB NOT NULL DEFAULT '[]',
  status           TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'superseded', 'withdrawn', 'revoked')),
  published_by     UUID NOT NULL REFERENCES users(id),
  approved_by      UUID NOT NULL REFERENCES users(id),
  published_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  retain_until     TIMESTAMPTZ NOT NULL,
  purged_at        TIMESTAMPTZ,
  UNIQUE (product_id, version)
);

CREATE TABLE IF NOT EXISTS data_product_events (
  id          BIGSERIAL PRIMARY KEY,
  product_id  UUID NOT NULL REFERENCES data_products(id),
  version_id  UUID REFERENCES data_product_versions(id),
  actor_id    UUID REFERENCES users(id),
  action      TEXT NOT NULL,
  note        TEXT,
  detail      JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_data_product_events ON data_product_events(product_id, created_at);

-- ── Buyer entitlements and metering ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS data_entitlements (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id            UUID NOT NULL REFERENCES data_products(id),
  version_id            UUID NOT NULL REFERENCES data_product_versions(id),
  detail                TEXT NOT NULL DEFAULT 'standard' CHECK (detail IN ('summary', 'standard')),
  delivery              TEXT[] NOT NULL DEFAULT '{dashboard,download,api}',
  starts_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at            TIMESTAMPTZ NOT NULL,
  status                TEXT NOT NULL CHECK (status IN ('pending_payment', 'active', 'revoked')),
  price_usd             NUMERIC(12,2) NOT NULL DEFAULT 0,
  invoice_id            UUID REFERENCES subscription_invoices(id),
  complimentary_reason  TEXT,
  renewed_from          UUID REFERENCES data_entitlements(id),
  granted_by            UUID NOT NULL REFERENCES users(id),
  revoked_by            UUID REFERENCES users(id),
  revoked_at            TIMESTAMPTZ,
  revoke_reason         TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at > starts_at),
  CHECK (price_usd > 0 OR complimentary_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_data_entitlements_buyer ON data_entitlements(buyer_tenant_id, product_id);

CREATE TABLE IF NOT EXISTS data_usage (
  id               BIGSERIAL PRIMARY KEY,
  entitlement_id   UUID NOT NULL REFERENCES data_entitlements(id),
  buyer_tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id       UUID NOT NULL REFERENCES data_products(id),
  version_id       UUID NOT NULL REFERENCES data_product_versions(id),
  user_id          UUID REFERENCES users(id),
  channel          TEXT NOT NULL CHECK (channel IN ('dashboard', 'download', 'api')),
  rows             INTEGER NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_data_usage_ent ON data_usage(entitlement_id, created_at);

-- ── Identifiable investigations and exports ─────────────────────────────────
CREATE TABLE IF NOT EXISTS data_investigations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id    UUID NOT NULL REFERENCES users(id),
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  purpose     TEXT NOT NULL,
  case_ref    TEXT NOT NULL,
  subjects    TEXT[] NOT NULL,
  opened_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  closed_at   TIMESTAMPTZ,
  close_note  TEXT
);

CREATE TABLE IF NOT EXISTS data_access_log (
  id                BIGSERIAL PRIMARY KEY,
  investigation_id  UUID REFERENCES data_investigations(id),
  actor_id          UUID NOT NULL REFERENCES users(id),
  tenant_id         UUID REFERENCES tenants(id),
  subject           TEXT NOT NULL,
  record_count      INTEGER NOT NULL,
  unmasked_fields   TEXT[] NOT NULL DEFAULT '{}',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS data_exports (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind              TEXT NOT NULL CHECK (kind IN ('dataset', 'identifiable')),
  purpose           TEXT NOT NULL,
  case_ref          TEXT,
  scope             JSONB NOT NULL,
  requested_by      UUID NOT NULL REFERENCES users(id),
  approval_required BOOLEAN NOT NULL,
  approved_by       UUID REFERENCES users(id),
  decided_at        TIMESTAMPTZ,
  decision_note     TEXT,
  status            TEXT NOT NULL CHECK (status IN ('pending_approval', 'ready', 'denied', 'revoked')),
  run_id            UUID REFERENCES data_extract_runs(id),
  investigation_id  UUID REFERENCES data_investigations(id),
  row_count         INTEGER,
  payload           JSONB,
  expires_at        TIMESTAMPTZ NOT NULL,
  revoked_by        UUID REFERENCES users(id),
  revoked_at        TIMESTAMPTZ,
  purged_at         TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Whoever approves is never the requester.
  CHECK (approved_by IS NULL OR approved_by <> requested_by)
);

CREATE TABLE IF NOT EXISTS data_export_access (
  id          BIGSERIAL PRIMARY KEY,
  export_id   UUID NOT NULL REFERENCES data_exports(id),
  actor_id    UUID NOT NULL REFERENCES users(id),
  action      TEXT NOT NULL,
  ip_address  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── Append-only audit tables ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION data_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['data_product_events', 'data_usage', 'data_access_log', 'data_export_access'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION data_append_only()', t || '_append_only', t);
  END LOOP;
END $$;

-- ── RLS ─────────────────────────────────────────────────────────────────────
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['data_participation', 'data_participation_terms', 'data_field_catalog', 'data_policy', 'data_dataset_definitions',
    'data_extract_runs', 'data_products', 'data_product_versions', 'data_product_events', 'data_entitlements', 'data_usage',
    'data_investigations', 'data_access_log', 'data_exports', 'data_export_access'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- A tenant reads and sets only its own consent.
DROP POLICY IF EXISTS data_participation_tenant ON data_participation;
CREATE POLICY data_participation_tenant ON data_participation
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- A buyer reads only its own entitlements and usage; writes go through the platform role.
DROP POLICY IF EXISTS data_entitlements_buyer ON data_entitlements;
CREATE POLICY data_entitlements_buyer ON data_entitlements FOR SELECT
  USING (buyer_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS data_usage_buyer ON data_usage;
CREATE POLICY data_usage_buyer ON data_usage FOR SELECT
  USING (buyer_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- ── Billing: a data-product purchase is its own invoice kind ────────────────
-- Additive: the CHECK only gains a value. The dunning ladder skips this kind
-- (jobs/subscription-billing.job.ts): an unpaid purchase simply never activates
-- the entitlement; it must not block the buyer's workspace.
ALTER TABLE subscription_invoices DROP CONSTRAINT IF EXISTS subscription_invoices_kind_valid;
ALTER TABLE subscription_invoices ADD CONSTRAINT subscription_invoices_kind_valid CHECK (kind IN ('period', 'proration', 'data_product'));
