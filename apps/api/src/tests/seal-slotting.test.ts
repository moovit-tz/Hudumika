import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, grantStandaloneProduct, type TestTenant } from './helpers.js';

// Acceptance I. FIXTURES: facility "FIXTURE pick hall" with bulk/pick/quarantine zones, racks R1
// (bulk, 2 slots), R2 (pick), F1 (100 kg limit), Q1 (quarantine) and dock D1, plus three lots.
// The movement ledger is append-only, so the tenant is disabled afterwards rather than deleted.

let a: TestTenant;
let fac: string, owner: string, R1: string, R2: string, F1: string, Q1: string, D1: string, heavy: string, lotA: string, lotB: string;
const app = () => getApp();
const call = async (method: any, url: string, payload?: any) => (await app()).inject({ method, url, headers: authHeaders(a.token), ...(payload !== undefined ? { payload } : {}) });
const moves = async (lot: string) => Number((await withTenant(a.tenantId, trx => sql<{ n: string }>`select count(*) as n from seal_movements where lot_id = ${lot}`.execute(trx))).rows[0].n);

beforeAll(async () => {
  a = await createTestTenant();
  await grantStandaloneProduct(a.tenantId, 'seal');
  const r = await call('POST', '/v1/seal/compartments', { code: 'PH-1', name: 'FIXTURE pick hall', warehouseType: 'standard_warehouse' });
  expect(r.statusCode, r.body).toBe(200); fac = r.json().id;
  await withTenant(a.tenantId, async trx => {
    owner = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE owner', category: 'sme', active: true, avatar_initials: 'FX', avatar_color: '#0b7264' } as any).returning('id').executeTakeFirstOrThrow()).id;
    const zone = async (code: string, type: string) => (await trx.insertInto('seal_zones').values({ tenant_id: a.tenantId, compartment_id: fac, code, name: `FIXTURE ${code}`, zone_type: type } as any).returning('id').executeTakeFirstOrThrow()).id;
    const bulk = await zone('BULK', 'bulk'), pick = await zone('PICK', 'pick'), quar = await zone('QUAR', 'quarantine'), out = await zone('OUT', 'outbound');
    const loc = async (zone_id: string, code: string, type: string, extra: Record<string, unknown>) => (await trx.insertInto('seal_locations').values({ tenant_id: a.tenantId, compartment_id: fac, zone_id, code, location_type: type, ...extra } as any).returning('id').executeTakeFirstOrThrow()).id;
    D1 = await loc(out, 'D1', 'dock', { grid_row: 1, grid_col: 1 });
    R1 = await loc(bulk, 'R1', 'rack', { capacity_units: 2, grid_row: 6, grid_col: 6 });
    R2 = await loc(pick, 'R2', 'rack', { grid_row: 2, grid_col: 1 });
    F1 = await loc(bulk, 'F1', 'rack', { max_weight_kg: 100, grid_row: 3, grid_col: 3 });
    Q1 = await loc(quar, 'Q1', 'rack', { grid_row: 9, grid_col: 9 });
    const lot = async (desc: string, extra: Record<string, unknown>) => (await trx.insertInto('seal_lots').values({ tenant_id: a.tenantId, compartment_id: fac, owner_id: owner, description: `FIXTURE ${desc}`,
      customs_status: 'DOMESTIC', qty_on_hand: '10', uom: 'PCS', warehoused_on: new Date().toISOString().slice(0, 10), ...extra } as any).returning('id').executeTakeFirstOrThrow()).id;
    heavy = await lot('heavy pallet', { gross_weight_kg: 500 });
    lotA = await lot('fast mover A', { current_location_id: R2, gross_weight_kg: 20 });
    lotB = await lot('item B', { current_location_id: R1, gross_weight_kg: 20 });
  });
}, 120000);

afterAll(async () => {
  if (a) await dbPlatform.updateTable('tenants').set({ active: false, name: 'SEAL slotting fixture (immutable ledger)' }).where('id', '=', a.tenantId).execute();
  if (a) await dbPlatform.updateTable('users').set({ active: false }).where('tenant_id', '=', a.tenantId).execute();
}, 120000);

it('putaway: explains exclusions and missing measurements, then posts exactly one movement after confirmation', async () => {
  const o = (await call('GET', `/v1/seal/lots/${heavy}/putaway-options`)).json();
  const by = (code: string) => o.options.find((x: any) => x.code === code);
  expect(by('F1').eligible).toBe(false); expect(by('F1').excluded.join(' ')).toMatch(/100 kg limit/);
  expect(by('Q1').excluded.join(' ')).toMatch(/quarantine/);
  expect(by('D1').excluded.join(' ')).toMatch(/not a storage location/);
  expect(by('R1').eligible).toBe(true);
  expect(by('R1').unchecked.join(' ')).toMatch(/weight limit \(not recorded/);   // honest about what wasn't checked
  expect(o.missingMeasurements).toEqual(['lot volume']);
  // An ineligible choice is refused at commit time, with the reason.
  const bad = await call('POST', `/v1/seal/lots/${heavy}/putaway`, { location_id: F1, expected_from_location_id: null });
  expect(bad.statusCode).toBe(409); expect(bad.json().error).toMatch(/100 kg/);
  expect(await moves(heavy)).toBe(0);
  const ok = await call('POST', `/v1/seal/lots/${heavy}/putaway`, { location_id: R1, expected_from_location_id: null });
  expect(ok.statusCode, ok.body).toBe(200);
  const again = await call('POST', `/v1/seal/lots/${heavy}/putaway`, { location_id: R1, expected_from_location_id: null });
  expect(again.json().replayed).toBe(true);
  expect(await moves(heavy)).toBe(1);
  // R1 now holds two lots against two slots: it is full for the next one.
  const o2 = (await call('GET', `/v1/seal/lots/${lotA}/putaway-options`)).json();
  expect(o2.options.find((x: any) => x.code === 'R1').excluded.join(' ')).toMatch(/full/);
});

let lineA: string, lineB: string;
it('waves: uses the orders\' existing reservations, never holds a line twice, and re-checks holds at release', async () => {
  const mk = async (lot: string) => { const r = await call('POST', '/v1/seal/fulfillment-orders', { compartmentId: fac, customerId: owner, lines: [{ lotId: lot, qty: 4 }] }); expect(r.statusCode, r.body).toBe(200); return r.json(); };
  await mk(lotA); await mk(lotB);
  const allocated = async () => (await withTenant(a.tenantId, trx => sql<{ s: string }>`select sum(qty_allocated) as s from seal_lots where tenant_id = ${a.tenantId}`.execute(trx))).rows[0].s;
  const before = await allocated();
  const plan = (await call('POST', '/v1/seal/pick-waves/plan', { compartment_id: fac })).json();
  expect(plan.eligible.length).toBe(2);
  expect(plan.walk.unit).toMatch(/grid cells/);
  expect(plan.walk.byLocation).toBeGreaterThan(0);
  lineA = plan.eligible.find((l: any) => l.lotId === lotA).lineId; lineB = plan.eligible.find((l: any) => l.lotId === lotB).lineId;
  const w1 = await call('POST', '/v1/seal/pick-waves', { request_key: randomUUID(), compartment_id: fac, line_ids: [lineA], method: 'by_location' });
  expect(w1.statusCode, w1.body).toBe(200);
  const dup = await call('POST', '/v1/seal/pick-waves', { request_key: randomUUID(), compartment_id: fac, line_ids: [lineA], method: 'by_location' });
  expect(dup.statusCode).toBe(409);                                         // same stock, second wave: refused
  expect(await allocated()).toBe(before);                                    // waves reserve nothing extra
  const w3 = await call('POST', '/v1/seal/pick-waves', { request_key: randomUUID(), compartment_id: fac, line_ids: [lineB], method: 'as_listed' });
  expect(w3.statusCode).toBe(200);
  // Lot B goes into quarantine after the wave was planned: release must refuse and change nothing.
  await withTenant(a.tenantId, async trx => {
    const { SealService } = await import('../services/seal.service.js');
    await SealService.recordMovement(trx as any, a.tenantId, { actorId: a.userId, movementType: 'transfer', lotId: lotB, fromLocationId: R1, toLocationId: Q1, reasonCode: 'FIXTURE quarantine' });
  });
  const held = await call('POST', `/v1/seal/pick-waves/${w3.json().wave.id}/release`);
  expect(held.statusCode).toBe(409); expect(JSON.stringify(held.json().details)).toMatch(/quarantine/);
  expect((await call('GET', `/v1/seal/pick-waves/${w3.json().wave.id}`)).json().wave.status).toBe('planned');
  expect((await call('POST', '/v1/seal/pick-waves/plan', { compartment_id: fac })).json().excluded.some((l: any) => l.lotId === lotB && /quarantine/.test(l.excludedBecause.join(' ')))).toBe(true);
  const rel = await call('POST', `/v1/seal/pick-waves/${w1.json().wave.id}/release`);
  expect(rel.statusCode, rel.body).toBe(200);
  expect((await call('POST', `/v1/seal/pick-waves/${w1.json().wave.id}/release`)).json().replayed).toBe(true);
  const w = (await call('GET', `/v1/seal/pick-waves/${w1.json().wave.id}`)).json();
  expect(w.lines.every((l: any) => l.task_id)).toBe(true);
  expect(w.actual.complete).toBe(false);                                     // actual completion is separate from the estimate
});
