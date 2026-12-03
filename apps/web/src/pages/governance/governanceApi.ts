import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api.js';

export const G = '/v1/comply/governance';

export type Conformance = 'followed' | 'deviated' | 'pending' | 'unverified' | 'not_governed';
export type Severity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export interface ApproverStep { label: string; roles?: string[]; permission?: string | null; user_ids?: string[]; count: number; scope?: 'entity' | 'group' }
export interface Rule {
  id: string; rule_code: string; version: number; name: string; decision_type: string;
  scope_entity_id: string | null; include_children: boolean; department_id: string | null;
  min_amount: string | number | null; max_amount: string | number | null; currency: string;
  approvers: ApproverStep[]; distinct_people: boolean; reserved: boolean;
  process: { tender?: { min_quotes?: number; lowest_or_reason?: boolean; respect_deadline?: boolean } | null; split_window_days?: number; require_request_approval?: boolean };
  notes: string | null; status: 'draft' | 'pending_approval' | 'active' | 'retired';
  effective_from: string | null; effective_to: string | null;
  created_by: string | null; created_by_name?: string | null; activated_by_name?: string | null; activated_at: string | null;
}
export interface DecisionRow {
  id: string; decision_number: string; decision_type: string; source_app: string; source_type: string; source_id: string; source_ref: string | null;
  title: string; amount: number | null; currency: string | null; counterparty_name: string | null; counterparty_id: string | null;
  status: string; conformance: Conformance; rule_code: string | null; rule_version: number | null;
  requested_at: string; executed_at: string | null; reconstructed: boolean;
  entity_id: string | null; department_id: string | null; requester_id: string | null;
  requester_name: string | null; entity_name: string | null; department_name: string | null;
  open_deviations: number; top_severity: Severity | null;
}
export interface Deviation { id: string; code: string; severity: Severity; summary: string; detail: Record<string, unknown>; status: string; resolution: string | null; exception_expires_at: string | null; resolved_by_name: string | null; resolved_at: string | null; created_at: string }
export interface Approval { id: string; user_id: string | null; user_name: string | null; role_at_time: string | null; step_label: string | null; decision: string; comment: string | null; source: string; decided_at: string }
export interface DecisionDetail extends Omit<DecisionRow, 'open_deviations' | 'top_severity'> {
  description: string | null; justification: string | null; facts: Record<string, any>; decided_at: string | null;
  approvals: Approval[]; deviations: Deviation[]; rule: Rule | null; policy_changes: PolicyChange[];
  /** Steps the viewer can sign (empty = not an approver here), and what still blocks it going ahead. */
  can_sign: string[]; still_needed: string[];
}
export interface PolicyChange { id: string; area: string; key: string; entity_id: string | null; before_value: unknown; after_value: unknown; changed_by: string | null; changed_by_name: string | null; approval_decision_id: string | null; decision_number?: string | null; conformance?: Conformance | null; created_at: string }
export interface Meta {
  decision_types: { id: string; label: string; department: string }[];
  deviations: { code: string; severity: Severity; label: string }[];
  entities: { id: string; legal_name: string; short_name: string | null; entity_type: string; parent_entity_id: string | null; country_code: string; currency: string; region: string | null }[];
  departments: { id: string; name: string; entity_id: string | null }[];
  can: { manage_rules: boolean; approve: boolean; resolve: boolean };
}

export const CONFORMANCE: Record<Conformance, { label: string; variant: 'success' | 'error' | 'info' | 'warning' | 'gray'; hint: string }> = {
  followed: { label: 'Followed', variant: 'success', hint: 'Every required step and approval is on record.' },
  deviated: { label: 'Deviated', variant: 'error', hint: 'At least one rule was not followed.' },
  pending: { label: 'Pending', variant: 'info', hint: 'Still waiting for approval or action.' },
  unverified: { label: 'Unverified', variant: 'warning', hint: 'Evidence needed for the check is missing.' },
  not_governed: { label: 'No rule', variant: 'gray', hint: 'No active rule covers this kind or amount yet.' },
};
export const SEVERITY: Record<Severity, { label: string; variant: 'error' | 'warning' | 'gray' }> = {
  CRITICAL: { label: 'Critical', variant: 'error' }, HIGH: { label: 'High', variant: 'error' },
  MEDIUM: { label: 'Medium', variant: 'warning' }, LOW: { label: 'Low', variant: 'gray' },
};
export const RULE_STATUS: Record<Rule['status'], { label: string; variant: 'success' | 'info' | 'gray' | 'warning' }> = {
  active: { label: 'Active', variant: 'success' }, pending_approval: { label: 'Awaiting approval', variant: 'warning' },
  draft: { label: 'Draft', variant: 'gray' }, retired: { label: 'Retired', variant: 'gray' },
};
export const SOURCE_APP: Record<string, string> = { finops: 'FinOps', projects: 'Projects', complyos: 'Custodia', petti: 'Petti', hr: 'NexusHR', ondi: 'Ondi' };

/** Deep link to the record a decision came from, when the app has a page for it. */
export function sourceLink(d: { source_app: string; source_type: string; source_id: string }): string | null {
  if (d.source_app === 'finops' && d.source_type === 'purchase_order') return `/finance/purchase-orders/${d.source_id}`;
  if (d.source_app === 'complyos' && d.source_type === 'authority_rule') return `/complyos/governance/rules/${d.source_id}`;
  if (d.source_app === 'finops' && d.source_type === 'supplier_bill') return `/finance/bills/${d.source_id}`;
  if (d.source_app === 'petti') return '/petti';
  return null;
}

export const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
export const fmtDate = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fmtDateTime = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

export function useGovMeta() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); apiFetch(`${G}/meta`).then(setMeta).catch(e => setError(e instanceof Error ? e.message : 'Could not load governance settings.')); }, []);
  useEffect(load, [load]);
  return { meta, error, reload: load };
}
export const typeLabel = (meta: Meta | null, id: string) => meta?.decision_types.find(t => t.id === id)?.label ?? id.replace(/_/g, ' ');
export const entityLabel = (meta: Meta | null, id: string | null) => (id ? meta?.entities.find(e => e.id === id)?.short_name || meta?.entities.find(e => e.id === id)?.legal_name || 'Unknown entity' : 'Group-wide');
