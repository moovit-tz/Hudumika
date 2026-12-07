import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { InventoryService } from '../services/inventory.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Journey F: recall a batch spread over two independent counters, a branch transfer still in
// transit, two installed vehicles, identified buyers and an anonymous one; account for every
// unit; show supplier-declared vs verified provenance. Disposable tenant, "FIXTURE" records.

let a: TestTenant, b: TestTenant;
let item: string, product: string, locA: string, locB: string, locC: string, recall: string, transitTransfer: string;
const vehicles: string[] = []; const jobs: string[] = [];
let custIdentified: string;
const G = '/v1/gereji';
const call = async (method: any, url: string, payload?: any, token = a.token) =>
  (await getApp()).inject({ method, url, headers: authHeaders(token), ...(payload !== undefined ? { payload } : {}) });

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  for (const t of [a, b]) await withTenant(t.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gereji: true }, company: { currency: 'TZS' } }) as any }).execute();
    await GLService.seedChartOfAccounts(trx, t.tenantId);
  });
  await withTenant(a.tenantId, async trx => {
    const wh = async (code: string, name: string) => (await trx.insertInto('inventory_warehouses').values({ tenant_id: a.tenantId, code, name } as any).returning('id').executeTakeFirstOrThrow()).id;
    const loc = async (w: string, code: string, name: string) => (await trx.insertInto('inventory_locations').values({ tenant_id: a.tenantId, warehouse_id: w, code, name, location_type: 'shelf', is_pickable: true } as any).returning('id').executeTakeFirstOrThrow()).id;
    locA = await loc(await wh('FX-W1', 'FIXTURE Kariakoo branch'), 'CTR', 'Counter A');
    locB = await loc(await wh('FX-W2', 'FIXTURE Mwenge parts counter'), 'CTR', 'Counter B');
    locC = await loc(await wh('FX-W3', 'FIXTURE Arusha branch'), 'CTR', 'Counter C');
    custIdentified = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Known Buyer', phone: '+255700000001' } as any).returning('id').executeTakeFirstOrThrow()).id;
  });
  const p = await call('POST', `${G}/store/products`, { name: 'FIXTURE brake pad set', code: 'FX-BPS-1', sale_price: 60000, purchase_price: 35000, unit: 'each', status: 'active', location_id: locA });
  expect(p.statusCode, p.body).toBe(201); product = p.json().id;
  await withTenant(a.tenantId, async trx => {
    item = (await trx.selectFrom('inventory_items').select('id').where('tenant_id', '=', a.tenantId).where('product_id', '=', product).executeTakeFirstOrThrow()).id;
    await trx.updateTable('inventory_items').set({ is_batch_tracked: true }).where('tenant_id', '=', a.tenantId).where('id', '=', item).execute();
    // RB-1 expires first, so every sale or fitting takes it before RB-2.
    await InventoryService.recordMovement(trx, a.tenantId, { actorId: a.userId, movementType: 'receipt', itemId: item, toLocationId: locA, enteredQty: 12, enteredUom: 'each', batchNo: 'RB-1', expiryDate: '2030-01-01', unitCost: 35000, reference: 'FIXTURE GRN 1' });
    await InventoryService.recordMovement(trx, a.tenantId, { actorId: a.userId, movementType: 'receipt', itemId: item, toLocationId: locA, enteredQty: 4, enteredUom: 'each', batchNo: 'RB-2', expiryDate: '2031-01-01', unitCost: 35000, reference: 'FIXTURE GRN 2' });
  });
  for (const reg of ['T 101 FIX', 'T 102 FIX']) {
    const v = await call('POST', `${G}/vehicles`, { registration: reg, make: 'Toyota', model: 'Probox', customer_id: custIdentified });
    expect(v.statusCode, v.body).toBe(201); vehicles.push(v.json().id);
    const j = await call('POST', `${G}/job-cards`, { vehicle_id: v.json().id, reported_fault: 'FIXTURE brakes' });
    expect(j.statusCode, j.body).toBe(201); jobs.push(j.json().id);
  }
}, 180000);

afterAll(async () => {
  for (const t of [a, b]) if (t) {
    await withTenant(t.tenantId, async trx => {
      for (const tbl of ['gereji_recalls', 'inventory_batch_holds', 'gereji_stock_transfers', 'gereji_job_part_issues', 'finance_industry_work_lines', 'finance_job_cards',
        'finance_industry_work', 'finance_vehicle_records', 'gereji_store_order_items', 'gereji_store_orders']) await sql`delete from ${sql.table(tbl)} where tenant_id = ${t.tenantId}`.execute(trx);
    });
    await dbPlatform.deleteFrom('customers').where('tenant_id', '=', t.tenantId).execute().catch(() => {});
    await t.cleanup();
  }
}, 180000);

it('the batch spreads: a transfer to counter B, one still in transit, sales at both counters, two fittings', async () => {
  const toB = await call('POST', `${G}/stock-transfers`, { item_id: item, batch_no: 'RB-1', qty: 4, from_location_id: locA, to_location_id: locB, request_key: randomUUID() });
  expect(toB.statusCode, toB.body).toBe(201);
  expect((await call('POST', `${G}/stock-transfers/${toB.json().id}/receive`, {})).statusCode).toBe(200);
  const toC = await call('POST', `${G}/stock-transfers`, { item_id: item, batch_no: 'RB-1', qty: 2, from_location_id: locA, to_location_id: locC, request_key: randomUUID() });
  expect(toC.statusCode, toC.body).toBe(201); transitTransfer = toC.json().id;
  const sales = [
    { source: 'counter', customer_id: custIdentified, location_id: locA },
    { source: 'marketplace', customer_name: 'FIXTURE online buyer', customer_phone: '+255700000002', location_id: locA },
    { source: 'counter', customer_name: 'Walk-in customer', location_id: locB },
  ];
  for (const s of sales) {
    const r = await call('POST', `${G}/store/orders`, { request_key: randomUUID(), items: [{ product_id: product, quantity: 1 }], ...s });
    expect(r.statusCode, r.body).toBe(201);
  }
  for (const j of jobs) {
    const r = await call('POST', `${G}/job-cards/${j}/issue-part`, { product_id: product, quantity: 1, location_id: locA, request_key: randomUUID() });
    expect(r.statusCode, r.body).toBe(201);
  }
});

it('provenance: the supplier\'s word plus a scan is only supplier-declared; an independent check verifies', async () => {
  for (const ev of [
    { batch_no: 'RB-1', kind: 'supplier_declaration', issuer: 'FIXTURE Spares Ltd', method: 'Delivery note states OEM genuine', result: 'pass' },
    { batch_no: 'RB-1', kind: 'identifier_scan', method: 'Box barcode scanned at receipt', result: 'pass' },
    { batch_no: 'RB-2', kind: 'supplier_declaration', issuer: 'FIXTURE Spares Ltd', method: 'Delivery note states OEM genuine', result: 'pass' },
    { batch_no: 'RB-2', kind: 'manufacturer_portal_check', issuer: 'FIXTURE OEM', method: 'Serial checked on manufacturer verification portal', result: 'pass' },
  ]) expect((await call('POST', `${G}/provenance`, { item_id: item, checked_on: '2026-12-01', ...ev })).statusCode).toBe(201);
  const p = (await call('GET', `${G}/provenance?item_id=${item}`)).json().batches;
  expect(p.find((x: any) => x.batch_no === 'RB-1').status).toBe('supplier_declared');
  expect(p.find((x: any) => x.batch_no === 'RB-1').because).toMatch(/does not prove/);
  expect(p.find((x: any) => x.batch_no === 'RB-2').status).toBe('verified_genuine');
});

it('opening the recall stops every sale and fitting of the batch, but not of other batches', async () => {
  const r = await call('POST', `${G}/recalls`, { item_id: item, batch_nos: ['RB-1'], issuer: 'FIXTURE OEM', issuer_reference: 'FX-RC-2027-01', reason: 'FIXTURE friction material may crack' });
  expect(r.statusCode, r.body).toBe(201); recall = r.json().recall.id;
  expect(r.json().recall.recall_number).toBe('RC-00001');
  const atB = await call('POST', `${G}/store/orders`, { request_key: randomUUID(), source: 'counter', location_id: locB, items: [{ product_id: product, quantity: 1 }] });
  expect(atB.statusCode).toBe(409);                                   // counter B only has the recalled batch
  const atA = await call('POST', `${G}/store/orders`, { request_key: randomUUID(), source: 'counter', location_id: locA, items: [{ product_id: product, quantity: 1 }] });
  expect(atA.statusCode, atA.body).toBe(201);                         // counter A sells RB-2 instead
  const named = await call('POST', `${G}/job-cards/${jobs[0]}/issue-part`, { product_id: product, quantity: 1, location_id: locA, batch_no: 'RB-1', request_key: randomUUID() });
  expect(named.statusCode).toBe(409); expect(String(named.json().error ?? named.json().message)).toMatch(/on hold/);
});

it('every unit of the batch is accounted for: shelves, transit, sales by counter and buyer, fitted vehicles', async () => {
  const d = (await call('GET', `${G}/recalls/${recall}`)).json();
  expect(d.accounting.totals).toMatchObject({ received: 12, on_shelf: 5, in_transit: 2, quarantined: 0, sold: 3, sold_identified: 2, sold_anonymous: 1, installed: 2, unaccounted: 0 });
  const transit = d.accounting.where.find((w: any) => w.state === 'in_transit');
  expect(transit.qty).toBe(2); expect(transit.transfer_number).toBe('TR-00002');
  expect(d.accounting.sold.map((s: any) => [s.channel, s.anonymous]).sort()).toEqual([['counter', false], ['counter', true], ['marketplace', false]]);
  expect(d.accounting.sold.find((s: any) => s.anonymous).counter).toMatch(/Counter B/);
  expect(d.accounting.installed.map((i: any) => i.registration).sort()).toEqual(['T 101 FIX', 'T 102 FIX']);
  expect(d.provenance[0].status).toBe('supplier_declared');
  expect(d.to_contact).toHaveLength(4);                                 // 2 identified buyers + 2 vehicles
  expect(d.anonymous_needs_notice).toBe(true);
});

it('quarantine, the transit arrival, outreach, a returned unit and a public notice; then it can close', async () => {
  expect((await call('POST', `${G}/recalls/${recall}/close`, { note: 'FIXTURE too early' })).statusCode).toBe(409);   // stock still on shelves
  const q = await call('POST', `${G}/recalls/${recall}/quarantine`, {});
  expect(q.statusCode, q.body).toBe(200); expect(q.json().moved).toHaveLength(2);
  // The transfer arrives after the recall: it lands at C, still held, and can't be sold there.
  expect((await call('POST', `${G}/stock-transfers/${transitTransfer}/receive`, {})).statusCode).toBe(200);
  expect((await call('POST', `${G}/store/orders`, { request_key: randomUUID(), location_id: locC, items: [{ product_id: product, quantity: 1 }] })).statusCode).toBe(409);
  expect((await call('POST', `${G}/recalls/${recall}/quarantine`, {})).json().moved).toHaveLength(1);
  let d = (await call('GET', `${G}/recalls/${recall}`)).json();
  for (const c of d.to_contact) expect((await call('POST', `${G}/recalls/${recall}/actions`, { kind: 'outreach', target_type: c.target_type, target_id: c.target_id, channel: 'phone', note: 'FIXTURE told to bring it in' })).statusCode).toBe(201);
  expect((await call('POST', `${G}/recalls/${recall}/actions`, { kind: 'public_notice', channel: 'notice_board', note: 'FIXTURE notice at Counter B and on social media' })).statusCode).toBe(201);
  const back = await call('POST', `${G}/recalls/${recall}/actions`, { kind: 'unit_returned', target_type: 'vehicle', target_id: vehicles[0], qty: 1, batch_no: 'RB-1', return_location_id: locA, note: 'FIXTURE pads removed from T 101 FIX' });
  expect(back.statusCode, back.body).toBe(201);
  d = (await call('GET', `${G}/recalls/${recall}`)).json();
  expect(d.accounting.totals).toMatchObject({ received: 12, returned_in: 1, on_shelf: 0, in_transit: 0, quarantined: 8, unaccounted: 0 });
  expect(d.to_contact).toHaveLength(0); expect(d.anonymous_needs_notice).toBe(false);
  const close = await call('POST', `${G}/recalls/${recall}/close`, { note: 'FIXTURE all units traced; stock returned to supplier pending credit' });
  expect(close.statusCode, close.body).toBe(200);
  // The hold outlives the recall: the batch can never be sold again.
  expect((await call('POST', `${G}/store/orders`, { request_key: randomUUID(), location_id: locA, items: [{ product_id: product, quantity: 4 }] })).statusCode).toBe(409);
});

it('history is append-only and other workspaces see nothing', async () => {
  let threw = false;
  try { await withTenant(a.tenantId, trx => sql`update gereji_recall_actions set qty = 0 where tenant_id = ${a.tenantId}`.execute(trx)); } catch { threw = true; }
  expect(threw).toBe(true);
  expect((await call('GET', `${G}/recalls/${recall}`, undefined, b.token)).statusCode).toBe(404);
  expect((await call('GET', `${G}/provenance?item_id=${item}`, undefined, b.token)).json().batches).toEqual([]);
  expect((await call('POST', `${G}/recalls`, { item_id: item, batch_nos: ['RB-1'], issuer: 'FIXTURE OEM', reason: 'FIXTURE cross tenant' }, b.token)).statusCode).toBe(404);
});
