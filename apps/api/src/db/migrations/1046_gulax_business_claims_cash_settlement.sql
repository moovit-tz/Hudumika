-- Business insurance claims that are not a vehicle repair (stolen tools, burnt premises, lost stock).
--
-- Until now a claim could only be paid through a job card and a repair invoice. The insurer now chooses,
-- when it authorises, whether the claim is settled by repair or in cash to the policyholder. A cash
-- claimant bears the excess, so nothing is billed to a customer.
--
-- Ledger (the recorder's own books):
--   business pays its own premium           Dr 5740 Insurance Expense   Cr cash
--   insurer pays a cash claim               Dr 5730 Insurance Claims Paid  Cr cash   (unchanged)
--   policyholder receives a cash claim      Dr cash   Cr 4640 Insurance Claim Proceeds

ALTER TABLE gulax_ins_claims ADD COLUMN IF NOT EXISTS settlement_basis TEXT NOT NULL DEFAULT 'repair';
ALTER TABLE gulax_ins_claims DROP CONSTRAINT IF EXISTS gulax_ins_claims_settlement_basis_check;
ALTER TABLE gulax_ins_claims ADD CONSTRAINT gulax_ins_claims_settlement_basis_check CHECK (settlement_basis IN ('repair', 'cash'));

ALTER TABLE gulax_ins_claims DROP CONSTRAINT IF EXISTS gulax_ins_claims_incident_type_check;
ALTER TABLE gulax_ins_claims ADD CONSTRAINT gulax_ins_claims_incident_type_check CHECK (incident_type IN
  ('collision', 'theft', 'fire', 'flood', 'glass', 'vandalism', 'third_party', 'storm', 'accidental_damage', 'equipment_breakdown', 'injury', 'business_interruption', 'other'));

ALTER TABLE gulax_ins_money DROP CONSTRAINT IF EXISTS gulax_ins_money_kind_check;
ALTER TABLE gulax_ins_money ADD CONSTRAINT gulax_ins_money_kind_check CHECK (kind IN
  ('premium_received', 'premium_refunded', 'premium_paid', 'remittance_sent', 'remittance_received', 'commission_paid', 'commission_received', 'commission_clawback',
   'claim_paid', 'claim_interim_paid', 'claim_final_paid', 'claim_received', 'excess_received'));

INSERT INTO chart_of_accounts (tenant_id, code, name, type, subtype, normal_balance, is_system)
SELECT DISTINCT c.tenant_id, v.code, v.name, v.type, v.subtype, v.nb, true
FROM chart_of_accounts c
CROSS JOIN (VALUES
  ('4640', 'Insurance Claim Proceeds', 'REVENUE', 'OTHER_REVENUE',     'CREDIT'),
  ('5740', 'Insurance Expense',        'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT')
) AS v(code, name, type, subtype, nb)
ON CONFLICT (tenant_id, code) DO NOTHING;
