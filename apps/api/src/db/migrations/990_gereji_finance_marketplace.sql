-- 990: Vehicle financing marketplace (Gereji brief §7). Design: docs/gereji/FINANCE_MARKETPLACE.md.
--
-- Parties are separate workspaces. Each shared row names the tenants taking part and row-level
-- security shows it to exactly those (the migration 649 pattern). The loan itself lives in the
-- lender's own FinOps lending ledger (finance_loans, migration 961); this migration only adds the
-- marketplace around it.

CREATE TABLE IF NOT EXISTS gereji_finance_providers (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_tenant_id   UUID NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  display_name         TEXT NOT NULL CHECK (length(btrim(display_name)) >= 2),
  kind                 TEXT NOT NULL CHECK (kind IN ('bank','microfinance','sacco','leasing','dealer_finance','other')),
  licence_ref          TEXT,
  jurisdictions        TEXT[] NOT NULL DEFAULT '{}',
  contact_email        TEXT,
  contact_phone        TEXT,
  status               TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','suspended')),
  verification_status  TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','pending','verified','rejected')),
  verified_at          TIMESTAMPTZ,
  verified_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  verification_note    TEXT,
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gereji_finance_dealer_auths (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  dealer_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','revoked')),
  max_amount           NUMERIC(16,2) CHECK (max_amount IS NULL OR max_amount > 0),
  currency             CHAR(3) NOT NULL,
  granted_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider_tenant_id, dealer_tenant_id),
  CHECK (provider_tenant_id <> dealer_tenant_id)
);

CREATE TABLE IF NOT EXISTS gereji_finance_products (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_key          TEXT NOT NULL,                -- stable across versions
  version              INT NOT NULL DEFAULT 1 CHECK (version >= 1),
  name                 TEXT NOT NULL,
  currency             CHAR(3) NOT NULL,
  min_amount           NUMERIC(16,2) NOT NULL CHECK (min_amount > 0),
  max_amount           NUMERIC(16,2) NOT NULL,
  min_term_months      INT NOT NULL CHECK (min_term_months >= 1),
  max_term_months      INT NOT NULL,
  rate_pct             NUMERIC(7,3) NOT NULL CHECK (rate_pct >= 0 AND rate_pct <= 200),
  rate_method          TEXT NOT NULL CHECK (rate_method IN ('flat','reducing_balance')),
  arrangement_fee_pct  NUMERIC(6,3) NOT NULL DEFAULT 0 CHECK (arrangement_fee_pct >= 0),
  arrangement_fee_fixed NUMERIC(16,2) NOT NULL DEFAULT 0 CHECK (arrangement_fee_fixed >= 0),
  frequency            TEXT NOT NULL DEFAULT 'monthly' CHECK (frequency IN ('monthly','weekly')),
  min_deposit_pct      NUMERIC(6,3) NOT NULL DEFAULT 0 CHECK (min_deposit_pct >= 0 AND min_deposit_pct < 100),
  max_balloon_pct      NUMERIC(6,3) NOT NULL DEFAULT 0 CHECK (max_balloon_pct >= 0 AND max_balloon_pct < 100),
  asset_classes        TEXT[] NOT NULL DEFAULT '{}',
  insurance_required   BOOLEAN NOT NULL DEFAULT true,
  guarantor_over       NUMERIC(16,2),                -- a guarantor is required above this amount
  required_documents   TEXT[] NOT NULL DEFAULT '{}',
  status               TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','withdrawn')),
  published_at         TIMESTAMPTZ,
  withdrawn_at         TIMESTAMPTZ,
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (max_amount >= min_amount), CHECK (max_term_months >= min_term_months),
  UNIQUE (provider_tenant_id, product_key, version)
);

CREATE TABLE IF NOT EXISTS gereji_finance_applications (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,   -- the dealer
  application_number   TEXT NOT NULL,
  customer_id          UUID NOT NULL REFERENCES customers(id),                   -- in the origin tenant
  applicant_name       TEXT NOT NULL,
  applicant_phone      TEXT,
  applicant_email      TEXT,
  applicant_id_number  TEXT,                                                     -- shared only under consent
  asset_id             UUID,                                                     -- gereji_assets in origin tenant, if any
  vehicle_description  TEXT NOT NULL,
  vehicle_identifier   TEXT,                                                     -- VIN / chassis / hull
  asset_class          TEXT NOT NULL,
  seller_tenant_id     UUID NOT NULL REFERENCES tenants(id),                     -- usually the origin dealer
  currency             CHAR(3) NOT NULL,
  cash_price           NUMERIC(16,2) NOT NULL CHECK (cash_price > 0),
  deposit              NUMERIC(16,2) NOT NULL CHECK (deposit >= 0),
  requested_amount     NUMERIC(16,2) NOT NULL CHECK (requested_amount > 0),
  requested_term_months INT NOT NULL CHECK (requested_term_months >= 1),
  monthly_income       NUMERIC(16,2),
  employment           TEXT,
  guarantor_name       TEXT,
  guarantor_phone      TEXT,
  consent_text_version TEXT,
  consent_given_at     TIMESTAMPTZ,
  consent_recorded_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  status               TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','offer_accepted','funded','handed_over','closed','withdrawn','expired')),
  referrer_tenant_id   UUID REFERENCES tenants(id),
  request_key          TEXT,
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (deposit < cash_price),
  CHECK (abs(cash_price - deposit - requested_amount) < 0.01)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_fin_app_number ON gereji_finance_applications(origin_tenant_id, application_number);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_fin_app_key ON gereji_finance_applications(origin_tenant_id, request_key) WHERE request_key IS NOT NULL;

-- The application sent to one lender under the customer's consent.
CREATE TABLE IF NOT EXISTS gereji_finance_shares (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id       UUID NOT NULL REFERENCES gereji_finance_applications(id) ON DELETE CASCADE,
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id           UUID NOT NULL REFERENCES gereji_finance_products(id),
  document_kinds       TEXT[] NOT NULL DEFAULT '{}',                             -- what the consent lets this lender see
  status               TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','in_review','info_requested','conditionally_approved','declined','withdrawn','expired')),
  info_request         TEXT,
  decision_note        TEXT,
  decided_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at           TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (application_id, provider_tenant_id),
  CHECK (provider_tenant_id <> origin_tenant_id)
);

CREATE TABLE IF NOT EXISTS gereji_finance_offers (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  share_id             UUID NOT NULL REFERENCES gereji_finance_shares(id) ON DELETE CASCADE,
  application_id       UUID NOT NULL REFERENCES gereji_finance_applications(id) ON DELETE CASCADE,
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  version              INT NOT NULL CHECK (version >= 1),
  kind                 TEXT NOT NULL CHECK (kind IN ('indicative','approved')),
  currency             CHAR(3) NOT NULL,
  cash_price           NUMERIC(16,2) NOT NULL,
  deposit              NUMERIC(16,2) NOT NULL,
  amount_financed      NUMERIC(16,2) NOT NULL CHECK (amount_financed > 0),
  term_months          INT NOT NULL CHECK (term_months >= 1),
  rate_pct             NUMERIC(7,3) NOT NULL,
  rate_method          TEXT NOT NULL CHECK (rate_method IN ('flat','reducing_balance')),
  fees                 NUMERIC(16,2) NOT NULL DEFAULT 0,
  frequency            TEXT NOT NULL CHECK (frequency IN ('monthly','weekly')),
  instalment           NUMERIC(16,2) NOT NULL,
  instalment_count     INT NOT NULL,
  balloon              NUMERIC(16,2) NOT NULL DEFAULT 0,
  total_interest       NUMERIC(16,2) NOT NULL,
  total_repayment      NUMERIC(16,2) NOT NULL,
  conditions           JSONB NOT NULL DEFAULT '[]'::jsonb,
  valid_until          TIMESTAMPTZ NOT NULL,
  status               TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','superseded','withdrawn','expired','declined_by_customer')),
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (share_id, version)
);

CREATE TABLE IF NOT EXISTS gereji_finance_agreements (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_number     TEXT NOT NULL,
  application_id       UUID NOT NULL REFERENCES gereji_finance_applications(id),
  offer_id             UUID NOT NULL REFERENCES gereji_finance_offers(id),
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  stage                TEXT NOT NULL DEFAULT 'contracted' CHECK (stage IN ('contracted','conditions_met','disbursed','dealer_received','handed_over','repaying','paid_off','released','cancelled','disbursement_failed')),
  deposit_evidence     TEXT,
  deposit_confirmed_at TIMESTAMPTZ,
  insurance_evidence   JSONB,                    -- { kind: 'policy'|'external', policy_id?, insurer, policy_number, valid_to }
  insurance_confirmed_at TIMESTAMPTZ,
  lender_customer_id   UUID,                     -- the borrower in the lender's own customer directory
  lender_loan_id       UUID,                     -- finance_loans in the lender tenant
  disbursement_reference TEXT,
  disbursed_at         TIMESTAMPTZ,
  dealer_invoice_id    UUID,                     -- the dealer's sale invoice, in the dealer tenant
  dealer_received_at   TIMESTAMPTZ,
  dealer_receipt_reference TEXT,
  handed_over_at       TIMESTAMPTZ,
  handover_note        TEXT,
  paid_off_at          TIMESTAMPTZ,
  released_at          TIMESTAMPTZ,
  release_evidence     TEXT,
  cancelled_reason     TEXT,
  request_key          TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- A purchase can be funded once: only one agreement per application may be alive.
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_fin_agreement_live ON gereji_finance_agreements(application_id) WHERE stage NOT IN ('cancelled','disbursement_failed');
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_fin_agreement_number ON gereji_finance_agreements(provider_tenant_id, agreement_number);

CREATE TABLE IF NOT EXISTS gereji_finance_documents (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id       UUID NOT NULL REFERENCES gereji_finance_applications(id) ON DELETE CASCADE,
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind                 TEXT NOT NULL CHECK (kind IN ('national_id','driving_licence','payslip','bank_statement','proforma_invoice','guarantor_id','insurance_certificate','deposit_receipt','other')),
  file_name            TEXT NOT NULL,
  file_ref             TEXT NOT NULL,             -- the document in Hudumika's vault (cloud_files id or upload key)
  uploaded_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only timeline: what happened, who did it, and who must act next.
CREATE TABLE IF NOT EXISTS gereji_finance_events (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id       UUID NOT NULL REFERENCES gereji_finance_applications(id) ON DELETE CASCADE,
  origin_tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_tenant_id   UUID REFERENCES tenants(id) ON DELETE CASCADE,          -- null = visible to the origin only
  actor_tenant_id      UUID NOT NULL,
  actor_id             UUID REFERENCES users(id) ON DELETE SET NULL,
  kind                 TEXT NOT NULL,
  detail               JSONB NOT NULL DEFAULT '{}'::jsonb,
  next_actor           TEXT,                      -- 'dealer' | 'lender' | 'customer' | null
  request_key          TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gereji_fin_events_app ON gereji_finance_events(application_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gereji_fin_events_key ON gereji_finance_events(application_id, request_key) WHERE request_key IS NOT NULL;

-- ── Row-level security ───────────────────────────────────────────────────────
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['gereji_finance_providers','gereji_finance_dealer_auths','gereji_finance_products','gereji_finance_applications',
    'gereji_finance_shares','gereji_finance_offers','gereji_finance_agreements','gereji_finance_documents','gereji_finance_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- Providers and products: the lender's own; published (and, for providers, verified) ones readable by all.
DROP POLICY IF EXISTS own ON gereji_finance_providers;
CREATE POLICY own ON gereji_finance_providers USING (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS published_read ON gereji_finance_providers;
CREATE POLICY published_read ON gereji_finance_providers FOR SELECT USING (status = 'published' AND verification_status = 'verified');

DROP POLICY IF EXISTS own ON gereji_finance_products;
CREATE POLICY own ON gereji_finance_products USING (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS published_read ON gereji_finance_products;
CREATE POLICY published_read ON gereji_finance_products FOR SELECT USING (status = 'published');

-- Two-party records: the lender and the dealer.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['gereji_finance_shares','gereji_finance_offers','gereji_finance_agreements'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS parties ON %I', t);
    EXECUTE format('CREATE POLICY parties ON %I USING (origin_tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid OR provider_tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (origin_tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid OR provider_tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS parties ON gereji_finance_dealer_auths;
CREATE POLICY parties ON gereji_finance_dealer_auths
  USING (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR dealer_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS parties ON gereji_finance_events;
CREATE POLICY parties ON gereji_finance_events
  USING (origin_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (actor_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- Applications: the dealer, plus any lender it was shared with.
DROP POLICY IF EXISTS parties ON gereji_finance_applications;
CREATE POLICY parties ON gereji_finance_applications
  USING (origin_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
     OR EXISTS (SELECT 1 FROM gereji_finance_shares s WHERE s.application_id = gereji_finance_applications.id
                AND s.provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid))
  WITH CHECK (origin_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- Documents: the dealer; a lender only for the kinds the customer consented to share with it.
DROP POLICY IF EXISTS parties ON gereji_finance_documents;
CREATE POLICY parties ON gereji_finance_documents
  USING (origin_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
     OR EXISTS (SELECT 1 FROM gereji_finance_shares s WHERE s.application_id = gereji_finance_documents.application_id
                AND s.provider_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
                AND s.status NOT IN ('withdrawn','declined','expired')
                AND gereji_finance_documents.kind = ANY (s.document_kinds)))
  WITH CHECK (origin_tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP TRIGGER IF EXISTS gereji_finance_events_append_only ON gereji_finance_events;
CREATE TRIGGER gereji_finance_events_append_only BEFORE UPDATE OR DELETE ON gereji_finance_events
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION hudumika_append_only();
