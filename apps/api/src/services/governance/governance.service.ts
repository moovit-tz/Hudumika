import { sql, type Transaction } from 'kysely';
import { withTenant, type Database, type GovDecisionStatus } from '../../db/client.js';
import { emitDomainEvent } from '../domain-events.service.js';
import { approverProfiles, entityAncestry, qualifies, resolveRule } from './authority.service.js';
import { evaluate, effectiveSteps, type EvalApproval, type EvalContext, type EvalDecision } from './conformance.js';
import { DEVIATIONS } from './catalog.js';

type Trx = Transaction<Database>;

export interface DecisionInput {
  decisionType: string;
  sourceApp: string;
  sourceType: string;
  sourceId: string;
  sourceRef?: string | null;
  title: string;
  description?: string | null;
  justification?: string | null;
  entityId?: string | null;
  siteId?: string | null;
  departmentId?: string | null;
  amount?: number | null;
  currency?: string | null;
  counterparty?: { type: string; id?: string | null; name?: string | null } | null;
  requesterId?: string | null;
  status: GovDecisionStatus;
  facts?: Record<string, unknown>;
  attachments?: unknown[];
  requestedAt?: Date | string | null;
  decidedAt?: Date | string | null;
  executedAt?: Date | string | null;
  /** True when rebuilt from history rather than captured as it happened. */
  reconstructed?: boolean;
}
export interface ApprovalInput {
  userId: string | null;
  userName?: string | null;
  role?: string | null;
  stepLabel?: string | null;
  decision: 'approved' | 'rejected' | 'executed';
  comment?: string | null;
  decidedAt?: Date | string | null;
  source?: string;
}

const asDate = (v: Date | string | null | undefined) => (v ? new Date(v) : null);

async function nextDecisionNumber(trx: Trx, tenantId: string): Promise<string> {
  // Serialise numbering per tenant; MAX-based so a deleted row never causes a reused number.
  await sql`SELECT pg_advisory_xact_lock(hashtext(${tenantId + ':gov_decisions'}))`.execute(trx);
  const row = await trx.selectFrom('gov_decisions')
    .select(sql<string>`COALESCE(MAX(NULLIF(regexp_replace(decision_number, '\\D', '', 'g'), '')::bigint), 0)`.as('n'))
    .where('tenant_id', '=', tenantId).executeTakeFirst();
  return `GOV-${String(Number(row?.n ?? 0) + 1).padStart(6, '0')}`;
}

export const GovernanceService = {
  /**
   * Creates or updates the register entry for a source record (idempotent on
   * source_app + source_type + source_id), replaces its approvals when given,
   * and re-runs the conformance check. Call inside the source action's own
   * transaction so the record can't be skipped.
   */
  async recordDecision(trx: Trx, tenantId: string, input: DecisionInput, approvals?: ApprovalInput[]): Promise<{ id: string; decision_number: string }> {
    const existing = await trx.selectFrom('gov_decisions').select(['id', 'decision_number', 'reconstructed'])
      .where('tenant_id', '=', tenantId).where('source_app', '=', input.sourceApp)
      .where('source_type', '=', input.sourceType).where('source_id', '=', input.sourceId).executeTakeFirst();
    const values = {
      decision_type: input.decisionType,
      source_ref: input.sourceRef ?? null,
      title: input.title,
      description: input.description ?? null,
      justification: input.justification ?? null,
      entity_id: input.entityId ?? null,
      site_id: input.siteId ?? null,
      department_id: input.departmentId ?? null,
      amount: input.amount ?? null,
      currency: input.currency ?? null,
      counterparty_type: input.counterparty?.type ?? null,
      counterparty_id: input.counterparty?.id ?? null,
      counterparty_name: input.counterparty?.name ?? null,
      requester_id: input.requesterId ?? null,
      status: input.status,
      facts: JSON.stringify(input.facts ?? {}) as any,
      attachments: JSON.stringify(input.attachments ?? []) as any,
      decided_at: asDate(input.decidedAt),
      executed_at: asDate(input.executedAt),
      updated_at: new Date(),
    };
    let id: string, decision_number: string;
    if (existing) {
      // A live capture upgrades a reconstructed row; a backfill never downgrades a live one.
      await trx.updateTable('gov_decisions').set({ ...values, reconstructed: existing.reconstructed && !!input.reconstructed })
        .where('id', '=', existing.id).where('tenant_id', '=', tenantId).execute();
      id = existing.id; decision_number = existing.decision_number;
    } else {
      decision_number = await nextDecisionNumber(trx, tenantId);
      const row = await trx.insertInto('gov_decisions').values({
        ...values, tenant_id: tenantId, decision_number,
        source_app: input.sourceApp, source_type: input.sourceType, source_id: input.sourceId,
        reconstructed: !!input.reconstructed,
        requested_at: asDate(input.requestedAt) ?? new Date(),
      }).returning('id').executeTakeFirstOrThrow();
      id = row.id;
    }
    if (approvals) {
      await trx.deleteFrom('gov_decision_approvals').where('decision_id', '=', id).where('tenant_id', '=', tenantId).execute();
      for (const a of approvals) await this.addApproval(trx, tenantId, id, a, false);
    }
    await this.evaluate(trx, tenantId, id);
    return { id, decision_number };
  },

  async addApproval(trx: Trx, tenantId: string, decisionId: string, a: ApprovalInput, reevaluate = true) {
    let name = a.userName ?? null, role = a.role ?? null;
    if (a.userId && (!name || !role)) {
      const u = await trx.selectFrom('users').select(['name', 'role']).where('id', '=', a.userId).where('tenant_id', '=', tenantId).executeTakeFirst();
      name ??= u?.name ?? null; role ??= u?.role ?? null;
    }
    await trx.insertInto('gov_decision_approvals').values({
      tenant_id: tenantId, decision_id: decisionId, user_id: a.userId, user_name: name, role_at_time: role,
      step_label: a.stepLabel ?? null, decision: a.decision, comment: a.comment ?? null,
      source: a.source ?? 'app', decided_at: asDate(a.decidedAt) ?? new Date(),
    }).onConflict(oc => oc.doNothing()).execute();
    if (reevaluate) await this.evaluate(trx, tenantId, decisionId);
  },

  /** Everything the check needs for one decision: the row, its approvals, the rules that govern it and who can sign. */
  async context(trx: Trx, tenantId: string, decisionId: string, extraUserIds: string[] = []) {
    const d = await trx.selectFrom('gov_decisions').selectAll().where('id', '=', decisionId).where('tenant_id', '=', tenantId).executeTakeFirstOrThrow();
    const approvals = await trx.selectFrom('gov_decision_approvals').select(['user_id', 'decision', 'decided_at'])
      .where('decision_id', '=', decisionId).where('tenant_id', '=', tenantId).execute();
    const amount = d.amount === null ? null : Number(d.amount);
    const resolution = await resolveRule(trx, tenantId, {
      decisionType: d.decision_type, entityId: d.entity_id, departmentId: d.department_id,
      amount, currency: d.currency, at: d.requested_at,
    });
    const ancestorsOf = await entityAncestry(trx, tenantId);
    const roots = await trx.selectFrom('tenant_entities').select('id').where('tenant_id', '=', tenantId).where('parent_entity_id', 'is', null).execute();
    const profiles = await approverProfiles(trx, tenantId, [...approvals.map(a => a.user_id!).filter(Boolean), ...extraUserIds]);
    const facts = (typeof d.facts === 'string' ? JSON.parse(d.facts) : d.facts) as any;
    const ctx: EvalContext = {
      rule: resolution.rule, reserved: resolution.reserved, resolutionReason: resolution.reason,
      profiles, ancestors: ancestorsOf(d.entity_id), rootEntityIds: new Set(roots.map(r => r.id)),
    };
    const input: EvalDecision = {
      status: d.status, requester_id: d.requester_id, entity_id: d.entity_id, amount, currency: d.currency,
      executed_at: d.executed_at, reconstructed: d.reconstructed, facts,
    };
    return { d, approvals: approvals as EvalApproval[], resolution, ctx, input, facts, amount };
  },

  /** Re-runs the check for one decision and stores the result. Resolved deviations keep their resolution. */
  async evaluate(trx: Trx, tenantId: string, decisionId: string) {
    const { d, approvals, resolution, ctx, input, facts, amount } = await this.context(trx, tenantId, decisionId);
    const result = evaluate(input, approvals, ctx);

    const current = await trx.selectFrom('gov_deviations').select(['id', 'code', 'status'])
      .where('decision_id', '=', decisionId).where('tenant_id', '=', tenantId).execute();
    const found = new Set(result.findings.map(f => f.code));
    const stale = current.filter(c => c.status === 'open' && !found.has(c.code as any)).map(c => c.id);
    if (stale.length) await trx.deleteFrom('gov_deviations').where('id', 'in', stale).where('tenant_id', '=', tenantId).execute();
    const raised: string[] = [];
    for (const f of result.findings) {
      const prior = current.find(c => c.code === f.code);
      if (prior) {
        await trx.updateTable('gov_deviations').set({ summary: f.summary, detail: JSON.stringify(f.detail) as any, severity: f.severity, updated_at: new Date() })
          .where('id', '=', prior.id).where('tenant_id', '=', tenantId).execute();
      } else {
        // A concurrent re-check may have inserted it a moment ago: update instead of failing.
        await trx.insertInto('gov_deviations').values({ tenant_id: tenantId, decision_id: decisionId, code: f.code, severity: f.severity, summary: f.summary, detail: JSON.stringify(f.detail) as any })
          .onConflict(oc => oc.columns(['decision_id', 'code']).doUpdateSet({ summary: f.summary, detail: JSON.stringify(f.detail) as any, severity: f.severity, updated_at: new Date() })).execute();
        if (!d.reconstructed && (f.severity === 'HIGH' || f.severity === 'CRITICAL')) raised.push(f.code);
      }
    }
    // How the amount was placed in the rule's band when it was in another currency.
    const factsOut = { ...facts, _unverified: result.unverified, _fx: resolution.fx ?? null };
    await trx.updateTable('gov_decisions').set({
      conformance: result.conformance, rule_id: resolution.rule?.id ?? null,
      rule_code: resolution.rule?.rule_code ?? null, rule_version: resolution.rule?.version ?? null,
      facts: JSON.stringify(factsOut) as any, evaluated_at: new Date(),
    }).where('id', '=', decisionId).where('tenant_id', '=', tenantId).execute();

    // Live HIGH/CRITICAL findings go to Zentra through the trusted domain-event outbox.
    if (raised.length) {
      await trx.updateTable('gov_deviations').set({ signal_raised: true })
        .where('decision_id', '=', decisionId).where('tenant_id', '=', tenantId).where('code', 'in', raised).execute();
      await emitDomainEvent(trx, tenantId, {
        type: 'governance.deviation_raised', sourceApp: 'complyos', entityType: 'gov_decision', entityId: decisionId,
        payload: {
          decision_number: d.decision_number, decision_type: d.decision_type, codes: raised, labels: raised.map(c => DEVIATIONS[c as keyof typeof DEVIATIONS]?.label),
          // Flat fields Zentra's bridge passes through (arrays are dropped there).
          deviation: raised.join(', ').slice(0, 120), severity: result.findings.some(f => f.severity === 'CRITICAL') ? 'CRITICAL' : 'HIGH',
          amount, currency: d.currency, entity_id: d.entity_id,
        },
      });
    }
    return result;
  },

  /**
   * Would acting on this decision now break the rules? Judged as if it were
   * approved and about to be acted on: missing approvals, a missing group
   * sign-off and a missing or non-compliant tender block it, unless an
   * approver has recorded an exception (or a false positive) for that issue.
   */
  async gate(trx: Trx, tenantId: string, decisionId: string): Promise<{ blocked: boolean; reasons: string[]; approvalsMissing: boolean; decision_number: string; decision_id: string }> {
    const { d, approvals, ctx, input } = await this.context(trx, tenantId, decisionId);
    if (!ctx.rule) return { blocked: false, reasons: [], approvalsMissing: false, decision_number: d.decision_number, decision_id: d.id };
    const result = evaluate({ ...input, status: 'approved', executed_at: null }, approvals, ctx);
    const blocking = new Set(['APPR_MISSING', 'CENTRAL_SIGNOFF_MISSING', 'APPR_NOT_DISTINCT', 'PROC_NO_TENDER', 'PROC_TOO_FEW_QUOTES', 'PROC_NOT_LOWEST_NO_REASON', 'PROC_BLOCKED_SUPPLIER']);
    const approvalCodes = new Set(['APPR_MISSING', 'CENTRAL_SIGNOFF_MISSING', 'APPR_NOT_DISTINCT']);
    const today = new Date().toISOString().slice(0, 10);
    const dayOf = (v: unknown) => String(v instanceof Date ? v.toISOString() : v).slice(0, 10);
    const waived = new Set((await trx.selectFrom('gov_deviations').select(['code', 'status', 'exception_expires_at'])
      .where('decision_id', '=', d.id).where('tenant_id', '=', tenantId).execute())
      .filter(v => v.status === 'false_positive' || (v.status === 'accepted_exception' && (!v.exception_expires_at || dayOf(v.exception_expires_at) >= today)))
      .map(v => v.code));
    const open = result.findings.filter(f => blocking.has(f.code) && !waived.has(f.code));
    return {
      blocked: open.length > 0, reasons: open.map(f => f.summary), approvalsMissing: open.some(f => approvalCodes.has(f.code)),
      decision_number: d.decision_number, decision_id: d.id,
    };
  },

  /** Steps of the governing rules this person can sign for this decision (empty = not an approver here). */
  async signableSteps(trx: Trx, tenantId: string, decisionId: string, userId: string) {
    const { d, ctx } = await this.context(trx, tenantId, decisionId, [userId]);
    if (!ctx.rule || d.requester_id === userId) return [];
    return effectiveSteps(ctx).filter(s => qualifies(s.step, ctx.profiles.get(userId), d.entity_id, ctx.ancestors, ctx.rootEntityIds)).map(s => s.step.label);
  },

  /** An approver signs or rejects a pending decision; it becomes approved once every required step is met. */
  async decide(trx: Trx, tenantId: string, decisionId: string, userId: string, decision: 'approved' | 'rejected', comment?: string | null) {
    const d = await trx.selectFrom('gov_decisions').select(['id', 'status', 'requester_id']).where('id', '=', decisionId).where('tenant_id', '=', tenantId).forUpdate().executeTakeFirst();
    if (!d) return { error: 404 as const, message: 'Decision not found.' };
    if (d.requester_id === userId) return { error: 403 as const, message: 'You raised this, so someone else must approve it.' };
    if (d.status !== 'pending') return { error: 409 as const, message: `This decision is already ${d.status}.` };
    const steps = await this.signableSteps(trx, tenantId, decisionId, userId);
    if (!steps.length) return { error: 403 as const, message: 'The authority matrix does not name you as an approver for this decision.' };
    const already = await trx.selectFrom('gov_decision_approvals').select('id').where('decision_id', '=', decisionId).where('tenant_id', '=', tenantId).where('user_id', '=', userId).where('decision', '=', 'approved').executeTakeFirst();
    if (already && decision === 'approved') return { error: 409 as const, message: 'You have already approved this.' };
    await this.addApproval(trx, tenantId, decisionId, { userId, decision, comment, stepLabel: steps.join(' / '), source: 'complyos' }, false);
    if (decision === 'rejected') {
      await trx.updateTable('gov_decisions').set({ status: 'rejected', decided_at: new Date(), updated_at: new Date() }).where('id', '=', decisionId).where('tenant_id', '=', tenantId).execute();
    } else if (!(await this.gate(trx, tenantId, decisionId)).approvalsMissing) {
      await trx.updateTable('gov_decisions').set({ status: 'approved', decided_at: new Date(), updated_at: new Date() }).where('id', '=', decisionId).where('tenant_id', '=', tenantId).execute();
    }
    const result = await this.evaluate(trx, tenantId, decisionId);
    return { ok: true as const, conformance: result.conformance };
  },

  /**
   * One governed change: a policy_change decision (acted on by whoever made
   * it, so the authority matrix can flag it if a second approver was needed)
   * plus its before/after entry in the append-only log.
   */
  async recordGovernedChange(trx: Trx, tenantId: string, input: { area: string; key: string; title: string; before: unknown; after: unknown; actorId: string | null; entityId?: string | null }) {
    if (JSON.stringify(input.before ?? null) === JSON.stringify(input.after ?? null)) return null;
    const decision = await this.recordDecision(trx, tenantId, {
      decisionType: 'policy_change', sourceApp: input.area, sourceType: 'policy_change',
      sourceId: `${input.key}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`, sourceRef: input.key,
      title: input.title, entityId: input.entityId ?? null, requesterId: input.actorId,
      status: 'executed', executedAt: new Date(), decidedAt: new Date(),
    });
    await this.recordPolicyChange(trx, tenantId, { area: input.area, key: input.key, before: input.before, after: input.after, changedBy: input.actorId, entityId: input.entityId, approvalDecisionId: decision.id });
    return decision;
  },

  /** Appends one policy change (append-only table) with its before and after values. */
  async recordPolicyChange(trx: Trx, tenantId: string, input: { area: string; key: string; before: unknown; after: unknown; changedBy: string | null; entityId?: string | null; approvalDecisionId?: string | null }) {
    if (JSON.stringify(input.before ?? null) === JSON.stringify(input.after ?? null)) return null;
    let name: string | null = null;
    if (input.changedBy) name = (await trx.selectFrom('users').select('name').where('id', '=', input.changedBy).where('tenant_id', '=', tenantId).executeTakeFirst())?.name ?? null;
    return trx.insertInto('gov_policy_changes').values({
      tenant_id: tenantId, area: input.area, key: input.key, entity_id: input.entityId ?? null,
      before_value: JSON.stringify(input.before ?? null) as any, after_value: JSON.stringify(input.after ?? null) as any,
      changed_by: input.changedBy, changed_by_name: name, approval_decision_id: input.approvalDecisionId ?? null,
    }).returning('id').executeTakeFirst();
  },

  /** Re-checks every decision for a tenant, e.g. after a rule is activated. */
  async reevaluateAll(tenantId: string, filter?: { decisionType?: string }) {
    const ids = await withTenant(tenantId, trx => {
      let q = trx.selectFrom('gov_decisions').select('id').where('tenant_id', '=', tenantId);
      if (filter?.decisionType) q = q.where('decision_type', '=', filter.decisionType);
      return q.execute();
    });
    for (const { id } of ids) await withTenant(tenantId, trx => this.evaluate(trx, tenantId, id));
    return ids.length;
  },
};
