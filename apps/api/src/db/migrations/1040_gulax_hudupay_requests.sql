-- 1040: HuduPay payment requests on a Gulax invoice. Staff send the balance to the
-- customer's phone as a HuduPay mobile-money prompt (src/lib/hudupay.ts); each request is
-- kept here with its HuduPay collection id and status. When HuduPay reports SUCCESS the
-- payment is recorded on the invoice once (recordInvoicePayment, request key hudupay:<reference>)
-- and payment_id points at it.
CREATE TABLE IF NOT EXISTS gulax_hudupay_requests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id      UUID NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
  reference       TEXT NOT NULL,
  collection_id   TEXT,
  amount          NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  currency        TEXT NOT NULL DEFAULT 'TZS',
  msisdn          TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED')),
  failure_message TEXT,
  simulated       BOOLEAN NOT NULL DEFAULT false,
  payment_id      UUID,
  requested_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  requested_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at      TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gulax_hudupay_reference ON gulax_hudupay_requests (tenant_id, reference);
CREATE INDEX IF NOT EXISTS idx_gulax_hudupay_invoice ON gulax_hudupay_requests (tenant_id, invoice_id, requested_at DESC);

ALTER TABLE gulax_hudupay_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE gulax_hudupay_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON gulax_hudupay_requests;
CREATE POLICY tenant_isolation ON gulax_hudupay_requests
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
