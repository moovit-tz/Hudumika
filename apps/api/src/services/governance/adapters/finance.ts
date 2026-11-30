import type { Transaction } from 'kysely';
import { withTenant, type Database, type GovDecisionStatus } from '../../../db/client.js';
import { GovernanceService, type ApprovalInput } from '../governance.service.js';

type Trx = Transaction<Database>;

/** Supplier bills, petty cash withdrawals and petty cash top-ups → the decision register. */
export const FinanceAdapter = {
  async supplierBill(trx: Trx, tenantId: string, billId: string, opts: { reconstructed?: boolean } = {}) {
    const b = await trx.selectFrom('supplier_bills as b').leftJoin('finance_business_lines as bl', 'bl.id', 'b.business_line_id')
      .selectAll('b').select('bl.entity_id as bl_entity_id')
      .where('b.tenant_id', '=', tenantId).where('b.id', '=', billId).executeTakeFirst();
    if (!b) return null;
    const x = b as any;
    const status: GovDecisionStatus = x.status === 'VOID' ? 'cancelled' : x.status === 'DRAFT' || x.status === 'PENDING_APPROVAL' ? 'pending' : 'executed';
    const approvals: ApprovalInput[] = [];
    if (x.approved_by) approvals.push({ userId: x.approved_by, decision: 'approved', decidedAt: x.approved_at ?? x.updated_at, source: 'finops', stepLabel: 'Bill approval' });
    if (x.rejected_by) approvals.push({ userId: x.rejected_by, decision: 'rejected', decidedAt: x.rejected_at ?? x.updated_at, comment: x.rejection_reason, source: 'finops' });
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'supplier_bill', sourceApp: 'finops', sourceType: 'supplier_bill', sourceId: b.id, sourceRef: b.bill_number,
      title: `Supplier bill ${b.bill_number}${x.supplier_name ? ` · ${x.supplier_name}` : ''}`,
      entityId: x.bl_entity_id ?? null, amount: Number(x.total ?? 0), currency: x.currency,
      counterparty: { type: 'supplier', id: x.supplier_id, name: x.supplier_name },
      requesterId: x.created_by, status, requestedAt: x.created_at,
      decidedAt: x.approved_at ?? x.rejected_at ?? null,
      // A bill that posted straight away (no approval workflow) is acted on when it posts.
      executedAt: status === 'executed' ? (x.approved_at ?? x.created_at) : null,
      facts: { po_id: x.po_id ?? null, approval_workflow_id: x.approval_workflow_id ?? null },
      reconstructed: opts.reconstructed,
    }, approvals);
  },

  async pettyWithdrawal(trx: Trx, tenantId: string, requestId: string, opts: { reconstructed?: boolean } = {}) {
    const r = await trx.selectFrom('petti_withdrawal_requests as r').innerJoin('petti_wallets as w', 'w.id', 'r.wallet_id')
      .selectAll('r').select(['w.name as wallet_name', 'w.currency as wallet_currency'])
      .where('r.tenant_id', '=', tenantId).where('r.id', '=', requestId).executeTakeFirst();
    if (!r) return null;
    const status: GovDecisionStatus = r.status === 'rejected' ? 'rejected' : r.status === 'disbursed' ? 'executed' : r.status === 'approved' ? 'approved' : r.status === 'cancelled' ? 'cancelled' : 'pending';
    const approvals: ApprovalInput[] = [];
    // Petti stores whoever rejected a request in approved_by too; the status says which it was.
    if (r.approved_by) approvals.push({ userId: r.approved_by, decision: r.status === 'rejected' ? 'rejected' : 'approved', decidedAt: r.approved_at ?? r.requested_at, comment: r.status === 'rejected' ? r.rejection_reason : null, source: 'petti', stepLabel: 'Withdrawal approval' });
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'petty_cash', sourceApp: 'petti', sourceType: 'withdrawal', sourceId: r.id, sourceRef: r.ref,
      title: `Petty cash ${r.ref ?? ''} · ${r.purpose}`.trim(), description: `Wallet: ${r.wallet_name} · ${r.category}`,
      amount: Number(r.amount), currency: r.wallet_currency,
      counterparty: r.payee_name ? { type: 'payee', name: r.payee_name } : null,
      requesterId: r.requested_by, status, requestedAt: r.requested_at, decidedAt: r.approved_at,
      executedAt: r.disbursed_at, facts: { wallet_id: r.wallet_id, disbursed_by: r.disbursed_by },
      reconstructed: opts.reconstructed,
    }, approvals);
  },

  /** A top-up is recorded with where the money came from; owner-funded top-ups are what the company owes that person. */
  async pettyTopup(trx: Trx, tenantId: string, depositId: string, opts: { reconstructed?: boolean } = {}) {
    const d = await trx.selectFrom('petti_deposits as d').innerJoin('petti_wallets as w', 'w.id', 'd.wallet_id')
      .selectAll('d').select(['w.name as wallet_name', 'w.currency as wallet_currency'])
      .where('d.tenant_id', '=', tenantId).where('d.id', '=', depositId).executeTakeFirst();
    if (!d) return null;
    const source = d.funding_source;
    const funder = source === 'owner_funds'
      ? (d.funded_by_name ?? (d.funded_by_user_id ? (await trx.selectFrom('users').select('name').where('id', '=', d.funded_by_user_id).where('tenant_id', '=', tenantId).executeTakeFirst())?.name : null) ?? 'Owner')
      : null;
    const status: GovDecisionStatus = d.status === 'failed' ? 'cancelled' : d.status === 'pending' ? 'pending' : 'executed';
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'petty_cash_topup', sourceApp: 'petti', sourceType: 'deposit', sourceId: d.id, sourceRef: d.ref,
      title: `Petty cash top-up ${d.ref ?? ''} · ${d.wallet_name}${funder ? ` · from ${funder}'s own money` : ''}`.trim(),
      description: source === 'owner_funds' ? 'Owner-funded: booked as owed to the funder, not as a bank payment.' : source === 'other' ? 'Funded from another source.' : 'Funded from the company bank account.',
      amount: Number(d.amount), currency: d.wallet_currency,
      counterparty: funder ? { type: 'person', id: d.funded_by_user_id, name: funder } : null,
      requesterId: d.recorded_by, status, requestedAt: d.created_at, executedAt: status === 'executed' ? (d.reconciled_at ?? d.created_at) : null,
      facts: { funding_source: source, wallet_id: d.wallet_id, method: d.method },
      reconstructed: opts.reconstructed,
    });
  },

  async backfill(tenantId: string) {
    const counts = { bills: 0, petty_withdrawals: 0, petty_topups: 0 };
    const [bills, wds, deps] = await withTenant(tenantId, trx => Promise.all([
      trx.selectFrom('supplier_bills').select('id').where('tenant_id', '=', tenantId).orderBy('created_at').execute(),
      trx.selectFrom('petti_withdrawal_requests').select('id').where('tenant_id', '=', tenantId).orderBy('requested_at').execute(),
      trx.selectFrom('petti_deposits').select('id').where('tenant_id', '=', tenantId).orderBy('created_at').execute(),
    ]));
    for (const b of bills) { await withTenant(tenantId, trx => this.supplierBill(trx, tenantId, b.id, { reconstructed: true })); counts.bills++; }
    for (const w of wds) { await withTenant(tenantId, trx => this.pettyWithdrawal(trx, tenantId, w.id, { reconstructed: true })); counts.petty_withdrawals++; }
    for (const d of deps) { await withTenant(tenantId, trx => this.pettyTopup(trx, tenantId, d.id, { reconstructed: true })); counts.petty_topups++; }
    return counts;
  },
};

/** For services that commit in several steps (Petti): record after success, and never undo the action if recording fails. */
export async function captureAfter(tenantId: string, label: string, fn: (trx: Trx) => Promise<unknown>, log?: { error: (o: unknown, m: string) => void }) {
  try { await withTenant(tenantId, fn); }
  catch (err) { (log ?? console).error({ err, label }, 'governance capture failed'); }
}
