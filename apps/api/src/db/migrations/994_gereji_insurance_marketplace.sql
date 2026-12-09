-- 994: Insurance marketplace (Gereji brief §6). Design: docs/gereji/INSURANCE_MARKETPLACE.md.
--
-- Same party model as the financing marketplace (990): every party is its own workspace and each
-- shared row names the tenants taking part; row-level security shows it to exactly those.
--
--   insurer      verified by the platform; publishes versioned products and authorises distributors
--   distributor  the dealer, workshop, broker or lender that asks for quotes for its customer
--   workshop     repairs a claim vehicle (often the distributor; can be a third workspace)
--
-- The issued policy and the claims against it live in the insurer's own insurance book
-- (finance_insurance_policies / _claims, migrations 621, 722, 943). Money posts to the general
-- ledger of whichever workspace actually holds it (accounts below); this migration never moves
-- money on its own.
--
--   premium collected by the insurer        Dr cash          Cr 4620 Insurance Premium Income
--   premium collected by the distributor    Dr cash          Cr 2190 Premiums Held for Insurers
--   distributor remits to the insurer       Dr 2190 (gross)  Cr cash (net)  Cr 4630 Commission Income
--   insurer receives the remittance         Dr cash (net)    Dr 5720 Commission Expense  Cr 4620 (gross)
--   insurer pays commission it owes         Dr 5720          Cr cash          (insurer-collected policies)
--   distributor receives that commission    Dr cash          Cr 4630
--   refund by whoever holds the premium     the mirror of its collection line
--   claim paid by the insurer               Dr 5730 Insurance Claims Paid    Cr cash
--   workshop receives a claim payment       against its own repair invoice (recordInvoicePayment)
--
-- Premium is recognised when received (cash basis), not earned over the term; see the design note.

INSERT INTO chart_of_accounts (tenant_id, code, name, type, subtype, normal_balance, is_system)
SELECT DISTINCT c.tenant_id, v.code, v.name, v.type, v.subtype, v.nb, true
FROM chart_of_accounts c
CROSS JOIN (VALUES
  ('2190', 'Insurance Premiums Held for Insurers', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT'),
  ('4620', 'Insurance Premium Income',             'REVENUE',   'OTHER_REVENUE',     'CREDIT'),
  ('4630', 'Insurance Commission Income',          'REVENUE',   'OTHER_REVENUE',     'CREDIT'),
  ('5720', 'Insurance Commission Expense',         'EXPENSE',   'OPERATING_EXPENSE', 'DEBIT'),
  ('5730', 'Insurance Claims Paid',                'EXPENSE',   'OPERATING_EXPENSE', 'DEBIT')
) AS v(code, name, type, subtype, nb)
ON CONFLICT (tenant_id, code) DO NOTHING;

-- ── Providers, distribution, products ───────────────────────────────────────

CREATE TABLE IF NOT EXISTS gereji_ins_providers (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_tenant_id   UUID NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  display_name         TEXT NOT NULL CHECK (length(btrim(display_name)) >= 2),
  kind                 TEXT NOT NULL CHECK (kind IN ('insurer','takaful','mutual','other')),
  licence_ref          TEXT,
  jurisdictions        TEXT[] NOT NULL DEFAULT '{}',
  contact_email        TEXT,
  contact_phone        TEXT,
  -- 'manual' = a real insurer whose decisions staff record by hand; nothing is ever auto-decided.
  decision_mode        TEXT NOT NULL DEFAULT 'manual' CHECK (decision_mode IN ('manual','api')),
  status               TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','suspended')),
  verification_status  TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','pending','verified','rejected')),
  verified_at          TIMESTAMPTZ,
  verified_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  verification_note    TEXT,
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Which workspaces may sell an insurer's products, at what commission, and who collects premium.
CREATE TABLE IF NOT EXISTS gereji_ins_distributors (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  distributor_tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  role                 TEXT NOT NULL DEFAULT 'referrer' CHECK (role IN ('referrer','agent','broker')),
  commission_pct       NUMERIC(6,3) NOT NULL DEFAULT 0 CHECK (commission_pct >= 0 AND commission_pct <= 50),
  may_collect_premium  BOOLEAN NOT NULL DEFAULT false,
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','revoked')),
  granted_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider_tenant_id, distributor_tenant_id),
  CHECK (provider_tenant_id <> distributor_tenant_id)
);

CREATE TABLE IF NOT EXISTS gereji_ins_products (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_key          TEXT NOT NULL,
  version              INT NOT NULL DEFAULT 1 CHECK (version >= 1),
  name                 TEXT NOT NULL,
  line                 TEXT NOT NULL DEFAULT 'motor' CHECK (line IN ('motor','plant','marine','aviation','goods_in_transit','other')),
  cover_type           TEXT NOT NULL CHECK (cover_type IN ('comprehensive','tpft','tpo','act_only')),
  currency             CHAR(3) NOT NULL,
  asset_classes        TEXT[] NOT NULL DEFAULT '{}',
  min_sum_insured      NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (min_sum_insured >= 0),
  max_sum_insured      NUMERIC(16,2) NOT NULL CHECK (max_sum_insured > 0),
  base_rate_pct        NUMERIC(7,4) NOT NULL CHECK (base_rate_pct >= 0 AND base_rate_pct <= 100),
  min_premium          NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (min_premium >= 0),
  policy_fee           NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (policy_fee >= 0),
  levy_pct             NUMERIC(6,3) NOT NULL DEFAULT 0 CHECK (levy_pct >= 0 AND levy_pct <= 20),
  excess_pct           NUMERIC(6,3) NOT NULL DEFAULT 0 CHECK (excess_pct >= 0 AND excess_pct <= 100),
  excess_min           NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (excess_min >= 0),
  limits               JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{ label, amount }]
  exclusions           TEXT[] NOT NULL DEFAULT '{}',
  addons               JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{ key, label, rate_pct?, flat? }]
  term_months          INT NOT NULL DEFAULT 12 CHECK (term_months BETWEEN 1 AND 36),
  quote_valid_days     INT NOT NULL DEFAULT 14 CHECK (quote_valid_days BETWEEN 1 AND 90),
  required_documents   TEXT[] NOT NULL DEFAULT '{}',
  terms_text           TEXT NOT NULL,                        -- the coverage wording this version binds
  status               TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','withdrawn')),
  published_at         TIMESTAMPTZ,
  withdrawn_at         TIMESTAMPTZ,
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (max_sum_insured >= min_sum_insured),
  UNIQUE (provider_tenant_id, product_key, version)
);

-- ── Quote requests, insurer responses, versioned quotes ────────────────────

CREATE TABLE IF NOT EXISTS gereji_ins_requests (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,   -- the distributor
  request_number       TEXT NOT NULL,
  source               TEXT NOT NULL CHECK (source IN ('storefront','asset','vehicle_sale','finance_application','renewal')),
  customer_id          UUID NOT NULL REFERENCES customers(id),                   -- in the origin tenant
  holder_name          TEXT NOT NULL,
  holder_phone         TEXT,
  holder_email         TEXT,
  holder_id_number     TEXT,                                                     -- shared only under consent
  asset_id             UUID,
  asset_class          TEXT NOT NULL,
  asset_description    TEXT NOT NULL,
  asset_identifier     TEXT,                                                     -- registration / VIN / hull
  asset_year           INT,
  use_type             TEXT NOT NULL DEFAULT 'private' CHECK (use_type IN ('private','commercial','hire','psv')),
  sum_insured          NUMERIC(16,2) NOT NULL CHECK (sum_insured > 0),
  currency             CHAR(3) NOT NULL,
  cover_type           TEXT NOT NULL CHECK (cover_type IN ('comprehensive','tpft','tpo','act_only')),
  cover_start          DATE NOT NULL,
  finance_application_id UUID REFERENCES gereji_finance_applications(id),
  interested_party     TEXT,                                                     -- e.g. the financing lender
  renewal_of_binding_id UUID,
  consent_text_version TEXT,
  consent_given_at     TIMESTAMPTZ,
  consent_recorded_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  status               TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','accepted','bound','withdrawn','expired')),
  request_key          TEXT,
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_ins_req_number ON gereji_ins_requests(origin_tenant_id, request_number);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_ins_req_key ON gereji_ins_requests(origin_tenant_id, request_key) WHERE request_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS gereji_ins_shares (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id           UUID NOT NULL REFERENCES gereji_ins_requests(id) ON DELETE CASCADE,
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id           UUID NOT NULL REFERENCES gereji_ins_products(id),
  document_kinds       TEXT[] NOT NULL DEFAULT '{}',
  status               TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','info_requested','quoted','declined','withdrawn','expired')),
  info_request         TEXT,
  decision_note        TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (request_id, provider_tenant_id),
  CHECK (provider_tenant_id <> origin_tenant_id)
);

CREATE TABLE IF NOT EXISTS gereji_ins_quotes (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  share_id             UUID NOT NULL REFERENCES gereji_ins_shares(id) ON DELETE CASCADE,
  request_id           UUID NOT NULL REFERENCES gereji_ins_requests(id) ON DELETE CASCADE,
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id           UUID NOT NULL REFERENCES gereji_ins_products(id),
  version              INT NOT NULL CHECK (version >= 1),
  currency             CHAR(3) NOT NULL,
  sum_insured          NUMERIC(16,2) NOT NULL,
  cover_type           TEXT NOT NULL,
  cover_start          DATE NOT NULL,
  cover_end            DATE NOT NULL,
  base_premium         NUMERIC(16,2) NOT NULL,
  addons               JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{ key, label, premium }]
  addons_premium       NUMERIC(16,2) NOT NULL DEFAULT 0,
  levy                 NUMERIC(16,2) NOT NULL DEFAULT 0,
  policy_fee           NUMERIC(16,2) NOT NULL DEFAULT 0,
  total_payable        NUMERIC(16,2) NOT NULL CHECK (total_payable > 0),
  excess_pct           NUMERIC(6,3) NOT NULL,
  excess_min           NUMERIC(16,2) NOT NULL,
  limits               JSONB NOT NULL DEFAULT '[]'::jsonb,
  exclusions           TEXT[] NOT NULL DEFAULT '{}',
  terms_text           TEXT NOT NULL,
  commission_pct       NUMERIC(6,3) NOT NULL DEFAULT 0,
  conditions           JSONB NOT NULL DEFAULT '[]'::jsonb,
  valid_until          TIMESTAMPTZ NOT NULL,
  status               TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','superseded','withdrawn','expired')),
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (share_id, version),
  CHECK (cover_end > cover_start)
);

-- ── Binding: accepted quote → payment/terms → decision → issuance → delivery ─
-- Collection and coverage are tracked separately: collection_status says where the money is,
-- stage says whether the customer is covered.
CREATE TABLE IF NOT EXISTS gereji_ins_bindings (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  binding_number       TEXT NOT NULL,
  request_id           UUID NOT NULL REFERENCES gereji_ins_requests(id),
  quote_id             UUID NOT NULL REFERENCES gereji_ins_quotes(id),
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  stage                TEXT NOT NULL DEFAULT 'accepted' CHECK (stage IN ('accepted','bound','issued','delivered','declined','issuance_failed','cancelled','lapsed','expired')),
  collector            TEXT NOT NULL CHECK (collector IN ('insurer','distributor')),
  payment_terms        TEXT NOT NULL DEFAULT 'upfront' CHECK (payment_terms IN ('upfront','credit_terms')),
  premium_due          NUMERIC(16,2) NOT NULL,
  premium_collected    NUMERIC(16,2) NOT NULL DEFAULT 0,
  premium_refunded     NUMERIC(16,2) NOT NULL DEFAULT 0,
  premium_remitted     NUMERIC(16,2) NOT NULL DEFAULT 0,     -- gross premium the distributor has passed to the insurer
  commission_pct       NUMERIC(6,3) NOT NULL DEFAULT 0,
  commission_settled   NUMERIC(16,2) NOT NULL DEFAULT 0,
  collection_status    TEXT NOT NULL DEFAULT 'unpaid' CHECK (collection_status IN ('unpaid','partial','collected','refund_due','refunded')),
  decision_note        TEXT,
  decided_at           TIMESTAMPTZ,
  decided_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  policy_id            UUID,                                  -- finance_insurance_policies in the insurer tenant
  policy_number        TEXT,
  certificate_ref      TEXT,
  issued_at            TIMESTAMPTZ,
  issuance_error       TEXT,
  delivered_at         TIMESTAMPTZ,
  delivery_channel     TEXT,
  cover_start          DATE NOT NULL,
  cover_end            DATE NOT NULL,
  cancelled_at         TIMESTAMPTZ,
  cancelled_reason     TEXT,
  renewed_by_request_id UUID,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One live binding per quote request: a request can never produce two policies.
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_ins_binding_live ON gereji_ins_bindings(request_id) WHERE stage NOT IN ('declined','issuance_failed','expired');
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_ins_binding_number ON gereji_ins_bindings(provider_tenant_id, binding_number);

-- Endorsements (amendments) and cancellations: each a dated, priced change to an issued policy.
CREATE TABLE IF NOT EXISTS gereji_ins_endorsements (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  binding_id           UUID NOT NULL REFERENCES gereji_ins_bindings(id) ON DELETE CASCADE,
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  seq                  INT NOT NULL CHECK (seq >= 1),
  kind                 TEXT NOT NULL CHECK (kind IN ('amendment','cancellation')),
  effective_date       DATE NOT NULL,
  changes              JSONB NOT NULL DEFAULT '{}'::jsonb,
  premium_delta        NUMERIC(16,2) NOT NULL DEFAULT 0,      -- + more premium due, − refund due
  status               TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','declined')),
  requested_by_tenant  UUID NOT NULL,
  decided_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at           TIMESTAMPTZ,
  note                 TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (binding_id, seq)
);

-- ── Money: every receipt, remittance, commission, refund and claim payment ──
-- One row per real movement, carrying the journal it posted in the tenant that recorded it.
-- request_key makes a replayed callback or double click a no-op.
CREATE TABLE IF NOT EXISTS gereji_ins_money (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  binding_id           UUID REFERENCES gereji_ins_bindings(id) ON DELETE CASCADE,
  claim_id             UUID,
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  recorded_by_tenant   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind                 TEXT NOT NULL CHECK (kind IN ('premium_received','premium_refunded','remittance_sent','remittance_received','commission_paid','commission_received','claim_paid','claim_received','excess_received')),
  amount               NUMERIC(16,2) NOT NULL CHECK (amount > 0),
  commission           NUMERIC(16,2) NOT NULL DEFAULT 0,
  currency             CHAR(3) NOT NULL,
  account_code         TEXT,
  reference            TEXT NOT NULL,
  journal_id           UUID REFERENCES journal_entries(id),
  invoice_id           UUID,                                  -- the workshop's repair invoice, for claim/excess receipts
  request_key          TEXT NOT NULL,
  recorded_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  occurred_on          DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (recorded_by_tenant, request_key)
);
CREATE INDEX IF NOT EXISTS idx_gereji_ins_money_binding ON gereji_ins_money(binding_id);

-- ── Claims: intake → evidence → assessment → repair authorisation → workshop job → settlement ─
CREATE TABLE IF NOT EXISTS gereji_ins_claims (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_ref            TEXT NOT NULL,
  binding_id           UUID NOT NULL REFERENCES gereji_ins_bindings(id),
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,   -- the distributor that sold the policy
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workshop_tenant_id   UUID REFERENCES tenants(id) ON DELETE SET NULL,           -- may equal origin
  insurer_claim_id     UUID,                                                     -- finance_insurance_claims in the insurer tenant
  incident_date        DATE NOT NULL,
  incident_type        TEXT NOT NULL CHECK (incident_type IN ('collision','theft','fire','flood','glass','vandalism','third_party','other')),
  description          TEXT NOT NULL,
  location             TEXT,
  police_ref           TEXT,
  claimed_amount       NUMERIC(16,2) NOT NULL CHECK (claimed_amount > 0),
  assessor_name        TEXT,
  assessed_amount      NUMERIC(16,2),
  assessment_note      TEXT,
  assessed_at          TIMESTAMPTZ,
  approved_amount      NUMERIC(16,2),
  excess_amount        NUMERIC(16,2),                -- the customer's share under the policy excess
  insurer_payable      NUMERIC(16,2),                -- approved − excess
  authorised_at        TIMESTAMPTZ,
  authorisation_ref    TEXT,
  job_card_id          UUID,                         -- finance_job_cards in the workshop tenant
  repair_invoice_id    UUID,                         -- sales_invoices in the workshop tenant
  invoiced_amount      NUMERIC(16,2),
  customer_payable     NUMERIC(16,2),                -- excess + anything invoiced above the approval
  insurer_settled      NUMERIC(16,2) NOT NULL DEFAULT 0,
  customer_settled     NUMERIC(16,2) NOT NULL DEFAULT 0,
  status               TEXT NOT NULL DEFAULT 'reported' CHECK (status IN ('reported','evidence_requested','assessing','authorised','in_repair','invoiced','settled','disputed','denied','closed','withdrawn')),
  dispute_note         TEXT,
  denial_reason        TEXT,
  closed_at            TIMESTAMPTZ,
  request_key          TEXT,
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_ins_claim_ref ON gereji_ins_claims(provider_tenant_id, claim_ref);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_ins_claim_key ON gereji_ins_claims(origin_tenant_id, request_key) WHERE request_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS gereji_ins_documents (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id           UUID REFERENCES gereji_ins_requests(id) ON DELETE CASCADE,
  claim_id             UUID REFERENCES gereji_ins_claims(id) ON DELETE CASCADE,
  owner_tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,   -- who uploaded it
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id   UUID REFERENCES tenants(id) ON DELETE CASCADE,            -- set for claim evidence; quote docs follow the consent
  kind                 TEXT NOT NULL CHECK (kind IN ('national_id','driving_licence','logbook','valuation_report','inspection_photos','proposal_form','police_abstract','damage_photos','repair_estimate','assessor_report','repair_invoice','release_note','certificate','other')),
  file_name            TEXT NOT NULL,
  file_ref             TEXT NOT NULL,
  uploaded_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (request_id IS NOT NULL OR claim_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS gereji_ins_events (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id           UUID REFERENCES gereji_ins_requests(id) ON DELETE CASCADE,
  claim_id             UUID REFERENCES gereji_ins_claims(id) ON DELETE CASCADE,
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id   UUID REFERENCES tenants(id) ON DELETE CASCADE,            -- null = visible to the distributor only
  workshop_tenant_id   UUID REFERENCES tenants(id) ON DELETE CASCADE,
  actor_tenant_id      UUID NOT NULL,
  actor_id             UUID REFERENCES users(id) ON DELETE SET NULL,
  kind                 TEXT NOT NULL,
  detail               JSONB NOT NULL DEFAULT '{}'::jsonb,
  next_actor           TEXT,                                                     -- 'distributor' | 'insurer' | 'workshop' | 'customer' | null
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_ins_events_req ON gereji_ins_events(request_id, created_at);
CREATE INDEX IF NOT EXISTS idx_gereji_ins_events_claim ON gereji_ins_events(claim_id, created_at);

-- Provider issuance callbacks: one row per (provider, callback id), so a replay is recognised.
CREATE TABLE IF NOT EXISTS gereji_ins_callbacks (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  callback_id          TEXT NOT NULL,
  binding_id           UUID NOT NULL REFERENCES gereji_ins_bindings(id) ON DELETE CASCADE,
  outcome              TEXT NOT NULL,
  payload              JSONB NOT NULL DEFAULT '{}'::jsonb,
  received_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider_tenant_id, callback_id)
);

-- ── Row-level security ───────────────────────────────────────────────────────
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['gereji_ins_providers','gereji_ins_distributors','gereji_ins_products','gereji_ins_requests','gereji_ins_shares','gereji_ins_quotes',
    'gereji_ins_bindings','gereji_ins_endorsements','gereji_ins_money','gereji_ins_claims','gereji_ins_documents','gereji_ins_events','gereji_ins_callbacks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS own ON gereji_ins_providers;
CREATE POLICY own ON gereji_ins_providers USING (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS published_read ON gereji_ins_providers;
CREATE POLICY published_read ON gereji_ins_providers FOR SELECT USING (status = 'published' AND verification_status = 'verified');

DROP POLICY IF EXISTS own ON gereji_ins_products;
CREATE POLICY own ON gereji_ins_products USING (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS published_read ON gereji_ins_products;
CREATE POLICY published_read ON gereji_ins_products FOR SELECT USING (status = 'published');

DROP POLICY IF EXISTS parties ON gereji_ins_distributors;
CREATE POLICY parties ON gereji_ins_distributors
  USING (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR distributor_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['gereji_ins_shares','gereji_ins_quotes','gereji_ins_bindings','gereji_ins_endorsements','gereji_ins_money'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS parties ON %I', t);
    EXECUTE format('CREATE POLICY parties ON %I USING (origin_tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid OR provider_tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (origin_tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid OR provider_tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

-- Claim-time workshop money (claim_received / excess_received) is recorded by the workshop, which may be a
-- third workspace: it sees its own rows.
DROP POLICY IF EXISTS recorder ON gereji_ins_money;
CREATE POLICY recorder ON gereji_ins_money
  USING (recorded_by_tenant = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (recorded_by_tenant = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS parties ON gereji_ins_claims;
CREATE POLICY parties ON gereji_ins_claims
  USING (origin_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
      OR provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
      OR workshop_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (origin_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
      OR provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
      OR workshop_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS parties ON gereji_ins_events;
CREATE POLICY parties ON gereji_ins_events
  USING (origin_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
      OR provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
      OR workshop_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (actor_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS own ON gereji_ins_callbacks;
CREATE POLICY own ON gereji_ins_callbacks USING (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- Requests: the distributor, plus any insurer it was sent to (read-only for the insurer).
DROP POLICY IF EXISTS parties ON gereji_ins_requests;
CREATE POLICY parties ON gereji_ins_requests
  USING (origin_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
     OR EXISTS (SELECT 1 FROM gereji_ins_shares s WHERE s.request_id = gereji_ins_requests.id
                AND s.provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid))
  WITH CHECK (origin_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- Documents: the uploader; the distributor; an insurer for quote documents it was consented to and for
-- its own claims; the workshop for its claim.
DROP POLICY IF EXISTS parties ON gereji_ins_documents;
CREATE POLICY parties ON gereji_ins_documents
  USING (owner_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
     OR origin_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
     OR (claim_id IS NOT NULL AND EXISTS (SELECT 1 FROM gereji_ins_claims c WHERE c.id = gereji_ins_documents.claim_id
          AND (c.provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR c.workshop_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)))
     OR (request_id IS NOT NULL AND EXISTS (SELECT 1 FROM gereji_ins_shares s WHERE s.request_id = gereji_ins_documents.request_id
          AND s.provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          AND s.status NOT IN ('withdrawn','declined','expired')
          AND gereji_ins_documents.kind = ANY (s.document_kinds))))
  WITH CHECK (owner_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP TRIGGER IF EXISTS gereji_ins_events_append_only ON gereji_ins_events;
CREATE TRIGGER gereji_ins_events_append_only BEFORE UPDATE OR DELETE ON gereji_ins_events
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
DROP TRIGGER IF EXISTS gereji_ins_money_append_only ON gereji_ins_money;
CREATE TRIGGER gereji_ins_money_append_only BEFORE UPDATE OR DELETE ON gereji_ins_money
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();

-- Finance agreements can point at the marketplace binding that satisfied their insurance condition.
ALTER TABLE gereji_finance_agreements ADD COLUMN IF NOT EXISTS insurance_binding_id UUID REFERENCES gereji_ins_bindings(id);
