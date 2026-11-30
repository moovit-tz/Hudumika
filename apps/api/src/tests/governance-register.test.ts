// ComplyOS Governance (migration 930): authority matrix, decision register,
// procurement conformance, group-reserved rules, entity-scoped visibility.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'crypto';
import { sql } from 'kysely';
import { withTenant, dbPlatform } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';
import { ProcurementAdapter } from '../services/governance/adapters/procurement.js';
import { GLService } from '../services/gl.service.js';
import { PettiService } from '../services/petti.service.js';
import { dispatchDomainEvent } from '../services/domain-events.service.js';

type Who = { userId: string; token: string };
const G = '/v1/comply/governance';
const day = (offset: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };

async function grantComply(tenantId: string) {
  const apps = { complyos: true, projects: true, finops: true, petti: true, nexushr: true, ondi: true, 'finance.procurement': true, 'finance.accounting.advanced': true };
  await dbPlatform.insertInto('tenant_settings' as any).values({ tenant_id: tenantId, settings: JSON.stringify({ 'enabled-apps': apps, company: { currency: 'TZS' } }) } as any)
    .onConflict((oc: any) => oc.column('tenant_id').doUpdateSet({ settings: sql`jsonb_set(coalesce(tenant_settings.settings, '{}'::jsonb), '{enabled-apps}', coalesce(tenant_settings.settings->'enabled-apps', '{}'::jsonb) || ${JSON.stringify(apps)}::jsonb, true)` } as any)).execute();
  for (const capability_key of ['finance.procurement', 'finance.accounting.advanced']) {
    await withTenant(tenantId, trx => trx.insertInto('tenant_finance_capabilities').values({ tenant_id: tenantId, capability_key, enabled: true } as any)
      .onConflict((oc: any) => oc.doNothing()).execute());
  }
}

describe('Governance decision register', () => {
  let app: Awaited<ReturnType<typeof getApp>>;
  let A: TestTenant, B: TestTenant;
  let manager: Who, finance: Who, director: Who, junior: Who, keViewer: Who;
  let group: string, kenya: string, project: string;
  const sup: Record<string, string> = {};
  const call = (who: Who | TestTenant, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    app.inject({ method, url, headers: authHeaders(who.token), ...(payload === undefined ? {} : { payload: payload as any }) });
  const decisionFor = (sourceId: string) => withTenant(A.tenantId, trx => trx.selectFrom('gov_decisions').selectAll().where('tenant_id', '=', A.tenantId).where('source_id', '=', sourceId).executeTakeFirstOrThrow());
  const codesFor = async (sourceId: string) => {
    const d = await decisionFor(sourceId);
    return (await withTenant(A.tenantId, trx => trx.selectFrom('gov_deviations').select('code').where('decision_id', '=', d.id).execute())).map(r => r.code).sort();
  };
  const finopsPo = async (total: number, supplier: string, status = 'SENT', extra: Record<string, unknown> = {}) => {
    const id = randomUUID();
    await withTenant(A.tenantId, trx => trx.insertInto('purchase_orders').values({ id, tenant_id: A.tenantId, po_number: `PO-${id.slice(0, 6)}`, supplier_id: sup[supplier], supplier_name: supplier, status, total, currency: 'TZS', created_by: manager.userId, order_date: day(0), ...extra } as any).execute());
    await withTenant(A.tenantId, trx => ProcurementAdapter.finopsPurchaseOrder(trx, A.tenantId, id));
    return id;
  };

  beforeAll(async () => {
    app = await getApp();
    A = await createTestTenant('TENANT_ADMIN');
    B = await createTestTenant('TENANT_ADMIN');
    await grantComply(A.tenantId); await grantComply(B.tenantId);
    [manager, finance, director, junior, keViewer] = await Promise.all([A.addUser('MANAGER'), A.addUser('FINANCE'), A.addUser('ADMIN'), A.addUser('JUNIOR'), A.addUser('JUNIOR')]);
    group = randomUUID(); kenya = randomUUID(); project = randomUUID();
    await withTenant(A.tenantId, async (trx: any) => {
      await trx.insertInto('tenant_entities').values([
        { id: group, tenant_id: A.tenantId, legal_name: 'Group Holdings Ltd', entity_type: 'parent' },
        { id: kenya, tenant_id: A.tenantId, legal_name: 'Group Kenya Ltd', entity_type: 'subsidiary', parent_entity_id: group, country_code: 'KE' },
      ]).execute();
      for (const name of ['Alpha Supplies', 'Bravo Traders', 'Charlie Ltd', 'Delta Racking']) {
        const row = await trx.insertInto('suppliers').values({ tenant_id: A.tenantId, name }).returning('id').executeTakeFirstOrThrow();
        sup[name] = row.id;
      }
      await trx.insertInto('projects').values({ id: project, tenant_id: A.tenantId, name: 'Port expansion', owner_id: manager.userId }).execute();
      // A non-admin who may only see Kenya.
      const role = await trx.insertInto('ondi_org_roles').values({ tenant_id: A.tenantId, name: `KE governance ${randomUUID().slice(0, 4)}`, permissions: JSON.stringify(['governance.view']) }).returning('id').executeTakeFirstOrThrow();
      await trx.insertInto('ondi_org_role_members').values({ tenant_id: A.tenantId, role_id: role.id, user_id: keViewer.userId, scope_entity_id: kenya }).execute();
    });
  }, 180_000);
  afterAll(async () => { await A?.cleanup(); await B?.cleanup(); }, 240_000);

  it('keeps every governance table tenant-isolated', async () => {
    await withTenant(A.tenantId, trx => trx.insertInto('gov_authority_rules').values({ tenant_id: A.tenantId, rule_code: 'ISO-1', name: 'iso', decision_type: 'other', approvers: JSON.stringify([{ label: 'x', roles: ['ADMIN'], count: 1 }]) as any }).execute());
    for (const t of ['gov_authority_rules', 'gov_decisions', 'gov_decision_approvals', 'gov_deviations', 'gov_policy_changes'] as const) {
      const seen = await withTenant(B.tenantId, trx => trx.selectFrom(t).select('id').where('tenant_id', '=', A.tenantId).execute());
      expect(seen, t).toHaveLength(0);
    }
    await expect(withTenant(B.tenantId, trx => trx.insertInto('gov_authority_rules').values({ tenant_id: A.tenantId, rule_code: 'X', name: 'x', decision_type: 'other' }).execute())).rejects.toThrow();
    await withTenant(A.tenantId, trx => trx.deleteFrom('gov_authority_rules').where('tenant_id', '=', A.tenantId).where('rule_code', '=', 'ISO-1').execute());
  });

  it('adds starter rules as drafts and activates them through approval, logging the policy change', async () => {
    expect((await call(junior, 'GET', `${G}/rules`)).statusCode).toBe(403);
    const added = await call(A, 'POST', `${G}/rules/starter`);
    expect(added.statusCode, added.body).toBe(201);
    expect(added.json().added).toContain('PUR-3');
    const rules = (await call(A, 'GET', `${G}/rules`)).json();
    expect(rules.every((r: any) => r.status === 'draft')).toBe(true);
    const pol = rules.find((r: any) => r.rule_code === 'POL-1');
    // Activation needs submission first.
    expect((await call(director, 'POST', `${G}/rules/${pol.id}/activate`)).statusCode).toBe(409);
    expect((await call(A, 'POST', `${G}/rules/${pol.id}/submit`)).statusCode).toBe(200);
    expect((await call(director, 'POST', `${G}/rules/${pol.id}/activate`)).statusCode).toBe(200);
    for (const code of ['PUR-1', 'PUR-2', 'PUR-3', 'PUR-4', 'REQ-1']) {
      const r = rules.find((x: any) => x.rule_code === code);
      expect((await call(A, 'POST', `${G}/rules/${r.id}/submit`)).statusCode).toBe(200);
      // The tenant admin who drafted them activates them: allowed, but shown as self-approval.
      expect((await call(A, 'POST', `${G}/rules/${r.id}/activate`)).statusCode).toBe(200);
    }
    const changes = (await call(A, 'GET', `${G}/policy-changes`)).json();
    expect(changes.filter((c: any) => c.area === 'authority_matrix').length).toBe(6);
    const pur3 = rules.find((x: any) => x.rule_code === 'PUR-3');
    // The author activated it, so there is no independent approver: both are reported.
    expect(await codesFor(pur3.id)).toEqual(['APPR_MISSING', 'APPR_SELF']);
    // POL-1 was activated by someone other than its author: followed.
    expect((await decisionFor(pol.id)).conformance).toBe('followed');
    // The log is append-only.
    await expect(withTenant(A.tenantId, trx => trx.updateTable('gov_policy_changes').set({ key: 'tampered' }).where('tenant_id', '=', A.tenantId).execute())).rejects.toThrow(/append-only/);
  });

  it('flags a large purchase with no tender, and one tendered with too few quotes to a non-lowest bidder', async () => {
    const noTender = await finopsPo(7_000_000, 'Alpha Supplies');
    expect(await codesFor(noTender)).toEqual(['APPR_MISSING', 'PROC_NO_TENDER']);
    const d = await decisionFor(noTender);
    expect(d.conformance).toBe('deviated');
    expect(d.rule_code).toBe('PUR-3');

    const rfq = randomUUID();
    await withTenant(A.tenantId, trx => trx.insertInto('project_rfqs').values({ id: rfq, tenant_id: A.tenantId, project_id: project, rfq_number: 'RFQ-1', title: 'Cranes', submission_deadline: day(-5) }).execute());
    await withTenant(A.tenantId, trx => trx.insertInto('project_rfq_suppliers').values([
      { tenant_id: A.tenantId, rfq_id: rfq, supplier_id: sup['Alpha Supplies'], quoted_amount: 6_500_000, currency: 'TZS' },
      { tenant_id: A.tenantId, rfq_id: rfq, supplier_id: sup['Bravo Traders'], quoted_amount: 7_200_000, currency: 'TZS' },
    ]).execute());
    const ppo = randomUUID();
    await withTenant(A.tenantId, trx => trx.insertInto('project_purchase_orders').values({ id: ppo, tenant_id: A.tenantId, project_id: project, rfq_id: rfq, po_number: 'PPO-1', supplier_id: sup['Bravo Traders'], total_amount: 7_200_000, currency: 'TZS', status: 'ISSUED', metadata: JSON.stringify({ created_by: manager.userId }) as any }).execute());
    await withTenant(A.tenantId, trx => ProcurementAdapter.projectPurchaseOrder(trx, A.tenantId, ppo));
    expect(await codesFor(ppo)).toEqual(['APPR_MISSING', 'PROC_NOT_LOWEST_NO_REASON', 'PROC_TOO_FEW_QUOTES']);

    // Recording the award reason clears that finding on re-capture.
    await withTenant(A.tenantId, trx => trx.updateTable('project_purchase_orders').set({ metadata: JSON.stringify({ created_by: manager.userId, award_reason: 'Alpha cannot deliver before March' }) as any }).where('id', '=', ppo).execute());
    await withTenant(A.tenantId, trx => ProcurementAdapter.projectPurchaseOrder(trx, A.tenantId, ppo));
    expect(await codesFor(ppo)).toEqual(['APPR_MISSING', 'PROC_TOO_FEW_QUOTES']);
  });

  it('catches purchases split to stay under the tender limit, and a blocked supplier', async () => {
    await finopsPo(2_000_000, 'Charlie Ltd');
    await finopsPo(2_000_000, 'Charlie Ltd');
    const third = await finopsPo(1_500_000, 'Charlie Ltd');
    expect(await codesFor(third)).toContain('PROC_SPLIT_ORDER');
    await withTenant(A.tenantId, trx => trx.updateTable('suppliers').set({ status: 'blocked' }).where('id', '=', sup['Alpha Supplies']).execute());
    const blocked = await finopsPo(100_000, 'Alpha Supplies', 'DRAFT');
    expect(await codesFor(blocked)).toEqual(['PROC_BLOCKED_SUPPLIER']);
    expect((await decisionFor(blocked)).conformance).toBe('deviated');
  });

  it('judges approvals: distinct people, self-approval, and a pending draft', async () => {
    const draft = await finopsPo(300_000, 'Bravo Traders', 'DRAFT');
    expect((await decisionFor(draft)).conformance).toBe('pending');
    const ok = await finopsPo(3_000_000, 'Bravo Traders', 'DRAFT');
    const d = await decisionFor(ok);
    const { GovernanceService } = await import('../services/governance/governance.service.js');
    await withTenant(A.tenantId, trx => GovernanceService.addApproval(trx, A.tenantId, d.id, { userId: manager.userId, decision: 'approved', decidedAt: new Date(Date.now() - 3 * 86_400_000) }));
    // The manager raised it: self-approval is flagged at once and doesn't count toward the steps.
    expect(await codesFor(ok)).toEqual(['APPR_SELF']);
    expect((await decisionFor(ok)).conformance).toBe('deviated');
    await withTenant(A.tenantId, trx => trx.updateTable('purchase_orders').set({ status: 'SENT' }).where('id', '=', ok).execute());
    await withTenant(A.tenantId, trx => ProcurementAdapter.finopsPurchaseOrder(trx, A.tenantId, ok));
    expect(await codesFor(ok)).toEqual(['APPR_MISSING', 'APPR_SELF']);
    const other = await A.addUser('MANAGER');
    await withTenant(A.tenantId, trx => GovernanceService.addApproval(trx, A.tenantId, d.id, { userId: other.userId, decision: 'approved', decidedAt: new Date(Date.now() - 3 * 86_400_000) }));
    await withTenant(A.tenantId, trx => GovernanceService.addApproval(trx, A.tenantId, d.id, { userId: finance.userId, decision: 'approved', decidedAt: new Date(Date.now() - 3 * 86_400_000) }));
    expect(await codesFor(ok)).toEqual(['APPR_SELF']);
  });

  it('keeps a group-reserved sign-off even under a looser local rule', async () => {
    const local = await call(A, 'POST', `${G}/rules`, { rule_code: 'KE-PUR-BIG', name: 'Kenya big purchases', decision_type: 'purchase_order', scope_entity_id: kenya, min_amount: 25_000_000.01, approvers: [{ label: 'Kenya MD', roles: ['MANAGER'], count: 1 }] });
    expect(local.statusCode, local.body).toBe(201);
    await call(A, 'POST', `${G}/rules/${local.json().id}/submit`);
    expect((await call(director, 'POST', `${G}/rules/${local.json().id}/activate`)).statusCode).toBe(200);
    const sim = (await call(A, 'POST', `${G}/rules/simulate`, { decision_type: 'purchase_order', entity_id: kenya, amount: 30_000_000, currency: 'TZS' })).json();
    expect(sim.rule.rule_code).toBe('KE-PUR-BIG');
    expect(sim.reserved).toEqual(['PUR-4 v1']);
    expect(sim.steps.some((s: any) => s.scope === 'group' && s.reserved_from_group)).toBe(true);

    const bl = await withTenant(A.tenantId, trx => trx.insertInto('finance_business_lines').values({ tenant_id: A.tenantId, name: 'Kenya ops', code: `KE${randomUUID().slice(0, 4)}`, entity_id: kenya } as any).returning('id').executeTakeFirstOrThrow());
    const big = await finopsPo(30_000_000, 'Bravo Traders', 'SENT', { business_line_id: bl.id });
    const codes = await codesFor(big);
    expect(codes).toContain('CENTRAL_SIGNOFF_MISSING');
    expect(codes).toContain('PROC_NO_TENDER');
    expect((await decisionFor(big)).entity_id).toBe(kenya);
  });

  it('shows a scoped viewer only their entity, and lets admins resolve deviations with a reason', async () => {
    const all = (await call(A, 'GET', `${G}/decisions?limit=500`)).json();
    const ke = (await call(keViewer, 'GET', `${G}/decisions?limit=500`)).json();
    expect(all.total).toBeGreaterThan(ke.total);
    expect(ke.rows.length).toBeGreaterThan(0);
    expect(ke.rows.every((r: any) => r.entity_id === kenya)).toBe(true);
    const hidden = all.rows.find((r: any) => r.entity_id !== kenya);
    expect((await call(keViewer, 'GET', `${G}/decisions/${hidden.id}`)).statusCode).toBe(404);

    const flagged = all.rows.find((r: any) => r.open_deviations > 0);
    const detail = (await call(A, 'GET', `${G}/decisions/${flagged.id}`)).json();
    const dev = detail.deviations[0];
    expect((await call(keViewer, 'POST', `${G}/deviations/${dev.id}/resolve`, { status: 'explained', resolution: 'Emergency purchase' })).statusCode).toBe(403);
    expect((await call(director, 'POST', `${G}/deviations/${dev.id}/resolve`, { status: 'accepted_exception', resolution: 'Emergency purchase' })).statusCode).toBe(400);
    const ok = await call(director, 'POST', `${G}/deviations/${dev.id}/resolve`, { status: 'accepted_exception', resolution: 'Emergency purchase after the crane failed', exception_expires_at: day(30) });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().resolved_by).toBe(director.userId);
    const summary = (await call(A, 'GET', `${G}/summary`)).json();
    expect(summary.by_conformance.find((r: any) => r.conformance === 'deviated').n).toBeGreaterThan(0);
  });

  it('holds a FinOps order at send until the tender and approvals are in place, then lets it go', async () => {
    const created = await call(manager, 'POST', '/v1/purchase-orders', { supplier_id: sup['Bravo Traders'], supplier_name: 'Bravo Traders', currency: 'TZS', lines: [{ description: 'Generator 200 kVA', qty: 1, unit_price: 8_000_000 }] });
    expect(created.statusCode, created.body).toBe(201);
    const po = created.json();
    const held = await call(manager, 'PATCH', `/v1/purchase-orders/${po.id}/status`, { status: 'SENT' });
    expect(held.statusCode, held.body).toBe(409);
    expect(held.json().code).toBe('GOVERNANCE_HOLD');
    expect(held.json().reasons.join(' ')).toMatch(/tender/i);
    const decisionId = held.json().decision_id;

    // The person who raised it cannot sign it; a junior is not in the matrix.
    expect((await call(manager, 'POST', `${G}/decisions/${decisionId}/approve`, {})).statusCode).toBe(403);
    expect((await call(junior, 'POST', `${G}/decisions/${decisionId}/approve`, {})).statusCode).toBe(403);
    const detail = (await call(director, 'GET', `${G}/decisions/${decisionId}`)).json();
    expect(detail.can_sign).toContain('Finance director');
    expect(detail.still_needed.length).toBeGreaterThan(0);

    // Run a compliant tender: three quotes, awarded to the lowest (Bravo).
    const rfq = randomUUID();
    await withTenant(A.tenantId, trx => trx.insertInto('project_rfqs').values({ id: rfq, tenant_id: A.tenantId, project_id: project, rfq_number: 'RFQ-GEN', title: 'Generator', submission_deadline: day(-2) }).execute());
    await withTenant(A.tenantId, trx => trx.insertInto('project_rfq_suppliers').values([
      { tenant_id: A.tenantId, rfq_id: rfq, supplier_id: sup['Bravo Traders'], quoted_amount: 8_000_000, currency: 'TZS' },
      { tenant_id: A.tenantId, rfq_id: rfq, supplier_id: sup['Charlie Ltd'], quoted_amount: 8_400_000, currency: 'TZS' },
      { tenant_id: A.tenantId, rfq_id: rfq, supplier_id: sup['Alpha Supplies'], quoted_amount: 9_100_000, currency: 'TZS' },
    ]).execute());
    expect((await call(manager, 'PATCH', `/v1/purchase-orders/${po.id}`, { rfq_id: rfq })).statusCode).toBe(200);
    const stillHeld = await call(manager, 'PATCH', `/v1/purchase-orders/${po.id}/status`, { status: 'SENT' });
    expect(stillHeld.statusCode).toBe(409);
    expect(stillHeld.json().reasons.join(' ')).not.toMatch(/tender/i);

    const budgetOwner = await A.addUser('MANAGER');
    expect((await call(budgetOwner, 'POST', `${G}/decisions/${decisionId}/approve`, { comment: 'Needed for the cold room' })).statusCode).toBe(200);
    expect((await call(budgetOwner, 'POST', `${G}/decisions/${decisionId}/approve`, {})).statusCode).toBe(409);
    expect((await call(director, 'POST', `${G}/decisions/${decisionId}/approve`, {})).statusCode).toBe(200);
    const sent = await call(manager, 'PATCH', `/v1/purchase-orders/${po.id}/status`, { status: 'SENT' });
    expect(sent.statusCode, sent.body).toBe(200);
    const d = await decisionFor(po.id);
    expect(d.status).toBe('executed');
    expect(d.conformance).toBe('followed');
    expect(await codesFor(po.id)).toEqual([]);
  });

  it('refuses self-approval of a supplier bill even by its named approver', async () => {
    await withTenant(A.tenantId, trx => GLService.seedChartOfAccounts(trx, A.tenantId));
    const wf = await withTenant(A.tenantId, trx => trx.insertInto('ap_approval_workflows').values({ tenant_id: A.tenantId, name: `AP ${randomUUID().slice(0, 4)}`, min_amount: '0', approver_user_id: finance.userId }).returning('id').executeTakeFirstOrThrow());
    const billId = randomUUID();
    await withTenant(A.tenantId, trx => trx.insertInto('supplier_bills').values({ id: billId, tenant_id: A.tenantId, bill_number: `B-${billId.slice(0, 5)}`, supplier_id: sup['Charlie Ltd'], supplier_name: 'Charlie Ltd', status: 'PENDING_APPROVAL', currency: 'TZS', subtotal: 1_000_000, total: 1_000_000, created_by: finance.userId, approval_workflow_id: wf.id } as any).execute());
    const r = await call(finance, 'POST', `/v1/bills/${billId}/approve`);
    expect(r.statusCode, r.body).toBe(403);
    expect(r.json().error).toMatch(/someone else/);
  });

  it('books an owner-funded petty cash top-up as owed to that person, and records it in the register', async () => {
    await withTenant(A.tenantId, trx => GLService.seedChartOfAccounts(trx, A.tenantId));
    const wallet = await PettiService.createWallet(A.tenantId, A.userId, { name: `Front desk ${randomUUID().slice(0, 4)}` });
    const res = await call(A, 'POST', `/v1/petti/wallets/${wallet.id}/deposits`, { amount: 250_000, funding_source: 'owner_funds' });
    expect(res.statusCode).toBe(400);
    const ok = await call(A, 'POST', `/v1/petti/wallets/${wallet.id}/deposits`, { amount: 250_000, funding_source: 'owner_funds', funded_by_user_id: director.userId, reference: 'Cash from pocket' });
    expect(ok.statusCode, ok.body).toBe(201);
    const dep = ok.json();
    expect(dep.funding_source).toBe('owner_funds');
    const credit = await withTenant(A.tenantId, trx => trx.selectFrom('journal_lines as l').innerJoin('chart_of_accounts as c', 'c.id', 'l.account_id')
      .select(['c.code', 'l.credit']).where('l.journal_entry_id', '=', dep.journal_entry_id).where('l.credit', '>', 0 as any).executeTakeFirstOrThrow());
    expect(credit.code).toBe('2550');
    expect(Number(credit.credit)).toBe(250_000);
    const d = await decisionFor(dep.id);
    expect(d.decision_type).toBe('petty_cash_topup');
    expect(d.title).toMatch(/own money/);
    // An ordinary top-up still comes from the bank.
    const bank = (await call(A, 'POST', `/v1/petti/wallets/${wallet.id}/deposits`, { amount: 50_000 })).json();
    const bankCredit = await withTenant(A.tenantId, trx => trx.selectFrom('journal_lines as l').innerJoin('chart_of_accounts as c', 'c.id', 'l.account_id')
      .select('c.code').where('l.journal_entry_id', '=', bank.journal_entry_id).where('l.credit', '>', 0 as any).executeTakeFirstOrThrow());
    expect(bankCredit.code).toBe('1010');
  });

  it('logs control-setting and approval-tier changes with before/after values, masking secrets', async () => {
    const r1 = await call(A, 'PATCH', '/v1/settings', { ap_approval_required: true });
    expect(r1.statusCode, r1.body).toBe(200);
    const r2 = await call(A, 'PATCH', '/v1/settings', { 'gw-stripe': { pub: 'pk_test_123', sec: 'sk_live_very_secret' } });
    expect(r2.statusCode, r2.body).toBe(200);
    // Cosmetic settings are not governed.
    expect((await call(A, 'PATCH', '/v1/settings', { documentTemplates: { invoice: 'classic' } })).statusCode).toBe(200);
    const changes = (await call(A, 'GET', `${G}/policy-changes`)).json();
    const ap = changes.find((c: any) => c.area === 'settings' && c.key === 'ap_approval_required');
    expect(ap.after_value).toBe(true);
    expect(ap.decision_number).toMatch(/^GOV-/);
    const gw = changes.find((c: any) => c.key === 'gw-stripe');
    expect(JSON.stringify(gw.after_value)).not.toContain('sk_live_very_secret');
    expect(gw.after_value.sec).toBe('•••');
    expect(changes.some((c: any) => c.key === 'documentTemplates')).toBe(false);

    const wf = await call(A, 'POST', '/v1/ap-approval-workflows', { name: `Director tier ${randomUUID().slice(0, 4)}`, min_amount: 5_000_000, approver_user_id: director.userId });
    expect(wf.statusCode, wf.body).toBe(201);
    expect((await call(A, 'PATCH', `/v1/ap-approval-workflows/${wf.json().id}`, { min_amount: 2_000_000 })).statusCode).toBe(200);
    const tiers = (await call(A, 'GET', `${G}/policy-changes`)).json().filter((c: any) => c.area === 'ap_approvals' && c.key === wf.json().name);
    expect(tiers).toHaveLength(2);
    const edit = tiers.find((c: any) => c.before_value);
    expect(edit.before_value.min_amount).toBe(5_000_000);
    expect(edit.after_value.min_amount).toBe(2_000_000);
  });

  it('records a role change made in Ondi or NexusHR as an acted-on decision', async () => {
    dispatchDomainEvent(A.tenantId, { type: 'user.role_changed', sourceApp: 'ondi', entityType: 'user', entityId: junior.userId, actorId: director.userId, payload: { userId: junior.userId, previous_role: 'JUNIOR', new_role: 'MANAGER' } });
    let row: any = null;
    for (let i = 0; i < 20 && !row; i++) {
      await new Promise(r => setTimeout(r, 150));
      row = await withTenant(A.tenantId, trx => trx.selectFrom('gov_decisions').selectAll().where('tenant_id', '=', A.tenantId).where('decision_type', '=', 'access_grant').executeTakeFirst());
    }
    expect(row).toBeTruthy();
    expect(row.status).toBe('executed');
    expect(row.requester_id).toBe(director.userId);
    expect(row.title).toMatch(/from JUNIOR to MANAGER/);
  });

  it('routes a decision request from a department with no app to the approvers the matrix names', async () => {
    const R = '/v1/comply/governance-requests';
    const rule = await call(A, 'POST', `${G}/rules`, { rule_code: 'MKT-1', name: 'Marketing campaigns', decision_type: 'marketing_campaign', approvers: [{ label: 'Finance officer', roles: ['FINANCE'], count: 1 }] });
    expect(rule.statusCode, rule.body).toBe(201);
    const sub = await call(A, 'POST', `${G}/rules/${rule.json().id}/submit`);
    expect(sub.statusCode, sub.body).toBe(200);
    expect((await call(director, 'POST', `${G}/rules/${rule.json().id}/activate`)).statusCode).toBe(200);

    const raised = await call(junior, 'POST', R, { decision_type: 'marketing_campaign', title: 'Q1 radio campaign', justification: 'Launch of the new cold-chain service in Dar es Salaam', amount: 3_000_000, currency: 'TZS', counterparty_name: 'Clouds Media' });
    expect(raised.statusCode, raised.body).toBe(201);
    const id = raised.json().id;
    expect(raised.json().still_needed.join(' ')).toMatch(/Finance officer/);

    // The finance officer sees it waiting; an unrelated colleague cannot open it.
    const inbox = (await call(finance, 'GET', R)).json();
    expect(inbox.awaiting.map((x: any) => x.id)).toContain(id);
    const bystander = await A.addUser('SALES');
    expect((await call(bystander, 'GET', `${R}/${id}`)).statusCode).toBe(404);
    expect((await call(bystander, 'POST', `${R}/${id}/approve`, {})).statusCode).toBe(403);
    const view = (await call(junior, 'GET', `${R}/${id}`)).json();
    expect(view.steps[0].signers.map((x: any) => x.id)).toContain(finance.userId);

    expect((await call(finance, 'POST', `${R}/${id}/approve`, { comment: 'Within the Q1 budget' })).statusCode).toBe(200);
    const after = (await call(junior, 'GET', `${R}/${id}`)).json();
    expect(after.status).toBe('approved');
    expect(after.conformance).toBe('followed');
    expect((await call(junior, 'GET', R)).json().mine.map((x: any) => x.id)).toContain(id);

    // Withdrawing works only for your own undecided request.
    const second = (await call(junior, 'POST', R, { decision_type: 'other', title: 'Office relocation study', justification: 'Lease ends in June and the team has grown' })).json();
    expect((await call(finance, 'POST', `${R}/${second.id}/withdraw`)).statusCode).toBe(409);
    expect((await call(junior, 'POST', `${R}/${second.id}/withdraw`)).statusCode).toBe(200);
  });

  it('sends live high-severity deviations to Zentra and exports the register as CSV', async () => {
    const events = await withTenant(A.tenantId, trx => trx.selectFrom('domain_events').select(['payload']).where('tenant_id', '=', A.tenantId).where('event_type', '=', 'governance.deviation_raised').execute());
    expect(events.length).toBeGreaterThan(0);
    const queued = await withTenant(A.tenantId, trx => trx.selectFrom('zentra_event_outbox' as any).select(['payload']).where('tenant_id', '=', A.tenantId).where('event_name', '=', 'governance.deviation_raised').execute());
    expect(queued.length).toBeGreaterThan(0);
    const payload = JSON.parse(typeof (queued[0] as any).payload === 'string' ? (queued[0] as any).payload : JSON.stringify((queued[0] as any).payload));
    expect(payload.safe_metadata.decision_number).toMatch(/^GOV-/);
    expect(payload.safe_metadata.deviation).toBeTruthy();

    const csv = await call(A, 'GET', `${G}/decisions.csv?conformance=deviated`);
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    const lines = csv.body.split('\n');
    expect(lines[0]).toMatch(/^decision_number,decision_type/);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.slice(1).every((l: string) => l.includes('deviated'))).toBe(true);
  });

  it('lets an approver sign a held order on the FinOps order itself', async () => {
    const created = await call(manager, 'POST', '/v1/purchase-orders', { supplier_id: sup['Delta Racking'], supplier_name: 'Delta Racking', currency: 'TZS', lines: [{ description: 'Pallet racking', qty: 1, unit_price: 2_000_000 }] });
    expect(created.statusCode, created.body).toBe(201);
    const po = created.json();
    const mine = (await call(manager, 'GET', `/v1/purchase-orders/${po.id}/governance`)).json();
    expect(mine.governed).toBe(true);
    expect(mine.blocked).toBe(true);
    expect(mine.is_requester).toBe(true);
    expect(mine.can_sign).toEqual([]);
    expect((await call(manager, 'POST', `/v1/purchase-orders/${po.id}/governance/approve`, {})).statusCode).toBe(403);
    expect((await call(director, 'POST', `/v1/purchase-orders/${po.id}/governance/reject`, {})).statusCode).toBe(400);

    // Whoever the matrix names signs, until nothing is missing.
    const signers = [director, finance, await A.addUser('MANAGER')];
    for (const who of signers) {
      const g = (await call(who, 'GET', `/v1/purchase-orders/${po.id}/governance`)).json();
      if (!g.blocked) break;
      if (!g.can_sign.length) continue;
      const r = await call(who, 'POST', `/v1/purchase-orders/${po.id}/governance/approve`, { comment: 'Racking for the new bay' });
      expect(r.statusCode, r.body).toBe(200);
    }
    const after = (await call(manager, 'GET', `/v1/purchase-orders/${po.id}/governance`)).json();
    expect(after.blocked, JSON.stringify(after.still_needed)).toBe(false);
    expect(after.approvals.length).toBeGreaterThan(0);
    expect((await call(manager, 'PATCH', `/v1/purchase-orders/${po.id}/status`, { status: 'SENT' })).statusCode).toBe(200);
    expect(await codesFor(po.id)).toEqual([]);
    expect((await decisionFor(po.id)).conformance).toBe('followed');
  });

  it('records leave decisions, and flags a manager approving their own leave', async () => {
    const rule = await call(A, 'POST', `${G}/rules`, { rule_code: 'LEAVE-1', name: 'Leave', decision_type: 'leave', approvers: [{ label: 'Line manager', roles: ['MANAGER', 'ADMIN'], count: 1 }] });
    expect(rule.statusCode, rule.body).toBe(201);
    const sub = await call(A, 'POST', `${G}/rules/${rule.json().id}/submit`);
    expect(sub.statusCode, sub.body).toBe(200);
    expect((await call(director, 'POST', `${G}/rules/${rule.json().id}/activate`)).statusCode).toBe(200);
    const leave = async (userId: string) => (await withTenant(A.tenantId, trx => trx.insertInto('hr_leaves').values({ tenant_id: A.tenantId, user_id: userId, type: 'Annual', from_date: day(10), to_date: day(11), days: 2, status: 'PENDING' }).returning('id').executeTakeFirstOrThrow())).id;

    const ok = await leave(junior.userId);
    const r = await call(manager, 'PATCH', `/v1/hr/leaves/${ok}/status`, { status: 'APPROVED' });
    expect(r.statusCode, r.body).toBe(200);
    const d = await decisionFor(ok);
    expect(d.decision_type).toBe('leave');
    expect(d.status).toBe('approved');
    expect(d.conformance).toBe('followed');

    const own = await leave(director.userId);
    expect((await call(director, 'PATCH', `/v1/hr/leaves/${own}/status`, { status: 'APPROVED' })).statusCode).toBe(200);
    expect(await codesFor(own)).toContain('APPR_SELF');

    const refused = await leave(junior.userId);
    expect((await call(manager, 'PATCH', `/v1/hr/leaves/${refused}/status`, { status: 'REJECTED' })).statusCode).toBe(200);
    const rej = await decisionFor(refused);
    expect(rej.status).toBe('rejected');
    const who = await withTenant(A.tenantId, trx => trx.selectFrom('gov_decision_approvals').select(['user_id', 'decision']).where('decision_id', '=', rej.id).execute());
    expect(who).toEqual([{ user_id: manager.userId, decision: 'rejected' }]);
  });

  it('records an emergency access request with each reviewer signature', async () => {
    const reqId = await withTenant(A.tenantId, async trx => {
      const role = await trx.insertInto('ondi_org_roles').values({ tenant_id: A.tenantId, name: `Break glass ${randomUUID().slice(0, 4)}`, permissions: JSON.stringify(['governance.view']) }).returning('id').executeTakeFirstOrThrow();
      return (await trx.insertInto('ondi_org_access_requests').values({ tenant_id: A.tenantId, user_id: junior.userId, role_id: role.id, reason: 'Production incident', break_glass: true, required_approvals: 2, expires_in_hours: 4 }).returning('id').executeTakeFirstOrThrow()).id;
    });
    const first = await call(director, 'POST', `/v1/ondi/org/access-requests/${reqId}/approve`);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().finalized).toBe(false);
    let d = await decisionFor(reqId);
    expect(d.decision_type).toBe('access_grant');
    expect(d.status).toBe('pending');
    const second = await call(A, 'POST', `/v1/ondi/org/access-requests/${reqId}/approve`);
    expect(second.json().finalized).toBe(true);
    d = await decisionFor(reqId);
    expect(d.status).toBe('executed');
    const signed = await withTenant(A.tenantId, trx => trx.selectFrom('gov_decision_approvals').select('user_id').where('decision_id', '=', d.id).execute());
    expect(signed.map(x => x.user_id).sort()).toEqual([director.userId, A.userId].sort());
  });

  it('converts an amount in another currency into the rule band at the published rate, and says so', async () => {
    // A fixed historic date, so the test rate can't stand in for a real one.
    const rateDate = '2001-01-01';
    const { GovernanceService } = await import('../services/governance/governance.service.js');
    await dbPlatform.insertInto('fx_rates').values({ rate_date: rateDate, base_currency: 'USD', quote_currency: 'TZS', rate: 2500, source: 'governance-test' })
      .onConflict(oc => oc.columns(['rate_date', 'base_currency', 'quote_currency']).doNothing()).execute();
    try {
      await withTenant(A.tenantId, trx => trx.insertInto('gov_authority_rules').values({ tenant_id: A.tenantId, rule_code: 'INV-FX', name: 'Capital spend', decision_type: 'investment', currency: 'TZS', min_amount: 1_000_000, approvers: JSON.stringify([{ label: 'Director', roles: ['ADMIN'], count: 1 }]) as any, status: 'active', effective_from: '2000-01-01' }).execute());
      const at = new Date('2001-01-02T10:00:00Z');
      const usd = await withTenant(A.tenantId, trx => GovernanceService.recordDecision(trx, A.tenantId, { decisionType: 'investment', sourceApp: 'complyos', sourceType: 'fx_test', sourceId: randomUUID(), title: 'Forklift (USD)', amount: 1000, currency: 'USD', requesterId: junior.userId, status: 'pending', requestedAt: at }));
      const row = await withTenant(A.tenantId, trx => trx.selectFrom('gov_decisions').select(['rule_code', 'conformance', 'facts']).where('id', '=', usd.id).executeTakeFirstOrThrow());
      expect(row.rule_code).toBe('INV-FX');
      const facts = typeof row.facts === 'string' ? JSON.parse(row.facts) : row.facts as any;
      expect(facts._fx).toMatchObject({ from: 'USD', to: 'TZS', rate: 2500, converted: 2_500_000 });

      // No published EUR rate for that date: reported, not guessed.
      const eur = await withTenant(A.tenantId, trx => GovernanceService.recordDecision(trx, A.tenantId, { decisionType: 'investment', sourceApp: 'complyos', sourceType: 'fx_test', sourceId: randomUUID(), title: 'Forklift (EUR)', amount: 1000, currency: 'EUR', requesterId: junior.userId, status: 'pending', requestedAt: at }));
      const e = await withTenant(A.tenantId, trx => trx.selectFrom('gov_decisions').select(['rule_code', 'conformance']).where('id', '=', eur.id).executeTakeFirstOrThrow());
      expect(e.rule_code).toBeNull();
      expect(e.conformance).toBe('unverified');
    } finally {
      await dbPlatform.deleteFrom('fx_rates').where('rate_date', '=', rateDate).where('source', '=', 'governance-test').execute();
    }
  });

  it('backfill is idempotent and marks rebuilt records', async () => {
    const r1 = await call(A, 'POST', `${G}/backfill`);
    expect(r1.statusCode, r1.body).toBe(200);
    // The first run picks up records created without capture (the bill inserted directly above); a second run adds nothing.
    const before = (await call(A, 'GET', `${G}/decisions?limit=500`)).json().total;
    const billRow = await withTenant(A.tenantId, trx => trx.selectFrom('gov_decisions').select(['reconstructed']).where('tenant_id', '=', A.tenantId).where('decision_type', '=', 'supplier_bill').executeTakeFirstOrThrow());
    expect(billRow.reconstructed).toBe(true);
    const r2 = await call(A, 'POST', `${G}/backfill`);
    expect(r2.json()).toEqual(r1.json());
    expect((await call(A, 'GET', `${G}/decisions?limit=500`)).json().total).toBe(before);
    expect((await call(finance, 'POST', `${G}/backfill`)).statusCode).toBe(403);
  });
});
