import { describe, it, expect, beforeAll } from 'vitest';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

/** A garage's owner runs payroll, expenses and campaigns through the other Hudumika apps. */
describe('Gulax: the owner runs the business in the other Hudumika apps', () => {
  let t: TestTenant; let owner: { userId: string; token: string }; let finance: typeof owner; let manager: typeof owner; let tech: typeof owner;
  const call = async (method: any, url: string, token: string, payload?: any) => {
    const r = await (await getApp()).inject({ method, url, headers: authHeaders(token), ...(payload !== undefined ? { payload } : {}) });
    return { status: r.statusCode, body: r.body ? r.json() : null };
  };
  const apps = (enabled: Record<string, boolean>) => withTenant(t.tenantId, trx => {
    const settings = JSON.stringify({ 'enabled-apps': enabled, company: { currency: 'TZS' } });
    return trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings } as any).onConflict(oc => oc.column('tenant_id').doUpdateSet({ settings })).execute();
  });
  const account = (code: string) => withTenant(t.tenantId, async trx => Number((await sql<any>`select coalesce(sum(l.debit - l.credit), 0) as n from journal_lines l
    join journal_entries e on e.id = l.journal_entry_id join chart_of_accounts a on a.id = l.account_id where e.tenant_id = ${t.tenantId} and a.code = ${code}`.execute(trx)).rows[0].n));
  const tiles = async (token: string) => Object.fromEntries((await call('GET', '/v1/gulax/business-apps', token)).body.apps.map((a: any) => [a.key, a]));

  beforeAll(async () => {
    t = await createTestTenant();
    await apps({ gulax: true, finops: true, nexushr: true, petti: true, pulse: true });
    [owner, finance, manager, tech] = [await t.addUser('OWNER' as any), await t.addUser('FINANCE'), await t.addUser('MANAGER'), await t.addUser('TECHNICIAN' as any)];
    await withTenant(t.tenantId, async trx => {
      await GLService.seedChartOfAccounts(trx, t.tenantId);
      // An older workspace, set up before these accounts joined the standard chart.
      await trx.deleteFrom('chart_of_accounts').where('tenant_id', '=', t.tenantId).where('code', 'in', ['5100', '5110', '2110', '2120', '5101']).execute();
    });
  });

  it('adds the Tanzania rates once, and only for an admin', async () => {
    expect((await call('GET', '/v1/payroll/settings', owner.token)).body.configured).toBe(false);
    expect((await call('POST', '/v1/payroll/settings/load-rates', finance.token, {})).status).toBe(403);
    expect((await call('POST', '/v1/payroll/settings/load-rates', owner.token, {})).body.added).toBe(true);
    expect((await call('POST', '/v1/payroll/settings/load-rates', owner.token, {})).body.added).toBe(false);
    const s = (await call('GET', '/v1/payroll/settings', owner.token)).body;
    expect(s.configured).toBe(true);
    expect(s.bands.RESIDENT).toHaveLength(5);
    expect(s.schemes.map((x: any) => x.code).sort()).toEqual(['NHIF', 'NSSF', 'SDL', 'WCF']);
  });

  it('keeps a rate the workspace has changed', async () => {
    const wcf = (await call('GET', '/v1/payroll/settings/schemes', owner.token)).body.find((s: any) => s.code === 'WCF');
    expect((await call('PATCH', `/v1/payroll/settings/schemes/${wcf.id}`, owner.token, { employer_pct: 0.6 })).status).toBe(200);
    await call('POST', '/v1/payroll/settings/load-rates', owner.token, {});
    const after = (await call('GET', '/v1/payroll/settings/schemes', owner.token)).body.filter((s: any) => s.code === 'WCF');
    expect(after).toHaveLength(1);
    expect(Number(after[0].employer_pct)).toBe(0.6);
    await call('PATCH', `/v1/payroll/settings/schemes/${wcf.id}`, owner.token, { employer_pct: 0.5 });
  });

  it('finance prepares payroll, the owner approves it, and paying posts to accounts the chart was missing', async () => {
    expect((await call('POST', `/v1/hr/employments/${tech.userId}/compensation`, owner.token, { base_salary: 390000, effective_date: '2026-01-01' })).status).toBe(200);
    const run = (await call('POST', '/v1/payroll/runs', finance.token, { period_year: 2026, period_month: 11 })).body;
    const calc = await call('POST', `/v1/payroll/runs/${run.id}/calculate`, finance.token, {});
    expect(calc.status, JSON.stringify(calc.body)).toBe(200);
    expect((await tiles(owner.token)).payroll.figure.label).toContain('waiting for approval');
    expect((await call('POST', `/v1/payroll/runs/${run.id}/approve`, finance.token, {})).status).toBe(403);
    expect((await call('POST', `/v1/payroll/runs/${run.id}/approve`, owner.token, {})).status).toBe(200);
    const paid = await call('POST', `/v1/payroll/runs/${run.id}/mark-paid`, owner.token, {});
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(await account('5100')).toBe(390000);
    expect(await account('5110')).toBe(52650);   // pension 10%, health 3%, workers' compensation 0.5%
    expect(await account('2110')).toBe(-6480);   // 8% of what is left over 270,000 after the pension
    expect(await account('1010')).toBe(-332820);
    expect((await tiles(owner.token)).payroll.figure).toMatchObject({ value: 332820, label: expect.stringMatching(/, paid$/) });
  });

  it('lets a person approve their own payroll only while nobody else can, and records it', async () => {
    const solo = await createTestTenant('OWNER' as any);
    await withTenant(solo.tenantId, trx => trx.insertInto('tenant_settings').values({ tenant_id: solo.tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true, nexushr: true, finops: true }, company: { currency: 'TZS' } }) } as any).execute());
    const worker = await solo.addUser('TECHNICIAN' as any);
    await call('POST', '/v1/payroll/settings/load-rates', solo.token, {});
    expect((await call('POST', `/v1/hr/employments/${worker.userId}/compensation`, solo.token, { base_salary: 390000, effective_date: '2026-01-01' })).status).toBe(200);
    const run = (await call('POST', '/v1/payroll/runs', solo.token, { period_year: 2026, period_month: 11 })).body;
    expect((await call('POST', `/v1/payroll/runs/${run.id}/calculate`, solo.token, {})).status).toBe(200);
    // While a finance person is active, they must approve it.
    const other = await solo.addUser('FINANCE');
    expect((await call('GET', `/v1/payroll/runs/${run.id}`, solo.token)).body.other_approvers).toHaveLength(1);
    expect((await call('POST', `/v1/payroll/runs/${run.id}/approve`, solo.token, {})).status).toBe(403);
    expect((await call('PATCH', `/v1/hr/staff/${other.userId}/status`, solo.token, { active: false })).status).toBe(200);
    const done = await call('POST', `/v1/payroll/runs/${run.id}/approve`, solo.token, {});
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.approved_by).toBe(done.body.created_by);
    const log = await withTenant(solo.tenantId, trx => trx.selectFrom('hr_activity_log').select('action').where('tenant_id', '=', solo.tenantId).where('module', '=', 'Payroll').execute());
    expect(log.some(l => l.action.includes('which they also prepared'))).toBe(true);
    await solo.cleanup();
  }, 120000);

  it('refuses an account code that is not in the standard chart', async () => {
    await expect(GLService.post(t.tenantId, { entryDate: '2026-11-30', description: 'x', sourceModule: 'MANUAL', lines: [{ accountCode: '9998', debit: 1, credit: 0 }, { accountCode: '1010', debit: 0, credit: 1 }] } as any)).rejects.toThrow(/Unknown account/);
  });

  it('books rent to rent', async () => {
    expect((await call('POST', '/v1/finance/expenses', owner.token, { name: 'Workshop rent', amount: 700000, category: 'Rent' })).status).toBe(201);
    expect(await account('5101')).toBe(700000);
    expect((await tiles(owner.token)).expenses.figure.value).toBe(700000);
  });

  it('opens each app only to the roles and packages that have it', async () => {
    expect((await tiles(finance.token)).payroll.closed).toBeNull();
    expect((await tiles(finance.token)).campaigns.closed).toBe('role');
    expect((await tiles(manager.token)).payroll).toMatchObject({ closed: 'role', figure: null });
    expect((await call('GET', '/v1/gulax/business-apps', tech.token)).status).toBe(403);
    await apps({ gulax: true, finops: true, nexushr: true, petti: true, pulse: false });
    expect((await tiles(owner.token)).campaigns).toMatchObject({ closed: 'not_in_package', figure: null });
  });

  it("an admin can't demote or switch off the owner", async () => {
    for (const [method, url, body] of [['PATCH', `/v1/hr/staff/${owner.userId}/role`, { role: 'JUNIOR' }], ['PATCH', `/v1/hr/staff/${owner.userId}/status`, { active: false }],
      ['PATCH', `/v1/ondi/users/${owner.userId}/role`, { role: 'JUNIOR' }], ['PATCH', `/v1/ondi/users/${owner.userId}/status`, { active: false }]] as const) {
      const r = await call(method, url, t.token, body);
      expect(r.status, `${url} ${JSON.stringify(r.body)}`).toBe(403);
    }
  });
});
