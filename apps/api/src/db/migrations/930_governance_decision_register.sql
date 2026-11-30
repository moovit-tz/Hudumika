-- Migration 930: ComplyOS Governance — authority matrix, decision register,
-- deviations and policy-change log.
--
-- One register for every decision that needed approval anywhere in the group:
-- purchases and tenders, bills and payments, petty cash, payroll, hiring, role
-- and access grants, policy changes, and decisions raised in ComplyOS for
-- departments with no native workflow (marketing, legal, investment, board…).
--
-- Ownership stays where it already is. Legal entities are tenant_entities (641,
-- the shared org model Ondi's entity-scoped roles already use); departments are
-- hr_departments; the source record (PO, RFQ, bill, withdrawal…) stays in its
-- own app and is referenced by (source_app, source_type, source_id), never
-- copied. Only the facts the conformance check used are snapshotted in
-- gov_decisions.facts, so a later edit to the source can't silently change why
-- a decision was judged the way it was.
--
-- Centralized vs distributed decision making is expressed by the authority
-- rules: a rule with scope_entity_id NULL is group-wide; a rule scoped to an
-- entity (optionally its children) or a department is local. A group rule
-- marked reserved cannot be relaxed by a local one (enforced in
-- governance-authority.service.ts).
--
-- Rollback: drop the gov_* tables and trigger function, drop the added columns.

-- ── Org dimensions ─────────────────────────────────────────────────────────
ALTER TABLE tenant_entities ADD COLUMN IF NOT EXISTS region TEXT;
ALTER TABLE hr_departments ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES tenant_entities(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_hr_departments_entity ON hr_departments (tenant_id, entity_id) WHERE entity_id IS NOT NULL;

-- ── Authority matrix (delegation of authority), versioned ──────────────────
CREATE TABLE IF NOT EXISTS gov_authority_rules (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rule_code         VARCHAR(40) NOT NULL,
  version           INTEGER NOT NULL DEFAULT 1,
  name              TEXT NOT NULL,
  decision_type     VARCHAR(40) NOT NULL,
  scope_entity_id   UUID REFERENCES tenant_entities(id) ON DELETE CASCADE,
  include_children  BOOLEAN NOT NULL DEFAULT true,
  department_id     UUID REFERENCES hr_departments(id) ON DELETE CASCADE,
  min_amount        NUMERIC(18,2),
  max_amount        NUMERIC(18,2),
  currency          VARCHAR(5) NOT NULL DEFAULT 'TZS',
  -- [{ "label": "Finance director", "roles": ["ADMIN"], "permission": "governance.approve", "user_ids": [], "count": 1, "scope": "entity"|"group" }]
  approvers         JSONB NOT NULL DEFAULT '[]'::jsonb,
  distinct_people   BOOLEAN NOT NULL DEFAULT true,
  reserved          BOOLEAN NOT NULL DEFAULT false,
  -- { "tender": { "min_quotes": 3, "lowest_or_reason": true, "respect_deadline": true }, "split_window_days": 30 }
  process           JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes             TEXT,
  status            VARCHAR(20) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_approval', 'active', 'retired')),
  effective_from    DATE,
  effective_to      DATE,
  created_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  activated_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  activated_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT gov_rules_amounts_valid CHECK (min_amount IS NULL OR max_amount IS NULL OR max_amount >= min_amount),
  CONSTRAINT gov_rules_dates_valid CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from),
  UNIQUE (tenant_id, rule_code, version)
);
CREATE INDEX IF NOT EXISTS idx_gov_rules_lookup ON gov_authority_rules (tenant_id, decision_type, status);

-- ── Decision register ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS gov_decisions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  decision_number   VARCHAR(30) NOT NULL,
  decision_type     VARCHAR(40) NOT NULL,
  source_app        VARCHAR(40) NOT NULL,
  source_type       VARCHAR(60) NOT NULL,
  source_id         VARCHAR(100) NOT NULL,
  source_ref        VARCHAR(120),
  entity_id         UUID REFERENCES tenant_entities(id) ON DELETE SET NULL,
  site_id           UUID REFERENCES tenant_sites(id) ON DELETE SET NULL,
  department_id     UUID REFERENCES hr_departments(id) ON DELETE SET NULL,
  title             TEXT NOT NULL,
  description       TEXT,
  justification     TEXT,
  amount            NUMERIC(18,2),
  currency          VARCHAR(5),
  counterparty_type VARCHAR(30),
  counterparty_id   VARCHAR(100),
  counterparty_name TEXT,
  requester_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  rule_id           UUID REFERENCES gov_authority_rules(id) ON DELETE SET NULL,
  rule_code         VARCHAR(40),
  rule_version      INTEGER,
  status            VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'cancelled')),
  conformance       VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (conformance IN ('followed', 'deviated', 'pending', 'unverified', 'not_governed')),
  facts             JSONB NOT NULL DEFAULT '{}'::jsonb,
  attachments       JSONB NOT NULL DEFAULT '[]'::jsonb,
  reconstructed     BOOLEAN NOT NULL DEFAULT false,
  requested_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at        TIMESTAMPTZ,
  executed_at       TIMESTAMPTZ,
  evaluated_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_app, source_type, source_id),
  UNIQUE (tenant_id, decision_number)
);
CREATE INDEX IF NOT EXISTS idx_gov_decisions_filter ON gov_decisions (tenant_id, conformance, decision_type, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_gov_decisions_entity ON gov_decisions (tenant_id, entity_id, department_id);
CREATE INDEX IF NOT EXISTS idx_gov_decisions_counterparty ON gov_decisions (tenant_id, counterparty_id, requested_at DESC);

CREATE TABLE IF NOT EXISTS gov_decision_approvals (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  decision_id      UUID NOT NULL REFERENCES gov_decisions(id) ON DELETE CASCADE,
  user_id          UUID REFERENCES users(id) ON DELETE SET NULL,
  user_name        TEXT,
  role_at_time     VARCHAR(40),
  step_label       TEXT,
  decision         VARCHAR(20) NOT NULL CHECK (decision IN ('approved', 'rejected', 'executed')),
  comment          TEXT,
  source           VARCHAR(30) NOT NULL DEFAULT 'app',
  decided_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gov_approvals_decision ON gov_decision_approvals (tenant_id, decision_id, decided_at);
-- An adapter replaying the same source approval must not double-count it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_gov_approvals_replay ON gov_decision_approvals (decision_id, user_id, decision, decided_at);

CREATE TABLE IF NOT EXISTS gov_deviations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  decision_id   UUID NOT NULL REFERENCES gov_decisions(id) ON DELETE CASCADE,
  code          VARCHAR(40) NOT NULL,
  severity      VARCHAR(10) NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  summary       TEXT NOT NULL,
  detail        JSONB NOT NULL DEFAULT '{}'::jsonb,
  status        VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'explained', 'accepted_exception', 'false_positive', 'remediated')),
  resolution    TEXT,
  exception_expires_at DATE,
  resolved_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at   TIMESTAMPTZ,
  signal_raised BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (decision_id, code)
);
CREATE INDEX IF NOT EXISTS idx_gov_deviations_open ON gov_deviations (tenant_id, status, severity);

-- ── Policy-change log (append-only) ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS gov_policy_changes (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  area                 VARCHAR(60) NOT NULL,
  key                  TEXT NOT NULL,
  entity_id            UUID REFERENCES tenant_entities(id) ON DELETE SET NULL,
  before_value         JSONB,
  after_value          JSONB,
  changed_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  changed_by_name      TEXT,
  approval_decision_id UUID REFERENCES gov_decisions(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gov_policy_changes ON gov_policy_changes (tenant_id, area, created_at DESC);

CREATE OR REPLACE FUNCTION gov_policy_changes_append_only() RETURNS trigger AS $$
BEGIN
  -- Rows vanish only when their tenant is deleted (ON DELETE CASCADE runs as DELETE).
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM tenants WHERE id = OLD.tenant_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'gov_policy_changes is append-only';
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_gov_policy_changes_append_only ON gov_policy_changes;
CREATE TRIGGER trg_gov_policy_changes_append_only BEFORE UPDATE OR DELETE ON gov_policy_changes
  FOR EACH ROW EXECUTE FUNCTION gov_policy_changes_append_only();

-- ── Petti: where a top-up came from ────────────────────────────────────────
-- owner_funds = someone put their own money in; it is booked as owed to them,
-- not as a bank withdrawal (petti.service.ts recordDeposit).
ALTER TABLE petti_deposits ADD COLUMN IF NOT EXISTS funding_source VARCHAR(20) NOT NULL DEFAULT 'company_bank';
ALTER TABLE petti_deposits DROP CONSTRAINT IF EXISTS petti_deposits_funding_source_check;
ALTER TABLE petti_deposits ADD CONSTRAINT petti_deposits_funding_source_check CHECK (funding_source IN ('company_bank', 'owner_funds', 'other'));
ALTER TABLE petti_deposits ADD COLUMN IF NOT EXISTS funded_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE petti_deposits ADD COLUMN IF NOT EXISTS funded_by_name TEXT;

-- ── RLS ────────────────────────────────────────────────────────────────────
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['gov_authority_rules', 'gov_decisions', 'gov_decision_approvals', 'gov_deviations', 'gov_policy_changes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'tenant_isolation_policy' AND polrelid = t::regclass) THEN
      EXECUTE format('CREATE POLICY tenant_isolation_policy ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
    END IF;
  END LOOP;
END $$;
