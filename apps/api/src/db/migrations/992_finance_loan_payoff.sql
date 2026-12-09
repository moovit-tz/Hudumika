-- 992: Early payoff in the lending ledger. A payoff settles all principal outstanding plus interest
-- already due; interest on instalments not yet due is waived (recorded per instalment, so a
-- reversal can restore it). Existing repayments are ordinary instalment payments.
ALTER TABLE finance_loan_repayments ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'instalment';
ALTER TABLE finance_loan_repayments DROP CONSTRAINT IF EXISTS finance_loan_repayments_kind_check;
ALTER TABLE finance_loan_repayments ADD CONSTRAINT finance_loan_repayments_kind_check CHECK (kind IN ('instalment','payoff'));
ALTER TABLE finance_loan_schedule ADD COLUMN IF NOT EXISTS interest_waived NUMERIC(18,2) NOT NULL DEFAULT 0;
ALTER TABLE finance_loan_schedule DROP CONSTRAINT IF EXISTS finance_loan_schedule_interest_waived_check;
ALTER TABLE finance_loan_schedule ADD CONSTRAINT finance_loan_schedule_interest_waived_check CHECK (interest_waived >= 0 AND interest_waived <= interest_due);
