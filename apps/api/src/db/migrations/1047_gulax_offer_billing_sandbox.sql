-- Gulax bundles: activation that really grants the apps and really reaches billing, in sandbox only.
--
-- Only a workspace the platform has put in the billing sandbox can activate an offer. Every other
-- workspace can look at the sample prices and nothing else: no access, no invoice line.

CREATE TABLE IF NOT EXISTS gulax_offer_sandbox_workspaces (
  tenant_id   UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL CHECK (length(btrim(reason)) >= 5),
  enabled_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  enabled_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE gulax_offer_sandbox_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_offer_sandbox_workspaces FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS read_own ON gulax_offer_sandbox_workspaces;
CREATE POLICY read_own ON gulax_offer_sandbox_workspaces FOR SELECT
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- What was agreed stays agreed: price, allowances and apps are copied at activation.
ALTER TABLE gulax_tenant_offer_subscriptions
  ADD COLUMN IF NOT EXISTS offer_version INTEGER,
  ADD COLUMN IF NOT EXISTS price_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ;

-- A bill line is written once. A credit given after billing comes off the next invoice.
ALTER TABLE gulax_billable_events
  ADD COLUMN IF NOT EXISTS subscription_id UUID REFERENCES gulax_tenant_offer_subscriptions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS invoice_id UUID REFERENCES subscription_invoices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS credit_billed_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE gulax_billable_events DROP CONSTRAINT IF EXISTS gulax_billable_events_credit_check;
ALTER TABLE gulax_billable_events ADD CONSTRAINT gulax_billable_events_credit_check
  CHECK (credited_quantity >= 0 AND credited_quantity <= quantity AND credit_billed_amount <= credited_amount);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hudumika_app') THEN
    GRANT SELECT ON gulax_offer_sandbox_workspaces TO hudumika_app;
  END IF;
END $$;
