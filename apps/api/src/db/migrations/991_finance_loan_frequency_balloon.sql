-- 991: Weekly instalments and balloon payments in the lending ledger, so a financing-marketplace
-- offer (migration 990) and the loan it becomes use one schedule (lib/loan-schedule.ts).
-- Existing loans keep their behaviour: monthly, no balloon.
ALTER TABLE finance_loans
  ADD COLUMN IF NOT EXISTS frequency      TEXT NOT NULL DEFAULT 'monthly',
  ADD COLUMN IF NOT EXISTS balloon_amount NUMERIC(16,2) NOT NULL DEFAULT 0;
ALTER TABLE finance_loans DROP CONSTRAINT IF EXISTS finance_loans_frequency_check;
ALTER TABLE finance_loans ADD CONSTRAINT finance_loans_frequency_check CHECK (frequency IN ('monthly','weekly'));
ALTER TABLE finance_loans DROP CONSTRAINT IF EXISTS finance_loans_balloon_check;
ALTER TABLE finance_loans ADD CONSTRAINT finance_loans_balloon_check CHECK (balloon_amount >= 0 AND balloon_amount < principal);
