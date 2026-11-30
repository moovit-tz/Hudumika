import type { GovApproverStep, GovProcessRequirement } from '../../db/client.js';

/**
 * Illustrative starting point, inserted as drafts only. Amounts are internal
 * settings each group sets for itself (TZS, tax inclusive), not a legal
 * requirement. Nothing here applies until someone submits and activates it.
 */
const BUDGET_OWNER: GovApproverStep = { label: 'Budget owner', roles: ['MANAGER'], permission: 'governance.approve', count: 1 };
const FINANCE_MANAGER: GovApproverStep = { label: 'Finance manager', roles: ['FINANCE'], permission: 'governance.approve', count: 1 };
const FINANCE_DIRECTOR: GovApproverStep = { label: 'Finance director', roles: ['ADMIN', 'TENANT_ADMIN'], count: 1 };
const CHIEF_EXECUTIVE: GovApproverStep = { label: 'Chief executive', roles: ['TENANT_ADMIN'], count: 1, scope: 'group' };
const TENDER: GovProcessRequirement = { tender: { min_quotes: 3, lowest_or_reason: true, respect_deadline: true }, split_window_days: 30 };
const NOTE = 'Starter rule — example amounts. Adjust to your delegation of authority before activating.';

export const STARTER_RULES: { rule_code: string; name: string; decision_type: string; min_amount?: number; max_amount?: number; approvers: GovApproverStep[]; reserved?: boolean; process?: GovProcessRequirement; notes: string }[] = [
  { rule_code: 'PUR-1', name: 'Purchases up to TZS 500,000', decision_type: 'purchase_order', min_amount: 0, max_amount: 500_000, approvers: [BUDGET_OWNER], process: { split_window_days: 30 }, notes: NOTE },
  { rule_code: 'PUR-2', name: 'Purchases TZS 500,001 – 5,000,000', decision_type: 'purchase_order', min_amount: 500_000.01, max_amount: 5_000_000, approvers: [BUDGET_OWNER, FINANCE_MANAGER], process: { split_window_days: 30 }, notes: NOTE },
  { rule_code: 'PUR-3', name: 'Purchases TZS 5,000,001 – 25,000,000 (tender)', decision_type: 'purchase_order', min_amount: 5_000_000.01, max_amount: 25_000_000, approvers: [BUDGET_OWNER, FINANCE_DIRECTOR], process: TENDER, notes: NOTE },
  { rule_code: 'PUR-4', name: 'Purchases above TZS 25,000,000 (tender, group sign-off)', decision_type: 'purchase_order', min_amount: 25_000_000.01, approvers: [FINANCE_DIRECTOR, CHIEF_EXECUTIVE], reserved: true, process: TENDER, notes: NOTE },
  { rule_code: 'REQ-1', name: 'Purchase requests', decision_type: 'purchase_request', approvers: [BUDGET_OWNER], notes: NOTE },
  { rule_code: 'BILL-1', name: 'Supplier bills up to TZS 5,000,000', decision_type: 'supplier_bill', min_amount: 0, max_amount: 5_000_000, approvers: [FINANCE_MANAGER], notes: NOTE },
  { rule_code: 'BILL-2', name: 'Supplier bills above TZS 5,000,000', decision_type: 'supplier_bill', min_amount: 5_000_000.01, approvers: [FINANCE_MANAGER, FINANCE_DIRECTOR], notes: NOTE },
  { rule_code: 'PETTY-1', name: 'Petty cash withdrawals', decision_type: 'petty_cash', approvers: [{ label: 'Wallet approver', roles: ['MANAGER', 'FINANCE'], permission: 'governance.approve', count: 1 }], notes: NOTE },
  { rule_code: 'POL-1', name: 'Policy and authority-matrix changes', decision_type: 'policy_change', approvers: [{ label: 'Administrator other than the author', roles: ['ADMIN', 'TENANT_ADMIN'], permission: 'governance.approve', count: 1 }], notes: NOTE },
];
