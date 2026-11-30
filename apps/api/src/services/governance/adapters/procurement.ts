import type { Transaction } from 'kysely';
import { withTenant, type Database, type GovDecisionStatus } from '../../../db/client.js';
import { GovernanceService, type ApprovalInput } from '../governance.service.js';
import { resolveRule, tenderThreshold } from '../authority.service.js';
import type { ProcurementFacts } from '../conformance.js';

type Trx = Transaction<Database>;
const iso = (v: unknown) => (v ? new Date(v as any).toISOString() : null);

/**
 * Same supplier, same kind of decision, inside the split window, excluding
 * this one — read from the register itself so FinOps and Projects orders to
 * one supplier are seen together.
 */
async function relatedSpend(trx: Trx, tenantId: string, a: { decisionType: string; counterpartyId: string | null; currency: string; at: Date; windowDays: number; excludeSourceId: string; below: number }) {
  if (!a.counterpartyId) return null;
  const from = new Date(a.at.getTime() - a.windowDays * 86_400_000);
  const rows = await trx.selectFrom('gov_decisions').select(['amount'])
    .where('tenant_id', '=', tenantId).where('decision_type', '=', a.decisionType)
    .where('counterparty_id', '=', a.counterpartyId).where('currency', '=', a.currency)
    .where('status', '!=', 'cancelled').where('source_id', '!=', a.excludeSourceId)
    .where('requested_at', '>=', from).where('requested_at', '<=', a.at)
    // An order already at or above the limit needed its own tender; it isn't part of a split.
    .where('amount', '<', a.below as any).execute();
  if (!rows.length) return null;
  return { total: rows.reduce((s, r) => s + Number(r.amount ?? 0), 0), count: rows.length, window_days: a.windowDays };
}

async function splitFacts(trx: Trx, tenantId: string, d: { decisionType: string; entityId: string | null; departmentId: string | null; counterpartyId: string | null; currency: string; at: Date; sourceId: string }): Promise<Pick<ProcurementFacts, 'related_spend' | 'tender_threshold'>> {
  const threshold = await tenderThreshold(trx, tenantId, { decisionType: d.decisionType, entityId: d.entityId, departmentId: d.departmentId, currency: d.currency, at: d.at });
  if (threshold === null) return { related_spend: null, tender_threshold: null };
  const governing = await resolveRule(trx, tenantId, { decisionType: d.decisionType, entityId: d.entityId, departmentId: d.departmentId, amount: threshold, currency: d.currency, at: d.at });
  const windowDays = governing.rule?.process?.split_window_days ?? 30;
  return { tender_threshold: threshold, related_spend: await relatedSpend(trx, tenantId, { decisionType: d.decisionType, counterpartyId: d.counterpartyId, currency: d.currency, at: d.at, windowDays, excludeSourceId: d.sourceId, below: threshold }) };
}

async function supplierStatus(trx: Trx, tenantId: string, supplierId: string | null) {
  if (!supplierId || !/^[0-9a-f-]{36}$/i.test(supplierId)) return null;
  return (await trx.selectFrom('suppliers').select('status').where('tenant_id', '=', tenantId).where('id', '=', supplierId).executeTakeFirst())?.status ?? null;
}

/** Quotes from a Projects RFQ, with the order's supplier as the winner when nothing was marked awarded. */
async function tenderFacts(trx: Trx, tenantId: string, rfqId: string, winnerSupplierId: string | null, awardedAt: string | null, awardReason: string | null): Promise<ProcurementFacts['tender']> {
  const rfq = await trx.selectFrom('project_rfqs').selectAll().where('tenant_id', '=', tenantId).where('id', '=', rfqId).executeTakeFirst();
  if (!rfq) return null;
  const quotes = await trx.selectFrom('project_rfq_suppliers as q').leftJoin('suppliers as s', 's.id', 'q.supplier_id')
    .select(['q.supplier_id', 's.name as supplier_name', 'q.quoted_amount', 'q.currency', 'q.metadata', 'q.is_awarded'])
    .where('q.tenant_id', '=', tenantId).where('q.rfq_id', '=', rfqId).execute();
  const marked = quotes.some(q => q.is_awarded);
  return {
    rfq_id: rfq.id, rfq_number: rfq.rfq_number, deadline: String(rfq.submission_deadline).slice(0, 10),
    awarded_at: awardedAt, award_reason: awardReason ?? (rfq.metadata as any)?.award_reason ?? null,
    awarded_supplier_id: quotes.find(q => q.is_awarded)?.supplier_id ?? winnerSupplierId,
    quotes: quotes.map(q => ({
      supplier_id: q.supplier_id, supplier_name: q.supplier_name ?? undefined,
      amount: q.quoted_amount === null ? null : Number(q.quoted_amount), currency: q.currency,
      // Only a submission time someone actually recorded; the row's creation time is data entry, not receipt.
      recorded_at: iso((q.metadata as any)?.submitted_at), awarded: marked ? q.is_awarded : q.supplier_id === winnerSupplierId,
    })),
  };
}

const finopsPoStatus = (s: string): GovDecisionStatus =>
  s === 'CANCELLED' ? 'cancelled' : s === 'DRAFT' ? 'pending' : s === 'PENDING_APPROVAL' ? 'pending' : s === 'APPROVED' ? 'approved' : 'executed';

export const ProcurementAdapter = {
  /** FinOps purchase order → register. Approvals come from the governance approve action, so they are kept, not replaced. */
  async finopsPurchaseOrder(trx: Trx, tenantId: string, poId: string, opts: { reconstructed?: boolean } = {}) {
    const po = await trx.selectFrom('purchase_orders as po').leftJoin('finance_business_lines as bl', 'bl.id', 'po.business_line_id')
      .selectAll('po').select('bl.entity_id as bl_entity_id')
      .where('po.tenant_id', '=', tenantId).where('po.id', '=', poId).executeTakeFirst();
    if (!po) return null;
    const p = po as any;
    const at = new Date(p.created_at);
    const amount = Number(p.total ?? 0);
    const status = finopsPoStatus(p.status);
    const entityId = p.bl_entity_id ?? null;
    const rfqId: string | null = p.rfq_id ?? null;
    const facts: ProcurementFacts = {
      tender: rfqId ? await tenderFacts(trx, tenantId, rfqId, p.supplier_id, iso(p.sent_at ?? p.order_date), p.award_reason ?? null) : null,
      supplier_status: await supplierStatus(trx, tenantId, p.supplier_id),
      ...(await splitFacts(trx, tenantId, { decisionType: 'purchase_order', entityId, departmentId: null, counterpartyId: p.supplier_id, currency: p.currency, at, sourceId: po.id })),
    };
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'purchase_order', sourceApp: 'finops', sourceType: 'purchase_order', sourceId: po.id, sourceRef: po.po_number,
      title: `Purchase order ${po.po_number}${p.supplier_name ? ` · ${p.supplier_name}` : ''}`,
      entityId, amount, currency: p.currency,
      counterparty: { type: 'supplier', id: p.supplier_id, name: p.supplier_name },
      requesterId: p.created_by, status, facts: facts as any, requestedAt: at,
      executedAt: status === 'executed' ? (p.sent_at ?? p.order_date ?? p.updated_at) : null,
      reconstructed: opts.reconstructed,
    });
  },

  /** Projects purchase request → register, with approvals from its project approval workflow. */
  async projectPurchaseRequest(trx: Trx, tenantId: string, requestId: string, opts: { reconstructed?: boolean } = {}) {
    const r = await trx.selectFrom('project_purchase_requests as r').innerJoin('projects as p', 'p.id', 'r.project_id')
      .selectAll('r').select('p.name as project_name')
      .where('r.tenant_id', '=', tenantId).where('r.id', '=', requestId).executeTakeFirst();
    if (!r) return null;
    const approvals: ApprovalInput[] = [];
    const flow = await trx.selectFrom('project_approvals').select(['id']).where('tenant_id', '=', tenantId)
      .where('entity_type', '=', 'PURCHASE_REQUEST').where('entity_id', '=', r.id).orderBy('created_at', 'desc').executeTakeFirst();
    if (flow) {
      const steps = await trx.selectFrom('project_approval_steps').selectAll().where('tenant_id', '=', tenantId).where('approval_id', '=', flow.id).orderBy('step_number').execute();
      for (const s of steps) if (s.approver_user_id && (s.status === 'APPROVED' || s.status === 'REJECTED')) {
        approvals.push({ userId: s.approver_user_id, decision: s.status === 'APPROVED' ? 'approved' : 'rejected', decidedAt: s.decided_at ?? r.updated_at, comment: s.comments, stepLabel: s.approver_role ?? `Step ${s.step_number}`, source: 'projects' });
      }
    } else if (r.approved_by) {
      approvals.push({ userId: r.approved_by, decision: 'approved', decidedAt: r.updated_at, source: 'projects' });
    }
    const status: GovDecisionStatus = r.status === 'REJECTED' ? 'rejected' : r.status === 'CANCELLED' ? 'cancelled'
      : ['APPROVED', 'RFQ_ISSUED', 'PO_CREATED'].includes(r.status) ? 'approved' : 'pending';
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'purchase_request', sourceApp: 'projects', sourceType: 'purchase_request', sourceId: r.id, sourceRef: r.req_number,
      title: `Purchase request ${r.req_number} · ${r.title}`, description: (r as any).project_name ? `Project: ${(r as any).project_name}` : null,
      justification: (r.metadata as any)?.justification ?? null,
      amount: Number(r.total_estimated_cost ?? 0), currency: r.currency, requesterId: r.requested_by, status,
      requestedAt: r.created_at, decidedAt: approvals.find(a => a.decision !== 'executed')?.decidedAt ?? null,
      facts: {}, reconstructed: opts.reconstructed,
    }, approvals);
  },

  /** Projects purchase order → register: the tender is its linked RFQ, the winner is the order's supplier. */
  async projectPurchaseOrder(trx: Trx, tenantId: string, poId: string, opts: { reconstructed?: boolean } = {}) {
    const po = await trx.selectFrom('project_purchase_orders as po').innerJoin('projects as p', 'p.id', 'po.project_id')
      .leftJoin('suppliers as s', 's.id', 'po.supplier_id')
      .selectAll('po').select(['p.name as project_name', 's.name as supplier_name'])
      .where('po.tenant_id', '=', tenantId).where('po.id', '=', poId).executeTakeFirst();
    if (!po) return null;
    const meta = (po.metadata ?? {}) as any;
    const at = new Date(po.created_at as any);
    const status: GovDecisionStatus = po.status === 'CANCELLED' ? 'cancelled' : po.status === 'DRAFT' ? 'pending' : 'executed';
    const rfq = po.rfq_id ? await trx.selectFrom('project_rfqs').select(['purchase_request_id']).where('tenant_id', '=', tenantId).where('id', '=', po.rfq_id).executeTakeFirst() : null;
    const requestId: string | null = meta.purchase_request_id ?? rfq?.purchase_request_id ?? null;
    const req = requestId ? await trx.selectFrom('project_purchase_requests').select(['id', 'req_number', 'status', 'updated_at']).where('tenant_id', '=', tenantId).where('id', '=', requestId).executeTakeFirst() : null;
    const facts: ProcurementFacts = {
      tender: po.rfq_id ? await tenderFacts(trx, tenantId, po.rfq_id, po.supplier_id, iso(po.issued_at), meta.award_reason ?? null) : null,
      request: req ? { id: req.id, ref: req.req_number, status: req.status, approved_at: ['APPROVED', 'RFQ_ISSUED', 'PO_CREATED'].includes(req.status) ? iso(req.updated_at) : null } : null,
      supplier_status: await supplierStatus(trx, tenantId, po.supplier_id),
      ...(await splitFacts(trx, tenantId, { decisionType: 'purchase_order', entityId: null, departmentId: null, counterpartyId: po.supplier_id, currency: po.currency, at, sourceId: po.id })),
    };
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'purchase_order', sourceApp: 'projects', sourceType: 'purchase_order', sourceId: po.id, sourceRef: po.po_number,
      title: `Purchase order ${po.po_number}${po.supplier_name ? ` · ${po.supplier_name}` : ''}`,
      description: `Project: ${po.project_name}`,
      amount: Number(po.total_amount ?? 0), currency: po.currency,
      counterparty: { type: 'supplier', id: po.supplier_id, name: po.supplier_name },
      requesterId: meta.created_by ?? null, status, facts: facts as any, requestedAt: at,
      executedAt: status === 'executed' ? po.issued_at : null, reconstructed: opts.reconstructed,
    });
  },

  /** Rebuilds the register from existing procurement records. Safe to run again. */
  async backfill(tenantId: string) {
    const counts = { finops_po: 0, project_request: 0, project_po: 0 };
    const [pos, reqs, ppos] = await withTenant(tenantId, trx => Promise.all([
      trx.selectFrom('purchase_orders').select(['id', 'created_at']).where('tenant_id', '=', tenantId).execute(),
      trx.selectFrom('project_purchase_requests').select('id').where('tenant_id', '=', tenantId).orderBy('created_at').execute(),
      trx.selectFrom('project_purchase_orders').select(['id', 'created_at']).where('tenant_id', '=', tenantId).execute(),
    ]));
    for (const r of reqs) { await withTenant(tenantId, trx => this.projectPurchaseRequest(trx, tenantId, r.id, { reconstructed: true })); counts.project_request++; }
    // FinOps and Projects orders interleaved oldest first, so each split check sees every earlier order to that supplier.
    const orders = [...pos.map(p => ({ ...p, kind: 'finops' as const })), ...ppos.map(p => ({ ...p, kind: 'projects' as const }))]
      .sort((a, b) => new Date(a.created_at as any).getTime() - new Date(b.created_at as any).getTime());
    for (const o of orders) {
      if (o.kind === 'finops') { await withTenant(tenantId, trx => this.finopsPurchaseOrder(trx, tenantId, o.id, { reconstructed: true })); counts.finops_po++; }
      else { await withTenant(tenantId, trx => this.projectPurchaseOrder(trx, tenantId, o.id, { reconstructed: true })); counts.project_po++; }
    }
    return counts;
  },
};
