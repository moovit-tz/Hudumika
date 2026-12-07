-- 961: Lending posts to the general ledger.
--
-- Before this, loans stopped at "approved" (nothing recorded a disbursement) and repayments
-- never reached the books. Now (services/industry-domains.service.ts, used by FinOps lending
-- and Gereji financing alike):
--
--   disbursement   Dr 1140 Loans Receivable            Cr <cash/bank account it was paid from>
--   repayment      Dr <cash/bank account it went into> Cr 1140 (principal part)
--                                                      Cr 4610 Loan Interest Income (interest part)
--                                                      Cr 2150 Customer Credits Payable (any overpayment)
--   credit refund  Dr 2150                             Cr <cash/bank account it was paid from>
--   reversal       the original entry is voided by its mirror image (GLService.voidEntry)
--
-- Repayments recorded before this migration have no journal and are left as they were; they
-- are reported as "not posted" rather than back-posted with a guessed account.

INSERT INTO chart_of_accounts (tenant_id, code, name, type, subtype, normal_balance, is_system)
SELECT DISTINCT c.tenant_id, '1140', 'Loans Receivable (Customer Financing)', 'ASSET', 'CURRENT_ASSET', 'DEBIT', true
FROM chart_of_accounts c
ON CONFLICT (tenant_id, code) DO NOTHING;

INSERT INTO chart_of_accounts (tenant_id, code, name, type, subtype, normal_balance, is_system)
SELECT DISTINCT c.tenant_id, '4610', 'Loan Interest Income', 'REVENUE', 'OTHER_REVENUE', 'CREDIT', true
FROM chart_of_accounts c
ON CONFLICT (tenant_id, code) DO NOTHING;

ALTER TABLE finance_loans
  ADD COLUMN IF NOT EXISTS disbursement_journal_id UUID REFERENCES journal_entries(id),
  ADD COLUMN IF NOT EXISTS disbursed_from_account  TEXT,
  ADD COLUMN IF NOT EXISTS disbursement_reference  TEXT,
  ADD COLUMN IF NOT EXISTS disbursement_fx_rate    NUMERIC(18,8),
  ADD COLUMN IF NOT EXISTS disbursed_by            UUID REFERENCES users(id);

ALTER TABLE finance_loan_repayments
  ADD COLUMN IF NOT EXISTS journal_id            UUID REFERENCES journal_entries(id),
  ADD COLUMN IF NOT EXISTS received_into_account TEXT,
  ADD COLUMN IF NOT EXISTS fx_rate               NUMERIC(18,8);

ALTER TABLE finance_loan_credits
  ADD COLUMN IF NOT EXISTS refund_journal_id UUID REFERENCES journal_entries(id),
  ADD COLUMN IF NOT EXISTS refunded_from_account TEXT;

-- A held overpayment credit whose repayment is reversed is cancelled, not "refunded".
ALTER TABLE finance_loan_credits DROP CONSTRAINT IF EXISTS finance_loan_credits_status_check;
ALTER TABLE finance_loan_credits ADD CONSTRAINT finance_loan_credits_status_check CHECK (status IN ('held','refunded','cancelled'));
