import { beforeAll, afterAll, it, expect } from 'vitest';
import { dbPlatform, withTenant } from '../db/client.js';
import { localDate } from '../services/seal-facility.service.js';
import { createTestTenant, getApp, authHeaders, grantStandaloneProduct, type TestTenant } from './helpers.js';

// Acceptance A: every SEAL lot alert count opens exactly its own records (same server predicate),
// product expiry and the customs limit stay distinct, and "today" is the facility's local day.
// FIXTURES: lots named "FIXTURE …" in a disposable tenant; nothing here is real stock.

let a: TestTenant, b: TestTenant;
let bond: string, plain: string;
const ids: Record<string, string> = {};
const app = () => getApp();
const get = async (url: string, t = a) => (await app()).inject({ method: 'GET', url: `/v1/seal${url}`, headers: authHeaders(t.token) });
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  await dbPlatform.updateTable('tenants').set({ plan: 'enterprise' }).where('id', 'in', [a.tenantId, b.tenantId]).execute();
  await grantStandaloneProduct(a.tenantId, 'seal'); await grantStandaloneProduct(b.tenantId, 'seal');
  const create = async (body: any) => { const r = await (await app()).inject({ method: 'POST', url: '/v1/seal/compartments', headers: authHeaders(a.token), payload: body }); expect(r.statusCode, r.body).toBe(200); return r.json().id as string; };
  bond = await create({ code: 'AL-BOND', name: 'FIXTURE bonded warehouse', warehouseType: 'public_bonded' });
  plain = await create({ code: 'AL-WH', name: 'FIXTURE ordinary warehouse', warehouseType: 'standard_warehouse' });
  await withTenant(a.tenantId, async trx => {
    // A different zone for the ordinary warehouse: each facility counts against its OWN local day.
    await trx.updateTable('seal_compartments').set({ timezone: 'America/New_York' } as any).where('tenant_id', '=', a.tenantId).where('id', '=', plain).execute();
    const owner = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE owner', category: 'sme', active: true, avatar_initials: 'FX', avatar_color: '#0b7264' } as any).returning('id').executeTakeFirstOrThrow()).id;
    const tBond = localDate('Africa/Dar_es_Salaam'), tPlain = localDate('America/New_York');
    const lot = async (key: string, compartment: string, v: { expiry?: string | null; limit?: string | null; status?: string; qty?: number; stored?: string }) => {
      ids[key] = (await trx.insertInto('seal_lots').values({
        tenant_id: a.tenantId, compartment_id: compartment, owner_id: owner, description: `FIXTURE ${key}`,
        customs_status: (v.status ?? 'FOREIGN_DUTY_PAID') as any, qty_on_hand: String(v.qty ?? 10) as any, uom: 'PCS',
        expiry_date: v.expiry ?? null, expires_on: v.limit ?? null, warehoused_on: v.stored ?? addDays(tBond, -5),
      } as any).returning('id').executeTakeFirstOrThrow()).id;
    };
    const S = 'FOREIGN_DUTY_SUSPENDED';
    await lot('product_only', bond, { expiry: addDays(tBond, 10) });
    await lot('customs_only', bond, { status: S, limit: addDays(tBond, 5) });
    await lot('both', bond, { status: S, expiry: addDays(tBond, 20), limit: addDays(tBond, 25) });
    await lot('neither', bond, {});
    await lot('expiry_today', bond, { expiry: tBond });
    await lot('expiry_day30', bond, { expiry: addDays(tBond, 30) });
    await lot('expiry_day31', bond, { expiry: addDays(tBond, 31) });
    await lot('expired_yesterday', bond, { expiry: addDays(tBond, -1) });
    await lot('limit_today', bond, { status: S, limit: tBond });
    await lot('limit_yesterday', bond, { status: S, limit: addDays(tBond, -1) });
    // A limit date on goods NOT under bond is not a customs alert (duty already paid).
    await lot('limit_but_duty_paid', bond, { limit: addDays(tBond, -3) });
    await lot('empty_expiring', bond, { expiry: addDays(tBond, 2), qty: 0 });
    await lot('aged', bond, { stored: addDays(tBond, -120) });
    await lot('plain_expiring', plain, { expiry: addDays(tPlain, 3) });
  });
}, 120000);

afterAll(async () => {
  if (a) await withTenant(a.tenantId, trx => trx.deleteFrom('seal_lots').where('tenant_id', '=', a.tenantId).execute());
  if (a) await a.cleanup(); if (b) await b.cleanup();
}, 120000);

const idsOf = async (q: string) => {
  const r = await get(`/lot-register?${q}&page_size=200`); expect(r.statusCode, r.body).toBe(200);
  return (r.json().rows as any[]).map(x => x.id).sort();
};
const want = (...keys: string[]) => keys.map(k => ids[k]).sort();

it('counts product expiry and the customs limit separately, on the facility local day', async () => {
  const r = await get(`/lot-alerts?compartment_id=${bond}&within=30`); expect(r.statusCode, r.body).toBe(200);
  const c = r.json().counts;
  expect(c.product_expiring).toBe(4);   // +10, +20, today, +30 (not +31, not the empty lot)
  expect(c.product_expired).toBe(1);    // yesterday
  expect(c.customs_due).toBe(3);        // +5, +25, today
  expect(c.customs_overdue).toBe(1);    // yesterday; the duty-paid lot with a limit date is not counted
  expect(c.aged).toBe(1);
  expect(r.json().timezones).toEqual(['Africa/Dar_es_Salaam']);
});

it('opens exactly the counted lots for every alert (same predicate)', async () => {
  const counts = (await get(`/lot-alerts?compartment_id=${bond}&within=30`)).json().counts;
  for (const alert of Object.keys(counts)) {
    const rows = await idsOf(`alert=${alert}&within=30&compartment_id=${bond}`);
    expect(rows.length, alert).toBe(counts[alert]);
  }
  expect(await idsOf(`alert=product_expiring&within=30&compartment_id=${bond}`)).toEqual(want('product_only', 'both', 'expiry_today', 'expiry_day30'));
  expect(await idsOf(`alert=customs_due&within=30&compartment_id=${bond}`)).toEqual(want('customs_only', 'both', 'limit_today'));
  expect(await idsOf(`alert=customs_overdue&compartment_id=${bond}`)).toEqual(want('limit_yesterday'));
  expect(await idsOf(`alert=product_expired&compartment_id=${bond}`)).toEqual(want('expired_yesterday'));
});

it('keeps facilities apart and counts the tenant across facilities when unscoped', async () => {
  expect(await idsOf(`alert=product_expiring&within=30&compartment_id=${plain}`)).toEqual(want('plain_expiring'));
  const all = (await get('/lot-alerts?within=30')).json();
  expect(all.counts.product_expiring).toBe(5);
  expect(all.timezones.sort()).toEqual(['Africa/Dar_es_Salaam', 'America/New_York']);
});

it('narrows the window and pages without overlap', async () => {
  expect((await get(`/lot-alerts?compartment_id=${bond}&within=7`)).json().counts.product_expiring).toBe(1); // only today
  const p1 = (await get(`/lot-register?alert=product_expiring&within=30&compartment_id=${bond}&page=1&page_size=2`)).json();
  const p2 = (await get(`/lot-register?alert=product_expiring&within=30&compartment_id=${bond}&page=2&page_size=2`)).json();
  expect(p1.total).toBe(4); expect(p1.rows.length).toBe(2); expect(p2.rows.length).toBe(2);
  expect(new Set([...p1.rows, ...p2.rows].map((x: any) => x.id)).size).toBe(4);
  // Soonest first, and each row says how many days are left on each clock.
  expect(p1.rows[0].productDaysLeft).toBe(0);
});

it('never shows another tenant\'s lots', async () => {
  const r = await get(`/lot-register?compartment_id=${bond}`, b); expect(r.statusCode).toBe(200);
  expect(r.json().total).toBe(0);
  expect((await get('/lot-alerts?within=30', b)).json().counts.product_expiring).toBe(0);
});

it('rejects a malformed alert or facility', async () => {
  expect((await get('/lot-register?alert=nonsense')).statusCode).toBe(400);
  expect((await get('/lot-alerts?compartment_id=not-a-uuid')).statusCode).toBe(400);
});
