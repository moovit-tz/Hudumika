import type { Transaction } from 'kysely';
import { withTenant, type Database, type GovDecisionStatus } from '../../../db/client.js';
import { GovernanceService, type ApprovalInput } from '../governance.service.js';
import { ProcurementAdapter } from './procurement.js';

type Trx = Transaction<Database>;
const TYPE_BY_ENTITY: Record<string, string> = { CHANGE_REQUEST: 'project_change', VARIATION: 'project_change', CONTRACT: 'contract' };

/** Projects approval workflows (change requests, variations, contracts, sign-offs) → the decision register. */
export const ProjectsAdapter = {
  async approval(trx: Trx, tenantId: string, approvalId: string, opts: { reconstructed?: boolean } = {}) {
    const a = await trx.selectFrom('project_approvals as a').leftJoin('projects as p', 'p.id', 'a.project_id')
      .selectAll('a').select(['p.name as project_name', 'p.currency as project_currency'])
      .where('a.tenant_id', '=', tenantId).where('a.id', '=', approvalId).executeTakeFirst();
    if (!a) return null;
    // A purchase request's approval belongs on the purchase request's own register entry.
    if (a.entity_type === 'PURCHASE_REQUEST') return ProcurementAdapter.projectPurchaseRequest(trx, tenantId, a.entity_id, opts);
    const steps = await trx.selectFrom('project_approval_steps').selectAll().where('tenant_id', '=', tenantId).where('approval_id', '=', a.id).orderBy('step_number').execute();
    const approvals: ApprovalInput[] = steps.filter(s => s.approver_user_id && (s.status === 'APPROVED' || s.status === 'REJECTED'))
      .map(s => ({ userId: s.approver_user_id, decision: s.status === 'APPROVED' ? 'approved' as const : 'rejected' as const, decidedAt: s.decided_at ?? a.updated_at, comment: s.comments, stepLabel: s.approver_role ?? `Step ${s.step_number}`, source: 'projects' }));
    let amount: number | null = null;
    if (a.entity_type === 'CHANGE_REQUEST') {
      const cr = await trx.selectFrom('project_change_requests').select('cost_impact').where('tenant_id', '=', tenantId).where('id', '=', a.entity_id).executeTakeFirst();
      amount = cr ? Number(cr.cost_impact ?? 0) : null;
    }
    const status: GovDecisionStatus = a.status === 'APPROVED' ? 'approved' : a.status === 'REJECTED' ? 'rejected' : a.status === 'CANCELLED' ? 'cancelled' : 'pending';
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: TYPE_BY_ENTITY[a.entity_type] ?? 'project_change', sourceApp: 'projects', sourceType: `approval_${a.entity_type.toLowerCase()}`, sourceId: a.id,
      title: `${a.title}`, description: a.project_name ? `Project: ${a.project_name} · ${a.entity_type.replace(/_/g, ' ').toLowerCase()}` : null,
      amount, currency: amount === null ? null : ((a as any).project_currency ?? 'TZS'),
      requesterId: a.requester_id, status, requestedAt: a.created_at, decidedAt: a.completed_at,
      facts: { workflow_type: a.workflow_type, total_steps: a.total_steps }, reconstructed: opts.reconstructed,
    }, approvals);
  },

  async backfill(tenantId: string) {
    const rows = await withTenant(tenantId, trx => trx.selectFrom('project_approvals').select('id').where('tenant_id', '=', tenantId).execute());
    for (const r of rows) await withTenant(tenantId, trx => this.approval(trx, tenantId, r.id, { reconstructed: true }));
    return { project_approvals: rows.length };
  },
};
