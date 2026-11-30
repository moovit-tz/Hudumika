import type { GovSeverity } from '../../db/client.js';

/** Every kind of decision the register knows, with the department that usually owns it. */
export const DECISION_TYPES = {
  purchase_order: { label: 'Purchase order', department: 'Procurement' },
  purchase_request: { label: 'Purchase request', department: 'Procurement' },
  tender_award: { label: 'Tender award', department: 'Procurement' },
  supplier_bill: { label: 'Supplier bill', department: 'Finance' },
  payment: { label: 'Payment', department: 'Finance' },
  petty_cash: { label: 'Petty cash', department: 'Finance' },
  petty_cash_topup: { label: 'Petty cash top-up', department: 'Finance' },
  expense: { label: 'Expense', department: 'Finance' },
  payroll_run: { label: 'Payroll run', department: 'Finance' },
  manual_journal: { label: 'Manual journal', department: 'Finance' },
  hire: { label: 'Hiring', department: 'People' },
  role_change: { label: 'Role change', department: 'People' },
  leave: { label: 'Leave', department: 'People' },
  timesheet: { label: 'Timesheet', department: 'People' },
  access_grant: { label: 'Access or authority grant', department: 'Governance' },
  policy_change: { label: 'Policy change', department: 'Governance' },
  project_change: { label: 'Project change or variation', department: 'Operations' },
  contract: { label: 'Contract', department: 'Legal' },
  legal_settlement: { label: 'Legal settlement', department: 'Legal' },
  marketing_campaign: { label: 'Marketing campaign', department: 'Marketing' },
  sales_discount: { label: 'Sales discount or pricing', department: 'Sales' },
  investment: { label: 'Investment or capital spend', department: 'Investment' },
  risk_acceptance: { label: 'Risk acceptance', department: 'Risk' },
  board_resolution: { label: 'Board resolution', department: 'Governance' },
  other: { label: 'Other decision', department: 'Other' },
} as const;
export type DecisionType = keyof typeof DECISION_TYPES;
export const DECISION_TYPE_IDS = Object.keys(DECISION_TYPES) as DecisionType[];

/** Deviation codes: what went wrong, how serious it is by default, and the plain-language label. */
export const DEVIATIONS = {
  PROC_NO_TENDER: { severity: 'HIGH', label: 'No tender for a purchase that required one' },
  PROC_TOO_FEW_QUOTES: { severity: 'MEDIUM', label: 'Fewer quotes than the guideline requires' },
  PROC_NOT_LOWEST_NO_REASON: { severity: 'HIGH', label: 'Not awarded to the lowest quote, and no reason recorded' },
  PROC_QUOTE_AFTER_DEADLINE: { severity: 'MEDIUM', label: 'Quote recorded after the submission deadline' },
  PROC_AWARD_BEFORE_DEADLINE: { severity: 'MEDIUM', label: 'Awarded before the submission deadline closed' },
  PROC_SPLIT_ORDER: { severity: 'MEDIUM', label: 'Possible split purchase below the tender limit' },
  PROC_BLOCKED_SUPPLIER: { severity: 'HIGH', label: 'Supplier is blocked' },
  PROC_PO_BEFORE_REQUEST_APPROVAL: { severity: 'MEDIUM', label: 'Order issued before the purchase request was approved' },
  APPR_MISSING: { severity: 'HIGH', label: 'Required approval missing' },
  APPR_SELF: { severity: 'HIGH', label: 'Requester approved their own decision' },
  APPR_NOT_DISTINCT: { severity: 'MEDIUM', label: 'One person counted for two approvals' },
  APPR_OUT_OF_AUTHORITY: { severity: 'HIGH', label: 'Approved by someone without authority for it' },
  APPR_AFTER_EXECUTION: { severity: 'HIGH', label: 'Acted on before it was approved' },
  CENTRAL_SIGNOFF_MISSING: { severity: 'HIGH', label: 'Group sign-off missing on a reserved decision' },
  POLICY_CHANGE_UNAPPROVED: { severity: 'MEDIUM', label: 'Policy changed without approval' },
} as const satisfies Record<string, { severity: GovSeverity; label: string }>;
export type DeviationCode = keyof typeof DEVIATIONS;
