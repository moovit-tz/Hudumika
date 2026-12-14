import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Migration 1016: a store order with an unverified payment holds its stock instead of issuing it.
// FIXTURES: one disposable tenant, a "FIXTURE" product with 5 in stock, a verified M-Pesa destination.

let a: TestTenant;
let manager: { userId: string; token: string };
let customer: string, dest: string, product: string;
const app = () => getApp();
const call = async (method: any, url: string, payload?: any, tok = manager.token) =>
  (await app()).inject({ method, url, headers: authHeaders(tok), ...(payload !== undefined ? { payload } : {}) });

async function onHand() {
  return withTenant(a.tenantId, async trx => Number((await sql<{ q: string }>`
    select coalesce(sum(sl.qty_on_hand), 0) as q from inventory_stock_levels sl
    join inventory_items ii on ii.id = sl.item_id where ii.product_id = ${product} and sl.tenant_id = ${a.tenantId}::uuid`.execute(trx)).rows[0].q));
}
async function held(orderId?: string) {
  return withTenant(a.tenantId, async trx => Number((await sql<{ q: string }>`
    select coalesce(sum(quantity), 0) as q from finance_stock_allocations
    where tenant_id = ${a.tenantId}::uuid and not released and store_order_id is not null
      ${orderId ? sql`and store_order_id = ${orderId}::uuid` : sql``}`.execute(trx)).rows[0].q));
}
const mpesaOrder = (qty: number) => call('POST', '/v1/gulax/store/orders', {
  request_key: `rk-${randomUUID()}`, customer_id: customer, payment_method: 'mpesa', submitted_payment_ref: `TX-${randomUUID().slice(0, 8)}`,
  payment_destination_id: dest, items: [{ product_id: product, quantity: qty }],
});

beforeAll(async () => {
  a = await createTestTenant();
  manager = await a.addUser('MANAGER');
  await withTenant(a.tenantId, async (trx) => {
    await trx.insertInto('tenant_settings').values({ tenant_id: a.tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true }, company: { currency: 'TZS' } }) } as any).execute();
    await GLService.seedChartOfAccounts(trx, a.tenantId);
    customer = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Buyer', phone: '+255733333333' } as any).returning('id').executeTakeFirstOrThrow()).id;
    dest = (await sql<{ id: string }>`
      INSERT INTO gulax_payment_destinations (tenant_id, method, provider_name, account_number, account_name, is_verified, is_active)
      VALUES (${a.tenantId}::uuid, 'mpesa', 'Vodacom M-Pesa', '555333', 'Gulax Shop', true, true) RETURNING id`.execute(trx)).rows[0].id;
  });
  const p = await call('POST', '/v1/gulax/store/products', {
    name: 'FIXTURE Oil Filter', code: `OF-${randomUUID().slice(0, 6)}`, sale_price: 30000, purchase_price: 18000, track_inventory: true, status: 'active', channel: 'gulax_store',
  });
  expect(p.statusCode, p.body).toBe(201);
  product = p.json().id;
  const r = await call('POST', `/v1/gulax/store/products/${product}/stock`, { kind: 'receipt', quantity: 5, unit_cost: 18000 });
  expect(r.statusCode, r.body).toBe(201);
}, 120_000);

afterAll(async () => {
  await withTenant(a.tenantId, async (trx) => {
    await sql`DELETE FROM gulax_store_orders WHERE tenant_id = ${a.tenantId}::uuid`.execute(trx);
    await sql`DELETE FROM gulax_payment_destinations WHERE tenant_id = ${a.tenantId}::uuid`.execute(trx);
  }).catch(() => {});
  await a?.cleanup();
});

let first = '';
it('an unverified mobile-money order holds its stock: nothing leaves the shelf', async () => {
  const o = await mpesaOrder(3);
  expect(o.statusCode, o.body).toBe(201);
  first = o.json().order?.id ?? o.json().id;
  expect(await onHand()).toBe(5);
  expect(await held(first)).toBe(3);
  const list = await call('GET', '/v1/gulax/store/products');
  expect(list.statusCode, list.body).toBe(200);
  const row = (list.json().products ?? list.json()).find((x: any) => x.id === product);
  expect(Number(row.stock_on_hand)).toBe(5);
  expect(Number(row.stock_held)).toBe(3);
});

it('held units cannot be sold to someone else; free units still can', async () => {
  const tooMany = await mpesaOrder(3);
  expect(tooMany.statusCode, tooMany.body).toBe(409);
  const fits = await mpesaOrder(2);
  expect(fits.statusCode, fits.body).toBe(201);
  const second = fits.json().order?.id ?? fits.json().id;
  // and rejecting that payment gives its 2 back
  const rej = await call('POST', `/v1/gulax/store/orders/${second}/verify-payment`, { action: 'reject', reason: 'No such transaction' });
  expect(rej.statusCode, rej.body).toBe(200);
  expect(await held(second)).toBe(0);
  expect(await onHand()).toBe(5);
});

it('verifying the payment takes the held stock off the shelf, once', async () => {
  const rk = `vk-${randomUUID()}`;
  const v = await call('POST', `/v1/gulax/store/orders/${first}/verify-payment`, { action: 'verify', request_key: rk });
  expect(v.statusCode, v.body).toBe(200);
  expect(await held(first)).toBe(0);
  expect(await onHand()).toBe(2);
  const again = await call('POST', `/v1/gulax/store/orders/${first}/verify-payment`, { action: 'verify', request_key: rk });
  expect(again.statusCode, again.body).toBe(200);
  expect(await onHand()).toBe(2);
});

it('a cash sale still leaves the shelf straight away', async () => {
  const c = await call('POST', '/v1/gulax/store/orders', {
    request_key: `rk-${randomUUID()}`, customer_id: customer, payment_method: 'cash', items: [{ product_id: product, quantity: 1 }],
  });
  expect(c.statusCode, c.body).toBe(201);
  expect(await onHand()).toBe(1);
});
