// What a workspace is charged for: upgrades, yearly add-ons, and prices in two currencies.
// Runs the real routes and invoices on disposable workspaces.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbPlatform, withTenant } from '../db/client.js';
import { addonChargeToday, generatePeriodInvoice, periodBounds, prorationFactor, quotePlanChange } from '../services/subscription-billing.service.js';
import { authHeaders, createTestTenant, getApp, type TestTenant } from './helpers.js';

const made: TestTenant[] = [];
afterAll(async () => { for (const t of made) await t.cleanup(); });

async function workspace(plan: string, cycle: 'monthly' | 'annual' = 'monthly', createdAt?: Date) {
  const t = await createTestTenant('TENANT_ADMIN');
  made.push(t);
  await dbPlatform.updateTable('tenants').set({ plan, billing_cycle: cycle, ...(createdAt ? { created_at: createdAt } : {}) } as any).where('id', '=', t.tenantId).execute();
  return t;
}
const call = async (t: TestTenant, method: 'GET' | 'POST', url: string, payload?: object) =>
  (await getApp()).inject({ method, url, headers: authHeaders(t.token), ...(payload ? { payload } : {}) });
const bill = (t: TestTenant, now?: Date) => withTenant(t.tenantId, trx => generatePeriodInvoice(trx, t.tenantId, now));
const invoices = (t: TestTenant) => dbPlatform.selectFrom('subscription_invoices').selectAll().where('tenant_id', '=', t.tenantId).orderBy('created_at').execute() as Promise<any[]>;
const change = (t: TestTenant, plan: string, billing_cycle?: string) => call(t, 'POST', '/v1/billing/plan-change', { plan, ...(billing_cycle ? { billing_cycle } : {}) });
const preview = async (t: TestTenant, plan: string, cycle = 'monthly') => (await call(t, 'GET', `/v1/billing/plan-change/preview?plan=${plan}&billing_cycle=${cycle}`)).json().data;

/** A signup month five months back, so the workspace is in the middle of its billing year. */
const midYear = () => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - 5, 10)); };
const annualShare = () => prorationFactor(new Date(), 'annual', midYear().getUTCMonth());

beforeAll(async () => { await getApp(); });

describe('upgrading part-way through a period', () => {
  it('invoices the difference for the days left, exactly as quoted, once', async () => {
    const t = await workspace('business-tzs');
    await bill(t);
    const quoted = await preview(t, 'scale-tzs');
    expect(quoted).toMatchObject({ currency: 'TZS', next_invoice: 0, charge_today: Math.round(120000 * prorationFactor(new Date())) });

    const up = await change(t, 'scale-tzs');
    expect(up.statusCode, up.body).toBe(200);
    expect(Number(up.json().invoice.amount)).toBe(quoted.charge_today);
    const [, inv] = await invoices(t);
    expect(inv).toMatchObject({ kind: 'proration', status: 'due', currency: 'TZS', plan_code: 'scale-tzs' });
    expect(inv.line_items[0].description).toContain('Upgrade from Business to Scale');
    expect((await bill(t)).created).toBe(false);

    // Down and up again in the same period: already paid for.
    expect((await preview(t, 'business-tzs')).charge_today).toBe(0);
    expect((await change(t, 'business-tzs')).json()).toMatchObject({ success: true, invoice: null });
    expect((await change(t, 'scale-tzs')).json().invoice).toBeNull();
    expect(await invoices(t)).toHaveLength(2);

    // Next month is the plain full price, with no leftovers.
    const n = new Date();
    const next = await bill(t, new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 10)));
    expect(Number(next.invoice.amount)).toBe(199000);
  });

  it('charges nothing extra when the period is not invoiced yet: its invoice carries the new price', async () => {
    const t = await workspace('business-tzs');
    expect(await preview(t, 'scale-tzs')).toMatchObject({ charge_today: 0, next_invoice: 199000 });
    expect((await change(t, 'scale-tzs')).json().invoice).toBeNull();
    expect(Number((await bill(t)).invoice.amount)).toBe(199000);
    expect(await invoices(t)).toHaveLength(1);
  });

  it('counts the days left in the year, not the month, for a yearly workspace', async () => {
    const t = await workspace('business-tzs', 'annual', midYear());
    expect(Number((await bill(t)).invoice.amount)).toBe(790000);
    const r = await change(t, 'scale-tzs');
    expect(Number(r.json().invoice.amount)).toBe(Math.round(1200000 * annualShare()));
  });

  it('moving to yearly in the month it starts takes off the month already paid', async () => {
    const t = await workspace('business-tzs', 'monthly', new Date());
    await bill(t);
    expect(Number((await change(t, 'scale-tzs', 'annual')).json().invoice.amount)).toBe(1990000 - 79000);
  });

  it('a second request at the same moment is not billed twice', async () => {
    const t = await workspace('business-tzs');
    await bill(t);
    const both = await Promise.all([change(t, 'scale-tzs'), change(t, 'scale-tzs')]);
    expect(both.filter(r => r.statusCode === 200)).toHaveLength(1);
    expect(await invoices(t)).toHaveLength(2);
  });

  it('on the last day of the month only that day is charged', async () => {
    const t = await workspace('business-tzs');
    const pkgs = await dbPlatform.selectFrom('packages').selectAll().where('code', 'in', ['business-tzs', 'scale-tzs']).execute();
    const pkg = (c: string) => pkgs.find(p => p.code === c);
    const last = new Date('2026-04-30T22:00:00Z');
    await bill(t, last);
    const q = await withTenant(t.tenantId, trx => quotePlanChange(trx, t.tenantId, { pkg: pkg('business-tzs'), cycle: 'monthly' }, { pkg: pkg('scale-tzs'), cycle: 'monthly' }, last));
    expect(q.amount).toBe(4000);
  });
});

describe('add-ons on a yearly plan', () => {
  it('charges the yearly price for the rest of the year, then the full year at renewal', async () => {
    const t = await workspace('business-tzs', 'annual', midYear());
    await bill(t);
    const expected = Math.round(126000 * annualShare());
    const offer = (await call(t, 'GET', '/v1/addons')).json().data.find((a: any) => a.code === 'gulax-yard');
    expect(offer).toMatchObject({ billingCycle: 'annual', priceAnnual: 126000, currency: 'TZS', chargeToday: expected });
    const { end } = periodBounds(new Date(), 'annual', midYear().getUTCMonth());
    expect((await call(t, 'GET', '/v1/gulax/addons/yard')).json()).toMatchObject({ charge_today: expected, period_end: end.toISOString().slice(0, 10) });

    const inv = (await call(t, 'POST', '/v1/addons/gulax-yard/purchase', {})).json().proration_invoice;
    expect(Number(inv.amount)).toBe(expected);

    // Off and on again months later in the same year: still covered.
    await call(t, 'POST', '/v1/addons/gulax-yard/cancel', {});
    expect((await call(t, 'POST', '/v1/addons/gulax-yard/purchase', {})).json().proration_invoice).toBeNull();

    const renewal = await bill(t, new Date(end.getTime() + 5 * 86_400_000));
    expect(renewal.created).toBe(true);
    expect(Number(renewal.invoice.addons_amount)).toBe(126000);
  });

  it('an add-on with no yearly price costs twelve months, not nothing', () => {
    expect(addonChargeToday({ monthly: 10, annual: 120, currency: 'USD' }, new Date('2026-01-01T09:00:00Z'), 'annual', 0)).toBe(120);
  });
});

describe('prices in another currency than the plan', () => {
  it('a dollar add-on on a shilling plan is billed in dollars, on its own invoice', async () => {
    const t = await workspace('business-tzs');
    const bought = (await call(t, 'POST', '/v1/addons/storage-100gb/purchase', { quantity: 2 })).json().proration_invoice;
    expect(bought.currency).toBe('USD');
    const n = new Date();
    const next = await bill(t, new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 10)));
    expect(next.invoice).toMatchObject({ currency: 'TZS' });
    expect(Number(next.invoice.amount)).toBe(79000);
    const own = (await invoices(t)).filter(i => i.kind === 'addons');
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ currency: 'USD', status: 'due' });
    expect(Number(own[0].amount)).toBe(10);
  });
});

it('the plan list says which plans really open Gulax', async () => {
  const plans = (await (await getApp()).inject({ method: 'GET', url: '/v1/packages' })).json().data;
  const gulax = (code: string) => plans.find((p: any) => p.code === code).gulax_features;
  expect(gulax('workspace-free')).toEqual([]);
  expect(gulax('starter-tzs')).toEqual([]);
  expect(gulax('business-tzs')).toEqual(['gulax']);
  expect(gulax('scale-tzs')).toEqual(expect.arrayContaining(['gulax', 'gulax.anga']));
});
