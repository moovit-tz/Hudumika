import type { GovApproverStep, GovConformance, GovSeverity } from '../../db/client.js';
import { DEVIATIONS, type DeviationCode } from './catalog.js';
import { qualifies, type ApproverProfile, type ResolvedRule } from './authority.service.js';

/** Procurement facts an adapter snapshots from the source record. Absent = not applicable or not known. */
export interface ProcurementFacts {
  tender?: {
    rfq_id: string; rfq_number?: string; deadline?: string | null; awarded_at?: string | null;
    award_reason?: string | null; awarded_supplier_id?: string | null;
    quotes: { supplier_id: string; supplier_name?: string; amount: number | null; currency?: string; recorded_at?: string | null; awarded?: boolean }[];
  } | null;
  request?: { id: string; ref?: string; status?: string; approved_at?: string | null } | null;
  supplier_status?: string | null;
  /** Same supplier, same decision type, within the rule's split window, excluding this decision. */
  related_spend?: { total: number; count: number; window_days: number } | null;
  tender_threshold?: number | null;
}

export interface EvalDecision {
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'cancelled';
  requester_id: string | null;
  entity_id: string | null;
  amount: number | null;
  currency: string | null;
  executed_at: string | Date | null;
  reconstructed: boolean;
  facts: ProcurementFacts & Record<string, unknown>;
}
export interface EvalApproval { user_id: string | null; decision: 'approved' | 'rejected' | 'executed'; decided_at: string | Date }
export interface EvalContext {
  rule: ResolvedRule | null;
  reserved: ResolvedRule[];
  resolutionReason?: 'no_rule' | 'currency_mismatch';
  profiles: Map<string, ApproverProfile>;
  ancestors: string[];
  rootEntityIds: Set<string>;
}
export interface Finding { code: DeviationCode; severity: GovSeverity; summary: string; detail: Record<string, unknown> }
export interface EvalResult { conformance: GovConformance; findings: Finding[]; unverified: string[] }

const t = (v: string | Date | null | undefined) => (v ? new Date(v).getTime() : null);
const find = (code: DeviationCode, summary: string, detail: Record<string, unknown> = {}): Finding =>
  ({ code, severity: DEVIATIONS[code].severity, summary, detail });

/** Steps from the governing rule plus every reserved rule above it, so a local rule can't drop a group sign-off. */
export function effectiveSteps(ctx: EvalContext): { step: GovApproverStep; rule: string }[] {
  const out: { step: GovApproverStep; rule: string }[] = [];
  for (const r of [ctx.rule!, ...ctx.reserved]) for (const step of r.approvers) out.push({ step, rule: `${r.rule_code} v${r.version}` });
  return out;
}
function strictestTender(ctx: EvalContext) {
  const tenders = [ctx.rule!, ...ctx.reserved].map(r => r.process?.tender).filter(Boolean) as NonNullable<ResolvedRule['process']['tender']>[];
  if (!tenders.length) return null;
  return {
    min_quotes: Math.max(...tenders.map(x => x.min_quotes ?? 0)),
    lowest_or_reason: tenders.some(x => x.lowest_or_reason),
    respect_deadline: tenders.some(x => x.respect_deadline),
  };
}

/**
 * Judges one decision against the rules that govern it.
 * Missing evidence is listed as unverified, never turned into a finding on
 * its own; a reconstructed record with no approval trail is reported as
 * "No approval recorded", which is what the books actually show.
 */
export function evaluate(d: EvalDecision, approvals: EvalApproval[], ctx: EvalContext): EvalResult {
  const findings: Finding[] = [];
  const unverified: string[] = [];
  // Nothing was acted on; with no rule there was nothing to follow either.
  if (d.status === 'cancelled') return { conformance: ctx.rule ? 'followed' : 'not_governed', findings, unverified };
  if (!ctx.rule) {
    if (ctx.resolutionReason === 'currency_mismatch') unverified.push(`The amount is in ${d.currency} and the rules are in another currency, with no published exchange rate for that date, so its band can't be checked.`);
    return { conformance: unverified.length ? 'unverified' : 'not_governed', findings, unverified };
  }
  const approved = approvals.filter(a => a.decision === 'approved' && a.user_id);
  const decided = d.status === 'approved' || d.status === 'executed' || d.status === 'rejected';

  // ── Approvals ──
  if (d.requester_id && approved.some(a => a.user_id === d.requester_id)) {
    findings.push(find('APPR_SELF', 'The person who raised it also approved it.', { requester_id: d.requester_id }));
  }
  const steps = effectiveSteps(ctx);
  const used = new Set<string>();
  const unmet: { step: GovApproverStep; rule: string; have: number }[] = [];
  let reuseWouldHelp = false;
  for (const { step, rule } of steps) {
    const eligible = approved.filter(a => a.user_id !== d.requester_id && qualifies(step, ctx.profiles.get(a.user_id!), d.entity_id, ctx.ancestors, ctx.rootEntityIds));
    const fresh = ctx.rule.distinct_people ? eligible.filter(a => !used.has(a.user_id!)) : eligible;
    const take = [...new Set(fresh.map(a => a.user_id!))].slice(0, step.count);
    take.forEach(id => used.add(id));
    if (take.length < step.count) {
      if (ctx.rule.distinct_people && new Set(eligible.map(a => a.user_id)).size >= step.count) reuseWouldHelp = true;
      unmet.push({ step, rule, have: take.length });
    }
  }
  if (unmet.length && (decided || d.executed_at)) {
    // One finding per code: the summary names every missing step.
    const noTrail = approved.length === 0;
    const describe = (list: typeof unmet) => list.map(u => `${u.step.label}${u.step.count > 1 ? ` ×${u.step.count}` : ''}`).join(', ');
    const detailOf = (list: typeof unmet) => ({ steps: list.map(u => ({ step: u.step.label, rule: u.rule, required: u.step.count, counted: u.have })) });
    const central = unmet.filter(u => u.step.scope === 'group');
    const local = unmet.filter(u => u.step.scope !== 'group');
    if (central.length) findings.push(find('CENTRAL_SIGNOFF_MISSING', `Group sign-off required: ${describe(central)}.`, detailOf(central)));
    if (local.length) findings.push(find('APPR_MISSING', noTrail && d.reconstructed ? `No approval recorded. Required: ${describe(local)}.` : `Approval missing: ${describe(local)}.`, detailOf(local)));
    const outsiders = approved.filter(a => a.user_id !== d.requester_id && !steps.some(s => qualifies(s.step, ctx.profiles.get(a.user_id!), d.entity_id, ctx.ancestors, ctx.rootEntityIds)));
    if (outsiders.length) findings.push(find('APPR_OUT_OF_AUTHORITY', 'Approved by someone the authority matrix does not name for this decision.', { user_ids: [...new Set(outsiders.map(a => a.user_id))] }));
    if (reuseWouldHelp) findings.push(find('APPR_NOT_DISTINCT', 'The same person would have to count for more than one required approval.', {}));
  }
  const lastApproval = Math.max(0, ...approved.map(a => t(a.decided_at) ?? 0));
  const executed = t(d.executed_at);
  if (executed && lastApproval && executed < lastApproval) {
    findings.push(find('APPR_AFTER_EXECUTION', 'It was acted on before the approval was given.', { executed_at: d.executed_at, approved_at: new Date(lastApproval).toISOString() }));
  }

  // ── Procurement process ──
  const tender = strictestTender(ctx);
  const f = d.facts ?? {};
  if (f.supplier_status === 'blocked') findings.push(find('PROC_BLOCKED_SUPPLIER', 'The supplier is marked blocked.', {}));
  if (tender) {
    if (!f.tender) {
      findings.push(find('PROC_NO_TENDER', `No tender found; the guideline requires ${tender.min_quotes || 'competitive'} quotes at this amount.`, { min_quotes: tender.min_quotes }));
    } else {
      const quotes = f.tender.quotes ?? [];
      if (tender.min_quotes && quotes.length < tender.min_quotes) {
        findings.push(find('PROC_TOO_FEW_QUOTES', `${quotes.length} quote${quotes.length === 1 ? '' : 's'} received; ${tender.min_quotes} required.`, { received: quotes.length, required: tender.min_quotes }));
      }
      if (tender.lowest_or_reason) {
        const priced = quotes.filter(q => q.amount !== null && (!q.currency || !d.currency || q.currency === d.currency));
        const winner = quotes.find(q => q.awarded) ?? quotes.find(q => q.supplier_id === f.tender!.awarded_supplier_id);
        if (winner && winner.amount !== null && priced.length > 1) {
          const lowest = Math.min(...priced.map(q => q.amount!));
          if (winner.amount > lowest && !f.tender.award_reason?.trim()) {
            findings.push(find('PROC_NOT_LOWEST_NO_REASON', `Awarded at ${winner.amount.toLocaleString('en-US')}; the lowest quote was ${lowest.toLocaleString('en-US')}. No reason recorded.`, { awarded: winner.amount, lowest }));
          }
        } else if (!winner) unverified.push('The tender has no awarded quote recorded.');
      }
      if (tender.respect_deadline && f.tender.deadline) {
        const deadlineEnd = new Date(`${String(f.tender.deadline).slice(0, 10)}T23:59:59`).getTime();
        const late = quotes.filter(q => t(q.recorded_at) && t(q.recorded_at)! > deadlineEnd);
        if (late.length) findings.push(find('PROC_QUOTE_AFTER_DEADLINE', `${late.length} quote${late.length === 1 ? ' was' : 's were'} recorded after the ${String(f.tender.deadline).slice(0, 10)} deadline.`, { suppliers: late.map(q => q.supplier_name ?? q.supplier_id) }));
        const awarded = t(f.tender.awarded_at);
        if (awarded && awarded < new Date(`${String(f.tender.deadline).slice(0, 10)}T00:00:00`).getTime()) findings.push(find('PROC_AWARD_BEFORE_DEADLINE', 'Awarded before the submission deadline closed.', { deadline: f.tender.deadline, awarded_at: f.tender.awarded_at }));
      }
    }
  }
  if (!tender && f.related_spend && f.tender_threshold && d.amount !== null && d.amount < f.tender_threshold && f.related_spend.total + d.amount >= f.tender_threshold) {
    findings.push(find('PROC_SPLIT_ORDER', `Together with ${f.related_spend.count} other order${f.related_spend.count === 1 ? '' : 's'} to the same supplier in ${f.related_spend.window_days} days, the total reaches the tender limit.`, { combined: f.related_spend.total + d.amount, threshold: f.tender_threshold }));
  }
  if (f.request && ctx.rule.process?.require_request_approval) {
    const reqApproved = t(f.request.approved_at);
    if (!reqApproved && f.request.status !== 'APPROVED' && f.request.status !== 'RFQ_ISSUED' && f.request.status !== 'PO_CREATED') findings.push(find('PROC_PO_BEFORE_REQUEST_APPROVAL', 'The purchase request was never approved.', { request: f.request.ref }));
    else if (reqApproved && executed && executed < reqApproved) findings.push(find('PROC_PO_BEFORE_REQUEST_APPROVAL', 'The order was issued before the purchase request was approved.', { request: f.request.ref }));
  }

  const conformance: GovConformance = findings.length ? 'deviated'
    : (!decided && !d.executed_at) ? 'pending'
    : unverified.length ? 'unverified' : 'followed';
  return { conformance, findings, unverified };
}
