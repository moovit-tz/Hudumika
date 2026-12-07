import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Journey I: a marketplace buyer, a cashier and a technician reach for the last unit at the
// same moment. All three paths take stock through InventoryService.recordMovement, which locks
// the item row and refuses to go below unreserved stock. Exactly one wins; the others get a
// clear refusal and leave no order, invoice or stock movement behind. Disposable tenant.

let a: TestTenant;
let cashier: { userId: string; token: string }, technician: { userId: string; token: string };
let customer: string, jobCard: string;
const call = async (method: any, url: string, payload?: any, token = a.token) =>
  (await getApp()).inject({ method, url, headers: authHeaders(token), ...(payload !== undefined ? { payload } : {}) });

beforeAll(async () => {
  a = await createTestTenant();
  cashier = await a.addUser('SALES'); technician = await a.addUser('SENIOR');
  await withTenant(a.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: a.tenantId, settings: JSON.stringify({ 'enabled-apps': { gereji: true }, company: { currency: 'TZS' } }) as any }).execute();
    await GLService.seedChartOfAccounts(trx, a.tenantId);
    customer = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Fleet Ltd' } as any).returning('id').executeTakeFirstOrThrow()).id;
  });
  const veh = await call('POST', '/v1/gereji/vehicles', { registration: 'T 777 FIX', make: 'Toyota', model: 'Hilux', customer_id: customer });
  expect(veh.statusCode, veh.body).toBe(201);
  const jc = await call('POST', '/v1/gereji/job-cards', { vehicle_id: veh.json().id, reported_fault: 'FIXTURE brake service' });
  expect(jc.statusCode, jc.body).toBe(201); jobCard = jc.json().id;
}, 120000);

afterAll(async () => {
  if (!a) return;
  // Job cards and store orders sit on FinOps work/invoice rows that don't cascade from the tenant.
  await withTenant(a.tenantId, async trx => {
    for (const t of ['gereji_job_part_issues', 'finance_industry_work_lines', 'finance_job_cards', 'finance_industry_work', 'finance_vehicle_records',
      'gereji_store_order_items', 'gereji_store_orders']) await sql`delete from ${sql.table(t)} where tenant_id = ${a.tenantId}`.execute(trx);
  });
  await dbPlatform.deleteFrom('customers').where('tenant_id', '=', a.tenantId).execute().catch(() => {});
  await a.cleanup();
}, 120000);

async function stocked(name: string) {
  const p = await call('POST', '/v1/gereji/store/products', { name, code: `FX-${randomUUID().slice(0, 8)}`, sale_price: 85000, purchase_price: 50000, unit: 'each', status: 'active', opening_stock: 1 });
  expect(p.statusCode, p.body).toBe(201);
  return p.json().id as string;
}
async function onHand(productId: string) {
  return withTenant(a.tenantId, async trx => Number((await sql<{ q: string }>`select coalesce(sum(s.qty_on_hand), 0)::text q from inventory_stock_levels s
    join inventory_items i on i.id = s.item_id and i.tenant_id = s.tenant_id where s.tenant_id = ${a.tenantId} and i.product_id = ${productId}`.execute(trx)).rows[0].q));
}

for (let round = 1; round <= 3; round++) {
  it(`round ${round}: three people, one brake disc — exactly one gets it`, async () => {
    const product = await stocked(`FIXTURE brake disc ${round}`);
    expect(await onHand(product)).toBe(1);
    const ordersBefore = await withTenant(a.tenantId, async trx => Number((await sql<{ n: string }>`select count(*)::text n from gereji_store_orders where tenant_id = ${a.tenantId}`.execute(trx)).rows[0].n));
    const [market, counter, workshop] = await Promise.all([
      call('POST', '/v1/gereji/store/orders', { request_key: randomUUID(), source: 'marketplace', customer_name: 'FIXTURE online buyer', items: [{ product_id: product, quantity: 1 }] }),
      call('POST', '/v1/gereji/store/orders', { request_key: randomUUID(), source: 'counter', customer_name: 'FIXTURE walk-in', items: [{ product_id: product, quantity: 1 }] }, cashier.token),
      call('POST', `/v1/gereji/job-cards/${jobCard}/issue-part`, { product_id: product, quantity: 1, request_key: randomUUID() }, technician.token),
    ]);
    const results = [market, counter, workshop].map(r => r.statusCode);
    const winners = results.filter(s => s === 200 || s === 201);
    expect(winners.length, `statuses ${results.join(',')}: ${[market, counter, workshop].map(r => r.body).join(' | ')}`).toBe(1);
    for (const r of [market, counter, workshop]) if (r.statusCode >= 400) {
      expect(r.statusCode).toBe(409);
      expect(String(r.json().error ?? r.json().message)).toMatch(/stock/i);
    }
    expect(await onHand(product)).toBe(0);
    // Losing store orders left nothing behind (their transaction rolled back whole).
    const ordersAfter = await withTenant(a.tenantId, async trx => Number((await sql<{ n: string }>`select count(*)::text n from gereji_store_orders where tenant_id = ${a.tenantId}`.execute(trx)).rows[0].n));
    const storeWins = [market, counter].filter(r => r.statusCode === 201).length;
    expect(ordersAfter - ordersBefore).toBe(storeWins);
  });
}
