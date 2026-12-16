import type { FastifyInstance } from 'fastify';
import { sql, type Transaction } from 'kysely';
import { withTenant, type Database } from '../db/client.js';
import { requireEntitlement, userEntitlementFailure } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';

/**
 * Where a Gulax owner runs the rest of the business: payroll, leave, expenses, bills, petty cash and
 * campaigns live in the other Hudumika apps. This says which of them the signed-in person may open, what
 * is waiting there, and why a closed one is closed. It reads; every change is made in the app itself.
 */
type Figure = { value: number; unit: 'money' | 'count'; label: string };
type Tool = { key: string; feature: string; roles: string[]; path: string; figure: (trx: Transaction<Database>, t: string) => Promise<Figure> };

const ADMINS = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'];
const one = async (trx: Transaction<Database>, q: ReturnType<typeof sql<{ n: string | number; label?: string }>>) => (await q.execute(trx)).rows[0];

// Roles are each app's own (payroll.routes, hr leave, financeExpenses, bills, pulse.routes), so a tile never opens to a refusal.
export const BUSINESS_APPS: Tool[] = [
  { key: 'payroll', feature: 'nexushr', roles: [...ADMINS, 'FINANCE'], path: '/nexushr/payroll', figure: async (trx, t) => {
    const r = await trx.selectFrom('payroll_runs').select(['name', 'status', 'total_net']).where('tenant_id', '=', t).where('status', '!=', 'CANCELLED')
      .orderBy('period_year', 'desc').orderBy('period_month', 'desc').limit(1).executeTakeFirst();
    const state: Record<string, string> = { DRAFT: 'not calculated yet', CALCULATED: 'waiting for approval', PENDING_APPROVAL: 'waiting for approval', APPROVED: 'approved, not paid', PAID: 'paid' };
    return r ? { value: Number(r.total_net), unit: 'money', label: `${r.name}, ${state[String(r.status)] ?? 'in progress'}` } : { value: 0, unit: 'money', label: 'No payroll yet' };
  } },
  { key: 'leave', feature: 'nexushr', roles: [...ADMINS, 'MANAGER'], path: '/nexushr/leaves', figure: async (trx, t) => {
    const r = await one(trx, sql`select count(*) n from hr_leaves where tenant_id = ${t}::uuid and upper(status) = 'PENDING'`);
    return { value: Number(r.n), unit: 'count', label: 'Leave requests to decide' };
  } },
  { key: 'expenses', feature: 'finops', roles: [...ADMINS, 'MANAGER', 'FINANCE'], path: '/finance/expenses', figure: async (trx, t) => {
    const r = await one(trx, sql`select coalesce(sum(amount), 0) n from finance_expenses where tenant_id = ${t}::uuid and not is_revenue and status = 'APPROVED'
      and expense_date >= date_trunc('month', now() at time zone 'Africa/Dar_es_Salaam')`);
    return { value: Number(r.n), unit: 'money', label: 'Spent this month' };
  } },
  { key: 'bills', feature: 'finops', roles: [...ADMINS, 'MANAGER', 'FINANCE'], path: '/finance/bills', figure: async (trx, t) => {
    const r = await one(trx, sql`select coalesce(sum((total - paid_amount - credited_amount) * exchange_rate), 0) n from supplier_bills
      where tenant_id = ${t}::uuid and status in ('POSTED', 'PARTIAL')`);
    return { value: Math.max(0, Number(r.n)), unit: 'money', label: 'Owed to suppliers' };
  } },
  { key: 'petty_cash', feature: 'petti', roles: [...ADMINS, 'MANAGER', 'FINANCE'], path: '/petti/withdrawals', figure: async (trx, t) => {
    const r = await one(trx, sql`select count(*) n from petti_withdrawal_requests where tenant_id = ${t}::uuid and lower(status) = 'pending'`);
    return { value: Number(r.n), unit: 'count', label: 'Cash requests to approve' };
  } },
  { key: 'campaigns', feature: 'pulse', roles: [...ADMINS, 'MANAGER', 'SALES'], path: '/pulse/campaigns', figure: async (trx, t) => {
    const r = await one(trx, sql`select count(*) n from pulse_campaigns where tenant_id = ${t}::uuid and journey_id is null and status = 'draft'`);
    return { value: Number(r.n), unit: 'count', label: 'Campaign drafts to finish' };
  } },
];

export async function gulaxBusinessAppsRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));

  server.get('/', { preHandler: requireRole(...(ADMINS as any[]), 'MANAGER', 'FINANCE') }, async request => {
    const { user } = request;
    const failures = new Map<string, string | null>();
    for (const feature of new Set(BUSINESS_APPS.map(a => a.feature))) {
      const f = await userEntitlementFailure(user, feature);
      failures.set(feature, f ? (f.body.code === 'SEAT_LICENSE_REQUIRED' ? 'no_seat' : f.status === 503 ? 'maintenance' : 'not_in_package') : null);
    }
    const apps = await withTenant(user.tenant_id, async trx => {
      const out = [];
      for (const a of BUSINESS_APPS) {
        const closed = failures.get(a.feature) ?? (a.roles.includes(String(user.role)) ? null : 'role');
        out.push({ key: a.key, path: a.path, closed, figure: closed ? null : await a.figure(trx, user.tenant_id) });
      }
      return out;
    });
    return { apps };
  });
}
