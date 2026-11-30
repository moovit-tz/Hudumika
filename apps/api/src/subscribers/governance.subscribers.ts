// ComplyOS Governance: records approvals made in other apps into the decision
// register, from the domain events those apps already emit. Runs after the
// source action has committed; a failure here never undoes it.
import { registerSubscriber } from '../services/domain-events.service.js';
import { captureAfter } from '../services/governance/adapters/finance.js';
import { PeopleAdapter } from '../services/governance/adapters/people.js';

registerSubscriber('hr.requisition_approved', async (tenantId, e) => {
  if (e.entityId) await captureAfter(tenantId, 'requisition', trx => PeopleAdapter.requisition(trx, tenantId, e.entityId!));
});
registerSubscriber('payroll.run_approved', async (tenantId, e) => {
  if (e.entityId) await captureAfter(tenantId, 'payroll run', trx => PeopleAdapter.payrollRun(trx, tenantId, e.entityId!));
});
registerSubscriber('expense.approved', async (tenantId, e) => {
  if (e.entityId) await captureAfter(tenantId, 'expense', trx => PeopleAdapter.expense(trx, tenantId, e.entityId!));
});
for (const type of ['hr.staff_role_changed', 'user.role_changed'] as const) {
  registerSubscriber(type, async (tenantId, e) => {
    const p = e.payload as { userId?: string; previous_role?: string | null; new_role?: string | null; name?: string | null };
    const userId = p.userId ?? e.entityId;
    if (!userId || p.previous_role === p.new_role) return;
    await captureAfter(tenantId, 'role change', trx => PeopleAdapter.roleChange(trx, tenantId, {
      app: type === 'user.role_changed' ? 'ondi' : 'nexushr', userId, actorId: e.actorId ?? null,
      previousRole: p.previous_role ?? null, newRole: p.new_role ?? null, name: p.name ?? null,
    }));
  });
}
