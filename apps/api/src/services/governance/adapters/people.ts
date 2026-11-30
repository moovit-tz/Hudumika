import { randomUUID } from 'node:crypto';
import type { Transaction } from 'kysely';
import { withTenant, type Database, type GovDecisionStatus } from '../../../db/client.js';
import { GovernanceService, type ApprovalInput } from '../governance.service.js';

type Trx = Transaction<Database>;

/** Hiring, leave, timesheets, role and access changes, payroll runs and expenses → the decision register. */
export const PeopleAdapter = {
  /** An approved headcount request: raised by whoever created it, approved by the approver. */
  async requisition(trx: Trx, tenantId: string, id: string, opts: { reconstructed?: boolean } = {}) {
    const r = await trx.selectFrom('hr_requisitions').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
    if (!r) return null;
    const x = r as any;
    const status: GovDecisionStatus = ['APPROVED', 'OPEN', 'FILLED', 'CLOSED'].includes(String(x.status).toUpperCase()) ? 'approved'
      : ['REJECTED'].includes(String(x.status).toUpperCase()) ? 'rejected' : ['CANCELLED'].includes(String(x.status).toUpperCase()) ? 'cancelled' : 'pending';
    const approvals: ApprovalInput[] = x.approved_by ? [{ userId: x.approved_by, decision: status === 'rejected' ? 'rejected' : 'approved', decidedAt: x.approved_at ?? x.updated_at, source: 'nexushr', stepLabel: 'Requisition approval' }] : [];
    const max = x.salary_max === null ? null : Number(x.salary_max);
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'hire', sourceApp: 'nexushr', sourceType: 'requisition', sourceId: r.id,
      title: `Hiring: ${x.title}`, description: x.description ?? null, departmentId: x.department_id ?? null,
      amount: max, currency: x.salary_currency ?? null, requesterId: x.created_by, status,
      requestedAt: x.created_at, decidedAt: x.approved_at, facts: { headcount: x.headcount ?? null, salary_min: x.salary_min, salary_max: x.salary_max },
      reconstructed: opts.reconstructed,
    }, approvals);
  },

  /**
   * A role or access change takes effect the moment it is made, so it is
   * recorded as already acted on by the person who made it. Where a rule
   * requires a second approver, that shows up as a missing approval.
   */
  async roleChange(trx: Trx, tenantId: string, e: { app: string; userId: string; actorId: string | null; previousRole: string | null; newRole: string | null; name?: string | null }) {
    const subject = e.name ?? (await trx.selectFrom('users').select('name').where('id', '=', e.userId).where('tenant_id', '=', tenantId).executeTakeFirst())?.name ?? 'a user';
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: e.app === 'ondi' ? 'access_grant' : 'role_change', sourceApp: e.app, sourceType: 'role_change', sourceId: randomUUID(),
      title: `Role change: ${subject} from ${e.previousRole ?? 'none'} to ${e.newRole ?? 'none'}`,
      counterparty: { type: 'person', id: e.userId, name: subject },
      requesterId: e.actorId, status: 'executed', executedAt: new Date(), decidedAt: new Date(),
      facts: { user_id: e.userId, previous_role: e.previousRole, new_role: e.newRole },
    });
  },

  async payrollRun(trx: Trx, tenantId: string, id: string, opts: { reconstructed?: boolean } = {}) {
    const r = await trx.selectFrom('payroll_runs').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
    if (!r) return null;
    const x = r as any;
    const status: GovDecisionStatus = x.status === 'CANCELLED' ? 'cancelled' : x.status === 'PAID' ? 'executed' : x.status === 'APPROVED' ? 'approved' : 'pending';
    const approvals: ApprovalInput[] = x.approved_by ? [{ userId: x.approved_by, decision: 'approved', decidedAt: x.approved_at ?? x.updated_at, source: 'nexushr', stepLabel: 'Payroll approval' }] : [];
    const period = `${x.period_year}-${String(x.period_month).padStart(2, '0')}`;
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'payroll_run', sourceApp: 'nexushr', sourceType: 'payroll_run', sourceId: r.id, sourceRef: period,
      title: `Payroll ${period} · ${x.employee_count ?? 0} employees`, amount: Number(x.total_gross ?? 0), currency: x.currency ?? 'TZS',
      requesterId: x.created_by, status, requestedAt: x.created_at, decidedAt: x.approved_at,
      executedAt: status === 'executed' ? (x.paid_at ?? x.updated_at) : null, facts: { employee_count: x.employee_count },
      reconstructed: opts.reconstructed,
    }, approvals);
  },

  async expense(trx: Trx, tenantId: string, id: string, opts: { reconstructed?: boolean } = {}) {
    const r = await trx.selectFrom('finance_expenses as e').leftJoin('finance_business_lines as bl', 'bl.id', 'e.business_line_id')
      .selectAll('e').select('bl.entity_id as bl_entity_id').where('e.tenant_id', '=', tenantId).where('e.id', '=', id).executeTakeFirst();
    if (!r) return null;
    const x = r as any;
    const status: GovDecisionStatus = x.status === 'REJECTED' ? 'rejected' : x.status === 'APPROVED' ? 'executed' : x.status === 'SUBMITTED' || x.status === 'DRAFT' ? 'pending' : 'executed';
    const approvals: ApprovalInput[] = x.reviewed_by ? [{ userId: x.reviewed_by, decision: x.status === 'REJECTED' ? 'rejected' : 'approved', decidedAt: x.reviewed_at ?? x.created_at, comment: x.rejection_reason, source: 'finops', stepLabel: 'Expense review' }] : [];
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'expense', sourceApp: 'finops', sourceType: 'expense', sourceId: r.id, sourceRef: x.reference,
      title: `Expense · ${x.name}`, description: x.category, entityId: x.bl_entity_id ?? null,
      amount: Number(x.amount ?? 0), currency: x.currency ?? 'TZS', requesterId: x.created_by, status,
      requestedAt: x.created_at, decidedAt: x.reviewed_at, executedAt: status === 'executed' ? (x.reviewed_at ?? x.created_at) : null,
      facts: { category: x.category }, reconstructed: opts.reconstructed,
    }, approvals);
  },

  /**
   * A leave request. hr_leaves clears approved_by on a rejection, so the
   * person who rejected it is passed in by the route when it is known.
   */
  async leave(trx: Trx, tenantId: string, id: string, opts: { reconstructed?: boolean; actorId?: string | null } = {}) {
    const r = await trx.selectFrom('hr_leaves as l').leftJoin('users as u', 'u.id', 'l.user_id')
      .selectAll('l').select('u.name as user_name').where('l.tenant_id', '=', tenantId).where('l.id', '=', id).executeTakeFirst();
    if (!r) return null;
    const st = String(r.status).toUpperCase();
    const status: GovDecisionStatus = st === 'APPROVED' ? 'approved' : st === 'REJECTED' ? 'rejected' : st === 'CANCELLED' ? 'cancelled' : 'pending';
    const approvals: ApprovalInput[] = [];
    if (r.approved_by) approvals.push({ userId: r.approved_by, decision: 'approved', decidedAt: r.approved_at ?? r.updated_at, source: 'nexushr', stepLabel: 'Leave approval' });
    else if (status === 'rejected' && opts.actorId) approvals.push({ userId: opts.actorId, decision: 'rejected', decidedAt: r.updated_at, source: 'nexushr', stepLabel: 'Leave approval' });
    const days = Number(r.days);
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'leave', sourceApp: 'nexushr', sourceType: 'leave', sourceId: r.id,
      title: `Leave · ${r.user_name ?? 'employee'} · ${r.type} · ${days} day${days === 1 ? '' : 's'}`, description: r.reason ?? null,
      counterparty: { type: 'person', id: r.user_id, name: r.user_name ?? null },
      // The employee is the requester: a manager approving their own leave is a self-approval.
      requesterId: r.user_id, status, requestedAt: r.created_at,
      decidedAt: r.approved_at ?? (status === 'rejected' ? r.updated_at : null),
      facts: { leave_type: r.type, from_date: String(r.from_date).slice(0, 10), to_date: String(r.to_date).slice(0, 10), days },
      reconstructed: opts.reconstructed,
    }, approvals.length ? approvals : undefined);
  },

  /** A submitted timesheet period and its review. */
  async timesheet(trx: Trx, tenantId: string, id: string, opts: { reconstructed?: boolean } = {}) {
    const r = await trx.selectFrom('hr_timesheet_approvals as t').leftJoin('users as u', 'u.id', 't.user_id')
      .selectAll('t').select('u.name as user_name').where('t.tenant_id', '=', tenantId).where('t.id', '=', id).executeTakeFirst();
    if (!r) return null;
    const st = String(r.status).toUpperCase();
    const status: GovDecisionStatus = st === 'APPROVED' ? 'approved' : st === 'REJECTED' ? 'rejected' : 'pending';
    const approvals: ApprovalInput[] = r.reviewed_by && status !== 'pending'
      ? [{ userId: r.reviewed_by, decision: status === 'rejected' ? 'rejected' : 'approved', decidedAt: r.reviewed_at, comment: r.note, source: 'nexushr', stepLabel: 'Timesheet review' }] : [];
    const from = String(r.period_start).slice(0, 10), to = String(r.period_end).slice(0, 10);
    const hours = Math.round((r.total_worked_minutes ?? 0) / 6) / 10;
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'timesheet', sourceApp: 'nexushr', sourceType: 'timesheet', sourceId: r.id, sourceRef: `${from}/${to}`,
      title: `Timesheet · ${r.user_name ?? 'employee'} · ${from} to ${to} · ${hours} h`,
      counterparty: { type: 'person', id: r.user_id, name: r.user_name ?? null },
      requesterId: r.user_id, status, requestedAt: r.submitted_at, decidedAt: status === 'pending' ? null : r.reviewed_at,
      facts: { period_start: from, period_end: to, worked_minutes: r.total_worked_minutes, sessions: r.session_count },
      reconstructed: opts.reconstructed,
    }, approvals);
  },

  /**
   * An Ondi request for a role. Every reviewer's decision is kept, so a
   * break-glass request that needs two people shows both signatures (or the
   * missing second one).
   */
  async accessRequest(trx: Trx, tenantId: string, id: string, opts: { reconstructed?: boolean } = {}) {
    const r = await trx.selectFrom('ondi_org_access_requests as a').innerJoin('ondi_org_roles as ro', 'ro.id', 'a.role_id').leftJoin('users as u', 'u.id', 'a.user_id')
      .selectAll('a').select(['ro.name as role_name', 'u.name as user_name']).where('a.tenant_id', '=', tenantId).where('a.id', '=', id).executeTakeFirst();
    if (!r) return null;
    const status: GovDecisionStatus = r.status === 'approved' ? 'executed' : r.status === 'denied' ? 'rejected' : 'pending';
    const rows = await trx.selectFrom('ondi_org_access_request_approvals').select(['approver_id', 'decision', 'reason', 'created_at'])
      .where('tenant_id', '=', tenantId).where('request_id', '=', id).orderBy('created_at').execute();
    const approvals: ApprovalInput[] = rows.map(a => ({ userId: a.approver_id, decision: a.decision === 'deny' ? 'rejected' : 'approved', decidedAt: a.created_at, comment: a.reason, source: 'ondi', stepLabel: r.break_glass ? 'Emergency access review' : 'Access review' }));
    return GovernanceService.recordDecision(trx, tenantId, {
      decisionType: 'access_grant', sourceApp: 'ondi', sourceType: 'access_request', sourceId: r.id,
      title: `${r.break_glass ? 'Emergency access' : 'Access request'}: ${r.user_name ?? 'a user'} → ${r.role_name}`, justification: r.reason ?? null,
      counterparty: { type: 'person', id: r.user_id, name: r.user_name ?? null },
      requesterId: r.user_id, status, requestedAt: r.created_at, decidedAt: r.reviewed_at,
      executedAt: status === 'executed' ? r.reviewed_at : null,
      facts: { role_id: r.role_id, role: r.role_name, break_glass: r.break_glass, required_approvals: r.required_approvals, expires_in_hours: r.expires_in_hours },
      reconstructed: opts.reconstructed,
    }, approvals);
  },

  async backfill(tenantId: string) {
    const counts = { requisitions: 0, payroll_runs: 0, expenses: 0, leave: 0, timesheets: 0, access_requests: 0 };
    const [reqs, runs, exps, leaves, sheets, access] = await withTenant(tenantId, trx => Promise.all([
      trx.selectFrom('hr_requisitions').select('id').where('tenant_id', '=', tenantId).execute(),
      trx.selectFrom('payroll_runs').select('id').where('tenant_id', '=', tenantId).execute(),
      trx.selectFrom('finance_expenses').select('id').where('tenant_id', '=', tenantId).where('is_revenue', '=', false).execute(),
      trx.selectFrom('hr_leaves').select('id').where('tenant_id', '=', tenantId).execute(),
      trx.selectFrom('hr_timesheet_approvals').select('id').where('tenant_id', '=', tenantId).execute(),
      trx.selectFrom('ondi_org_access_requests').select('id').where('tenant_id', '=', tenantId).execute(),
    ]));
    for (const r of reqs) { await withTenant(tenantId, trx => this.requisition(trx, tenantId, r.id, { reconstructed: true })); counts.requisitions++; }
    for (const r of runs) { await withTenant(tenantId, trx => this.payrollRun(trx, tenantId, r.id, { reconstructed: true })); counts.payroll_runs++; }
    for (const r of exps) { await withTenant(tenantId, trx => this.expense(trx, tenantId, r.id, { reconstructed: true })); counts.expenses++; }
    for (const r of leaves) { await withTenant(tenantId, trx => this.leave(trx, tenantId, r.id, { reconstructed: true })); counts.leave++; }
    for (const r of sheets) { await withTenant(tenantId, trx => this.timesheet(trx, tenantId, r.id, { reconstructed: true })); counts.timesheets++; }
    for (const r of access) { await withTenant(tenantId, trx => this.accessRequest(trx, tenantId, r.id, { reconstructed: true })); counts.access_requests++; }
    return counts;
  },
};
