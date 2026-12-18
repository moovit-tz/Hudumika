import { beforeAll, afterAll, it, expect } from 'vitest';
import { dbPlatform, withTenant } from '../db/client.js';
import { addonChargeToday, addonPriceFor, generatePeriodInvoice } from '../services/subscription-billing.service.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Yard & Parking and Wash Bays are two paid add-ons: each locks only its own part while off (records
// kept), charges the rest of the month once, and costs shillings in a Tanzanian workspace whatever
// currency its plan is in. Disposable tenants.
let a: TestTenant; // shilling plan
let b: TestTenant; // dollar plan, Tanzania
const call = async (t: TestTenant, method: any, url: string, payload?: any) =>
  (await getApp()).inject({ method, url, headers: authHeaders(t.token), ...(payload !== undefined ? { payload } : {}) });
const status = async (t: TestTenant, key: 'yard' | 'wash') => (await call(t, 'GET', `/v1/gulax/addons/${key}`)).json();
const buy = (t: TestTenant, key: 'yard' | 'wash') => call(t, 'POST', `/v1/addons/gulax-${key}/purchase`, {});
const cancel = (t: TestTenant, key: 'yard' | 'wash') => call(t, 'POST', `/v1/addons/gulax-${key}/cancel`, {});
const invoices = (t: TestTenant) => dbPlatform.selectFrom('subscription_invoices').selectAll().where('tenant_id', '=', t.tenantId).execute();
const monthsOn = (n: number) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + n, 10));
const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
let branchId = '', laneId = '', token = '';

beforeAll(async () => {
  for (const [plan, country] of [['business-tzs', null], ['enterprise', 'TZ']] as const) {
    const t = await createTestTenant();
    await dbPlatform.updateTable('tenants').set({ plan, country } as any).where('id', '=', t.tenantId).execute();
    await withTenant(t.tenantId, async trx => {
      await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true } }) as any }).execute();
      await GLService.seedChartOfAccounts(trx, t.tenantId);
    });
    if (plan === 'enterprise') b = t; else a = t;
  }
}, 180_000);
afterAll(async () => {
  for (const t of [a, b]) {
    if (!t) continue;
    await dbPlatform.deleteFrom('subscription_invoices').where('tenant_id', '=', t.tenantId).execute().catch(() => {});
    await dbPlatform.deleteFrom('tenant_addons').where('tenant_id', '=', t.tenantId).execute().catch(() => {});
    await t.cleanup();
  }
});

it('both are off until bought, and both are locked', async () => {
  expect((await call(a, 'GET', '/v1/gulax/settings')).json().modules).toMatchObject({ yard: false, wash: false });
  expect(await status(a, 'yard')).toMatchObject({ on: false, currency: 'TZS', monthly_price: 15000 });
  expect(await status(a, 'wash')).toMatchObject({ on: false, currency: 'TZS', monthly_price: 10000 });
  for (const url of ['wash/services', 'visits', `spaces?branch_id=${crypto.randomUUID()}`]) {
    const r = await call(a, 'GET', `/v1/gulax/yard/${url}`);
    expect(r.statusCode, url).toBe(403);
    expect(r.json().code).toBe('ADDON_OFF');
  }
});

it('Wash Bays alone: charged what was quoted, washing works, parking stays locked', async () => {
  const quoted = (await status(a, 'wash')).charge_today;
  const r = await buy(a, 'wash');
  expect(r.statusCode, r.body).toBe(201);
  expect(r.json().proration_invoice.currency).toBe('TZS');
  expect(Number(r.json().proration_invoice.amount)).toBe(quoted);
  expect((await call(a, 'GET', '/v1/gulax/settings')).json().modules).toMatchObject({ yard: false, wash: true });

  branchId = (await call(a, 'POST', '/v1/gulax/branches', { name: 'FIXTURE Yard', city: 'Dar es Salaam' })).json().branch.id;
  const add = (code: string, space_type: string) => call(a, 'POST', '/v1/gulax/yard/spaces', { branch_id: branchId, zone: 'Z', code, space_type });
  const lane = await add('W1', 'wash_lane');
  expect(lane.statusCode, lane.body).toBe(201);
  laneId = lane.json().space.id;
  expect((await add('P1', 'parking')).statusCode).toBe(403);
  for (const url of ['visits', `tariffs?branch_id=${branchId}`]) expect((await call(a, 'GET', `/v1/gulax/yard/${url}`)).statusCode, url).toBe(403);
  expect((await call(a, 'POST', '/v1/gulax/yard/assign', {})).statusCode).toBe(403);
  expect((await call(a, 'GET', `/v1/gulax/yard/board?branch_id=${branchId}`)).statusCode).toBe(200);
});

it('a wash is booked, started, finished and billed to a customer chosen at the till', async () => {
  const svc = (await call(a, 'POST', '/v1/gulax/yard/wash/services', { name: 'FIXTURE wash', size_class: 'medium', duration_minutes: 30, price: 12000 })).json().service;
  const booked = await call(a, 'POST', '/v1/gulax/yard/wash/bookings', { branch_id: branchId, lane_space_id: laneId, service_id: svc.id, starts: `${day}T09:00:00+03:00`, registration: 'ZZFIX1' });
  expect(booked.statusCode, booked.body).toBe(201);
  const id = booked.json().booking.id;
  const list = async () => (await call(a, 'GET', `/v1/gulax/yard/wash/bookings?branch_id=${branchId}&date=${day}`)).json().bookings;
  expect(await list()).toMatchObject([{ id, status: 'booked', lane: 'W1', service: 'FIXTURE wash', invoice_id: null, prepaid: false }]);
  for (const s of ['in_progress', 'completed']) expect((await call(a, 'PATCH', `/v1/gulax/yard/wash/bookings/${id}`, { status: s })).statusCode).toBe(200);
  expect((await call(a, 'POST', `/v1/gulax/yard/wash/bookings/${id}/settle`, {})).statusCode).toBe(409);
  expect((await call(a, 'POST', `/v1/gulax/yard/wash/bookings/${id}/settle`, { customer_id: crypto.randomUUID() })).statusCode).toBe(404);
  const customer = await withTenant(a.tenantId, trx => trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Customer' } as any).returning('id').executeTakeFirstOrThrow());
  const bill = await call(a, 'POST', `/v1/gulax/yard/wash/bookings/${id}/settle`, { customer_id: customer.id });
  expect(bill.statusCode, bill.body).toBe(200);
  expect((await list())[0]).toMatchObject({ invoice_id: bill.json().invoice_id, customer_name: 'FIXTURE Customer' });
});

it('the customer booking link offers only what is on', async () => {
  const link = await call(a, 'POST', '/v1/gulax/yard/booking-links', { branch_id: branchId });
  token = link.json().token;
  const open = async () => (await getApp()).inject({ method: 'GET', url: `/v1/gulax-booking/${token}` });
  expect((await open()).json()).toMatchObject({ takes: { wash: true, parking: false }, parking_spaces: [], tariff: null });
  const park = await (await getApp()).inject({ method: 'POST', url: `/v1/gulax-booking/${token}/parking`, payload: { space_id: laneId, registration: 'ZZFIX2', customer_name: 'FIXTURE', customer_phone: '0700000000',
    from: `${day}T09:00:00+03:00`, to: `${day}T10:00:00+03:00`, request_key: crypto.randomUUID() } });
  expect(park.statusCode, park.body).toBe(403);

  expect((await buy(a, 'yard')).statusCode).toBe(201);
  await cancel(a, 'wash');
  expect((await open()).json()).toMatchObject({ takes: { wash: false, parking: true }, services: [], lanes: [] });
  expect((await (await getApp()).inject({ method: 'GET', url: `/v1/gulax-booking/${token}/slots?service_id=${crypto.randomUUID()}&date=${day}` })).statusCode).toBe(403);
  await cancel(a, 'yard');
  expect((await open()).statusCode).toBe(403);
});

it('Yard & Parking alone: no wash lanes or wash pages', async () => {
  await buy(a, 'yard');
  expect((await call(a, 'GET', `/v1/gulax/yard/spaces?branch_id=${branchId}`)).json().spaces).toEqual([]);
  expect((await call(a, 'GET', '/v1/gulax/yard/wash/services')).statusCode).toBe(403);
  expect((await call(a, 'POST', '/v1/gulax/yard/spaces', { branch_id: branchId, zone: 'Z', code: 'P1', space_type: 'parking' })).statusCode).toBe(201);
});

it('off and on again in the same month is not charged twice, each on its own', async () => {
  expect(await status(a, 'wash')).toMatchObject({ on: false, already_billed: true, charge_today: 0 });
  expect((await buy(a, 'wash')).json().proration_invoice).toBeNull();
  expect(await invoices(a)).toHaveLength(2); // one per add-on
});

it('next month carries both full prices; a free grant is never invoiced', async () => {
  const { invoice } = await withTenant(a.tenantId, trx => generatePeriodInvoice(trx, a.tenantId, monthsOn(1)));
  expect(invoice.currency).toBe('TZS');
  expect(Number(invoice.addons_amount)).toBe(25000);
  await dbPlatform.updateTable('tenant_addons').set({ complimentary: true }).where('tenant_id', '=', a.tenantId).where('addon_code', '=', 'gulax-yard').execute();
  expect((await status(a, 'yard')).free).toBe(true);
  expect((await status(a, 'wash')).free).toBe(false);
  const next = await withTenant(a.tenantId, trx => generatePeriodInvoice(trx, a.tenantId, monthsOn(2)));
  expect(Number(next.invoice.addons_amount)).toBe(10000);
  // Switching a free one off ends the free grant: it's paid from then on.
  await cancel(a, 'yard'); await buy(a, 'yard');
  expect(await status(a, 'yard')).toMatchObject({ on: true, free: false });
});

it('a Tanzanian workspace on a dollar plan pays shillings, on an invoice of their own', async () => {
  const s = await status(b, 'yard');
  expect(s).toMatchObject({ currency: 'TZS', monthly_price: 15000 });
  const r = await buy(b, 'yard');
  expect(r.json().proration_invoice).toMatchObject({ currency: 'TZS', kind: 'proration' });
  expect(Number(r.json().proration_invoice.amount)).toBe(s.charge_today);
  await buy(b, 'wash');
  const { invoice } = await withTenant(b.tenantId, trx => generatePeriodInvoice(trx, b.tenantId, monthsOn(1)));
  expect(invoice.currency).toBe('USD');
  expect(Number(invoice.addons_amount)).toBe(0);
  const own = (await invoices(b)).filter(i => (i as any).kind === 'addons');
  expect(own).toHaveLength(1);
  expect(own[0].currency).toBe('TZS');
  expect(Number(own[0].amount)).toBe(25000);
  // The billing job runs daily: a second run adds nothing.
  await withTenant(b.tenantId, trx => generatePeriodInvoice(trx, b.tenantId, monthsOn(1)));
  expect((await invoices(b)).filter(i => (i as any).kind === 'addons')).toHaveLength(1);
});

it('prices: first currency it is priced in, else US dollars; shillings have no cents', () => {
  const local = { monthly_price: 5.5, annual_price: 46.2, local_prices: { TZS: { monthly: 15000, annual: 126000 } } };
  expect(addonPriceFor({ ...local, local_prices: {} }, 'TZS')).toEqual({ monthly: 5.5, annual: 46.2, currency: 'USD' });
  expect(addonPriceFor(local, ['TZS', 'USD']).currency).toBe('TZS');
  expect(addonPriceFor(local, ['KES', 'USD']).currency).toBe('USD');
  expect(Number.isInteger(addonChargeToday({ monthly: 10000, annual: 0, currency: 'TZS' }, new Date('2026-12-15T10:00:00Z')))).toBe(true);
});
