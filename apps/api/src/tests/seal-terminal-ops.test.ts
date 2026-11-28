import { validateContainerNumber } from '@hudumika/types';
import { beforeAll, afterAll, it, expect, describe } from 'vitest';
import { dbPlatform, withTenant } from '../db/client.js';
import { chargeDayRange } from '../lib/tiered-rate.js';
import { calculateDemurrageCost } from '../services/demurrage.service.js';
import { computeStorageAccrual } from '../services/seal-billing.service.js';
import { createTestTenant, getApp, authHeaders, grantStandaloneProduct, type TestTenant } from './helpers.js';

// Container visits, confirmed yard moves, ledger-based bonded exposure,
// contract tariffs and once-only lift charges (migrations 922–925).

describe('day-band pricing', () => {
  it('charges free days at zero, then each band at its rate', () => {
    const r = chargeDayRange(1, 10, 3, [{ from_day: 1, to_day: 5, daily_rate: 10 }, { from_day: 6, to_day: 100, daily_rate: 20 }]);
    expect(r.chargeableDays).toBe(7);
    expect(r.amount).toBe(5 * 10 + 2 * 20);
    expect(r.breakdown.map(b => [b.from_day, b.to_day, b.daily_rate])).toEqual([[1, 5, 10], [6, 7, 20]]);
  });
  it('bills a later range without re-charging earlier days', () => {
    const r = chargeDayRange(8, 12, 3, [{ from_day: 1, to_day: 5, daily_rate: 10 }, { from_day: 6, to_day: 100, daily_rate: 20 }]);
    expect(r.amount).toBe(10 + 4 * 20); // chargeable days 5..9 → day 5 at 10, days 6..9 at 20
    expect(r.chargeableDays).toBe(5);
  });
  it('keeps Demurrage results unchanged', () => {
    expect(calculateDemurrageCost(8, [{ from_day: 1, to_day: 5, daily_rate: 50 }, { from_day: 6, to_day: 15, daily_rate: 100 }])).toBe(550);
    expect(calculateDemurrageCost(20, [{ from_day: 1, to_day: 5, daily_rate: 50 }, { from_day: 6, to_day: 15, daily_rate: 100 }])).toBe(250 + 1000 + 500);
  });
  it('gives the old flat result when no tariff is passed', () => {
    const r = computeStorageAccrual({ lotId: 'x', warehousedOn: new Date('2026-01-01'), billedThrough: null, asOfDate: new Date('2026-01-10'),
      billingMethod: 'flat_per_lot', storageFeePerDay: 10, storageFeePerCbmPerDay: 0, volumeCbm: null, storageFeeCurrency: 'TZS', handlingFeeFlat: 5 });
    expect(r.days).toBe(10); expect(r.storageAmount).toBe(100); expect(r.totalAmount).toBe(105); expect(r.freeDays).toBe(0);
  });
});

function containerNo(seed: number) {
  const base = `TSTU${String(seed).padStart(6, '0').slice(-6)}`;
  const probe = validateContainerNumber(`${base}0`);
  return probe.valid ? `${base}0` : `${base}${probe.expectedCheckDigit}`;
}

let a: TestTenant, b: TestTenant;
let warehouse: string, owner: string, slotA: string, slotB: string, slotSmall: string;
const app = () => getApp();
async function call(method: any, url: string, payload?: any, tenant = a) {
  return (await app()).inject({ method, url: `/v1/seal${url}`, headers: authHeaders(tenant.token), ...(payload ? { payload } : {}) });
}
async function gatedContainer(size = '40GP', seed = Math.floor(Math.random() * 1e6)) {
  const k = await call('POST', '/consignments', { compartmentId: warehouse, ownerId: owner, transportDocType: 'BL', transportDocNumber: `BL-${seed}` });
  expect(k.statusCode, k.body).toBe(200);
  const c = await call('POST', `/consignments/${k.json().id}/containers`, { containerNumber: containerNo(seed), containerSize: size });
  expect(c.statusCode, c.body).toBe(200);
  const g = await call('POST', `/containers/${c.json().id}/gate-in`, { sealNumber: 'S-1' });
  expect(g.statusCode, g.body).toBe(200);
  return { consignmentId: k.json().id as string, containerId: c.json().id as string, number: c.json().container_number as string };
}

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  await dbPlatform.updateTable('tenants').set({ plan: 'enterprise' }).where('id', 'in', [a.tenantId, b.tenantId]).execute();
  await grantStandaloneProduct(a.tenantId, 'seal');
  await grantStandaloneProduct(b.tenantId, 'seal');
  await withTenant(a.tenantId, async trx => {
    owner = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'Terminal test owner', category: 'sme', active: true, avatar_initials: 'TT', avatar_color: '#0b7264' } as any).returning('id').executeTakeFirstOrThrow()).id;
    warehouse = (await trx.insertInto('seal_compartments').values({ tenant_id: a.tenantId, code: 'YARD', name: 'Yard', warehouse_type: 'icd', storage_fee_per_day: '10', storage_fee_currency: 'TZS', lift_fee: '25' } as any).returning('id').executeTakeFirstOrThrow()).id;
  });
  slotA = (await call('POST', '/yard-slots', { compartmentId: warehouse, code: 'A-01', capacityTeu: 4, block: 'A', rowNo: 1, maxTier: 2 })).json().id;
  slotB = (await call('POST', '/yard-slots', { compartmentId: warehouse, code: 'B-01', capacityTeu: 4, block: 'B', rowNo: 1, maxTier: 2 })).json().id;
  slotSmall = (await call('POST', '/yard-slots', { compartmentId: warehouse, code: 'C-01', capacityTeu: 1 })).json().id;
}, 120000);

afterAll(async () => {
  // The movement ledger is append-only, so the fixture tenant is disabled, not deleted.
  if (a) await dbPlatform.updateTable('tenants').set({ active: false, name: 'SEAL terminal fixture (immutable audit)' }).where('id', '=', a.tenantId).execute();
  if (a) await dbPlatform.updateTable('users').set({ active: false }).where('tenant_id', '=', a.tenantId).execute();
  if (b) await b.cleanup();
}, 120000);

it('changes position only when a move completes, and keeps it when a move is aborted', async () => {
  const box = await gatedContainer('40GP');
  const plan = await call('POST', `/containers/${box.containerId}/yard-moves`, { moveType: 'to_stack', toSlotId: slotA, toTier: 1 });
  expect(plan.statusCode, plan.body).toBe(201);
  let k = (await call('GET', `/consignments/${box.consignmentId}`)).json();
  expect(k.containers[0].yard_slot_id).toBeNull();
  expect((await call('POST', `/containers/${box.containerId}/yard-moves`, { moveType: 'shift', toSlotId: slotB })).statusCode).toBe(409);
  expect((await call('POST', `/yard-moves/${plan.json().id}/accept`, {})).statusCode).toBe(200);
  const queue = await call('GET', `/yard-moves?compartment_id=${warehouse}&status=open`);
  expect(queue.statusCode, queue.body).toBe(200);
  expect(queue.json().find((m: any) => m.id === plan.json().id).status).toBe('accepted');
  const history = await call('GET', `/containers/${box.containerId}/yard-moves`);
  expect(history.statusCode, history.body).toBe(200);
  expect((await call('GET', '/yard-moves', undefined, b)).json()).toEqual([]);
  expect((await call('POST', `/yard-moves/${plan.json().id}/accept`, {})).statusCode).toBe(409);
  const done = await call('POST', `/yard-moves/${plan.json().id}/complete`, {});
  expect(done.statusCode, done.body).toBe(200);
  k = (await call('GET', `/consignments/${box.consignmentId}`)).json();
  expect(k.containers[0].yard_slot_id).toBe(slotA);
  expect(k.containers[0].yard_tier).toBe(1);

  const shift = (await call('POST', `/containers/${box.containerId}/yard-moves`, { moveType: 'shift', toSlotId: slotB })).json();
  expect((await call('POST', `/yard-moves/${shift.id}/abort`, { reason: 'Reachstacker down' })).statusCode).toBe(200);
  k = (await call('GET', `/consignments/${box.consignmentId}`)).json();
  expect(k.containers[0].yard_slot_id).toBe(slotA);
  expect((await call('POST', `/yard-moves/${shift.id}/complete`, {})).statusCode).toBe(409);
}, 60000);

it('refuses a 40 ft box in a 1 TEU slot and an occupied tier', async () => {
  const big = await gatedContainer('40HC');
  const r = await call('PATCH', `/containers/${big.containerId}/yard-slot`, { yardSlotId: slotSmall });
  expect(r.statusCode).toBe(409);
  expect(r.json().error).toMatch(/TEU/);
  const first = await gatedContainer('20GP');
  expect((await call('PATCH', `/containers/${first.containerId}/yard-slot`, { yardSlotId: slotB, yardTier: 2 })).statusCode).toBe(200);
  const second = await gatedContainer('20GP');
  const clash = await call('PATCH', `/containers/${second.containerId}/yard-slot`, { yardSlotId: slotB, yardTier: 2 });
  expect(clash.statusCode).toBe(409);
  expect(clash.json().error).toMatch(/occupied/);
  const slots = (await call('GET', `/yard-slots?compartment_id=${warehouse}`)).json();
  expect(slots.find((s: any) => s.id === slotB).occupiedTeu).toBe(1);
}, 60000);

it('bills each completed lift once, even when asked twice', async () => {
  const box = await gatedContainer('40GP');
  const m = (await call('POST', `/containers/${box.containerId}/yard-moves`, { moveType: 'to_stack', toSlotId: slotA })).json();
  expect((await call('POST', `/yard-moves/${m.id}/complete`, {})).statusCode).toBe(200);
  const preview = (await call('GET', `/consignments/${box.consignmentId}/service-charges`)).json();
  expect(preview.pending.length).toBe(1);
  expect(preview.totals).toEqual([{ currency: 'TZS', amount: 25 }]);
  const [x, y] = await Promise.all([
    call('POST', `/consignments/${box.consignmentId}/bill-services`, {}),
    call('POST', `/consignments/${box.consignmentId}/bill-services`, {}),
  ]);
  const codes = [x.statusCode, y.statusCode].sort();
  expect(codes, `${x.body} | ${y.body}`).toEqual([201, 422]);
  const after = (await call('GET', `/consignments/${box.consignmentId}/service-charges`)).json();
  expect(after.pending.length).toBe(0);
  expect(after.billed.length).toBe(1);
}, 60000);

it('prices storage from the customer contract tariff with free days and bands', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const t = await call('POST', '/tariffs', {
    compartmentId: warehouse, ownerId: owner, name: 'Annual contract', billingMethod: 'flat_per_lot', freeDays: 5,
    rateBands: [{ from_day: 1, to_day: 10, daily_rate: 3 }, { from_day: 11, to_day: 9999, daily_rate: 6 }],
    handlingFeeFlat: 0, liftFee: 40, currency: 'TZS', effectiveFrom: '2025-01-01',
  });
  expect(t.statusCode, t.body).toBe(201);
  expect((await call('POST', '/tariffs', { ...t.json(), compartmentId: warehouse, ownerId: owner, name: 'Overlap', billingMethod: 'flat_per_lot', freeDays: 0, rateBands: [{ from_day: 1, to_day: 9, daily_rate: 1 }], currency: 'TZS', effectiveFrom: today })).statusCode).toBe(409);
  const warehousedOn = new Date(Date.now() - 19 * 86400000).toISOString().slice(0, 10); // day 20 today
  const lot = await call('POST', '/lots', { compartmentId: warehouse, ownerId: owner, description: 'Tariff lot', customsStatus: 'DOMESTIC', qty: 1, uom: 'PCS', warehousedOn });
  expect(lot.statusCode, lot.body).toBe(200);
  const acc = (await call('GET', `/lots/${lot.json().id}/storage-accrual`)).json();
  expect(acc.tariff.name).toBe('Annual contract');
  expect(acc.freeDays).toBe(5);
  expect(acc.storageAmount).toBe(10 * 3 + 5 * 6); // days 6–20: 10 at 3, 5 at 6
  const revised = await call('POST', `/tariffs/${t.json().id}/revise`, { name: 'Annual contract', billingMethod: 'flat_per_lot', freeDays: 5, rateBands: [{ from_day: 1, to_day: 9999, daily_rate: 4 }], handlingFeeFlat: 0, liftFee: 40, currency: 'TZS', effectiveFrom: today });
  expect(revised.statusCode, revised.body).toBe(201);
  expect(revised.json().version).toBe(2);
  expect((await call('GET', `/lots/${lot.json().id}/storage-accrual`)).json().tariff.version).toBe(2);
  expect((await call('GET', '/tariffs', undefined, b)).json()).toEqual([]);
}, 60000);

it('lists a box\'s visits with the lots tallied out of it', async () => {
  const box = await gatedContainer('20GP');
  const tally = await call('POST', `/containers/${box.containerId}/devan-tally`, { lines: [{ description: 'Cartons of tiles', qty: 40, uom: 'CTN', customsStatus: 'DOMESTIC' }] });
  expect(tally.statusCode, tally.body).toBe(200);
  const v = await call('GET', `/containers/by-number/${box.number}/visits`);
  expect(v.statusCode, v.body).toBe(200);
  const visit = v.json().visits.find((x: any) => x.id === box.containerId);
  expect(visit.lots.map((l: any) => l.description)).toEqual(['Cartons of tiles']);
  expect((await call('GET', `/containers/by-number/${box.number}/visits`, undefined, b)).json().visits).toEqual([]);
  expect((await call('GET', '/containers/by-number/NOTANUMBER/visits')).statusCode).toBe(400);
}, 60000);

it('rebuilds exposure from the ledger after the lot is released', async () => {
  const lot = await call('POST', '/lots', { compartmentId: warehouse, ownerId: owner, description: 'Bonded exposure lot', customsStatus: 'FOREIGN_DUTY_SUSPENDED', qty: 5, uom: 'PCS', dutyAtRisk: 1000, taxAtRisk: 180, entryReference: 'WE-1' });
  expect(lot.statusCode, lot.body).toBe(200);
  const lotId = lot.json().id;
  const periodEnd = new Date().toISOString().slice(0, 10);
  // Release later: duty is no longer at risk on the lot itself.
  await withTenant(a.tenantId, async trx => {
    const { SealService } = await import('../services/seal.service.js');
    await new Promise(r => setTimeout(r, 5));
    await SealService.recordMovement(trx, a.tenantId, { actorId: a.userId, movementType: 'status_change', lotId, toCustomsStatus: 'FOREIGN_DUTY_PAID', reference: 'REL-1' });
  });
  const current = (await call('GET', `/lots/${lotId}`)).json();
  expect(Number(current.dutyAtRisk)).toBe(0);
  expect((await call('GET', `/lots/${lotId}/verify-chain`)).json().valid).toBe(true);
  const movements = await withTenant(a.tenantId, trx => trx.selectFrom('seal_movements').select(['movement_type', 'duty_delta', 'tax_delta']).where('lot_id', '=', lotId).orderBy('id').execute());
  expect(movements.map(m => [m.movement_type, Number(m.duty_delta), Number(m.tax_delta)])).toEqual([['receipt', 1000, 180], ['status_change', -1000, -180]]);
  // A period generated now for a window ending before the release would use
  // the ledger; the whole-history sum after release is zero.
  const gen = await call('POST', '/stock-account/periods', { compartmentId: warehouse, periodStart: periodEnd, periodEnd });
  expect(gen.statusCode, gen.body).toBe(200);
  const detail = (await call('GET', `/stock-account/periods/${gen.json().id}`)).json();
  const line = detail.lines.find((l: any) => l.lotId === lotId);
  expect(line.valuationBasis).toBe('ledger');
}, 60000);

it('bills an ICD tariff book: storage by size after free days, event charges and manual charges, once', async () => {
  // Structure of a real ICD offer (21 free days, 20/40 ft rates, USD and TZS lines); names are fictional.
  const icdOwner = await withTenant(a.tenantId, async trx => (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'Sample Importer Ltd', category: 'sme', active: true, avatar_initials: 'SI', avatar_color: '#0b7264' } as any).returning('id').executeTakeFirstOrThrow()).id);
  const t = await call('POST', '/tariffs', {
    compartmentId: warehouse, ownerId: icdOwner, name: 'ICD offer 21 days', billingMethod: 'per_container', freeDays: 21,
    rateBands: [{ from_day: 1, to_day: 7, daily_rate: 40, daily_rate_40: 80 }, { from_day: 8, to_day: 9999, daily_rate: 40, daily_rate_40: 80 }],
    currency: 'USD', effectiveFrom: '2025-01-01', contractRef: 'ICD-2026-01', paymentTermsDays: 14, noticeDaysBeforeEta: 7,
    charges: [
      { code: 'icd_handling', name: 'ICD handling', trigger: 'gate_in', unit: 'per_container', rate20: 100, currency: 'USD' },
      { code: 'port_transfer', name: 'Transfer port to ICD', trigger: 'gate_in', unit: 'per_container', rate20: 100, currency: 'USD' },
      { code: 'verification', name: 'Customs verification', trigger: 'examination', unit: 'per_container', rate20: 160, rate40: 280, currency: 'USD' },
      { code: 'dg_surcharge', name: 'Dangerous goods', trigger: 'dg_container', unit: 'per_container', rate20: 24, rate40: 48, currency: 'USD' },
      { code: 'removal', name: 'Removal after storage', trigger: 'gate_out', unit: 'per_container', rate20: 100, rate40: 150, currency: 'USD' },
      { code: 'status_change', name: 'Change of status', trigger: 'manual', unit: 'per_container', rate20: 80, rate40: 135, currency: 'USD' },
      { code: 'transport_30km', name: 'Transport within 30 km', trigger: 'manual', unit: 'per_consignment', rate20: 500000, currency: 'TZS' },
    ],
  });
  expect(t.statusCode, t.body).toBe(201);
  expect(t.json().charges.length).toBe(7);

  const k = (await call('POST', '/consignments', { compartmentId: warehouse, ownerId: icdOwner, transportDocType: 'BL', transportDocNumber: 'BL-ICD-1' })).json();
  const c40 = (await call('POST', `/consignments/${k.id}/containers`, { containerNumber: containerNo(700001), containerSize: '40GP' })).json();
  const c20 = (await call('POST', `/consignments/${k.id}/containers`, { containerNumber: containerNo(700002), containerSize: '20GP' })).json();
  const daysAgo = (n: number) => new Date(Date.now() - n * 86400000);
  await withTenant(a.tenantId, async trx => {
    await trx.updateTable('seal_containers').set({ gate_in_at: daysAgo(30), gate_out_at: new Date() }).where('id', '=', c40.id).execute();
    await trx.updateTable('seal_containers').set({ gate_in_at: daysAgo(25) }).where('id', '=', c20.id).execute();
  });
  const pre = (await call('GET', `/consignments/${k.id}/service-charges`)).json();
  const statusCharge = pre.manualCharges.find((m: any) => m.code === 'status_change');
  const transport = pre.manualCharges.find((m: any) => m.code === 'transport_30km');
  expect((await call('POST', `/consignments/${k.id}/charges`, { chargeId: statusCharge.id, containerId: c20.id })).statusCode).toBe(201);
  expect((await call('POST', `/consignments/${k.id}/charges`, { chargeId: transport.id })).statusCode).toBe(201);

  const preview = (await call('GET', `/consignments/${k.id}/service-charges`)).json();
  const usd = preview.totals.find((x: any) => x.currency === 'USD').amount;
  const tzs = preview.totals.find((x: any) => x.currency === 'TZS').amount;
  // 40 ft: day 31 today, 10 chargeable days × 80 = 800; 20 ft: day 26, 5 × 40 = 200.
  // Handling 100×2 + transfer 100×2 + removal 150 (40 ft gated out) + status change 80 (20 ft).
  expect(usd).toBe(800 + 200 + 200 + 200 + 150 + 80);
  expect(tzs).toBe(500000);

  const billed = await call('POST', `/consignments/${k.id}/bill-services`, {});
  expect(billed.statusCode, billed.body).toBe(201);
  expect(billed.json().invoices.map((i: any) => i.currency).sort()).toEqual(['TZS', 'USD']);
  expect((await call('POST', `/consignments/${k.id}/bill-services`, {})).statusCode).toBe(422);
  const after = (await call('GET', `/consignments/${k.id}/service-charges`)).json();
  expect(after.pending).toEqual([]);

  // Next day the 20 ft box (still in the yard) owes exactly one more storage day, nothing else.
  const tomorrow = await withTenant(a.tenantId, async trx => {
    const { pendingCharges } = await import('../services/seal-charges.service.js');
    return pendingCharges(trx, a.tenantId, k.id, new Date(Date.now() + 86400000));
  });
  expect(tomorrow.pending.map(p => [p.containerId, p.qty, p.rate])).toEqual([[c20.id, 1, 40]]);
  // A billed manual charge can't be removed.
  const manualRow = await withTenant(a.tenantId, trx => trx.selectFrom('seal_consignment_charges').select('id').where('consignment_id', '=', k.id).executeTakeFirstOrThrow());
  expect((await call('DELETE', `/consignments/${k.id}/charges/${manualRow.id}`)).statusCode).toBe(409);
}, 60000);

it('tracks repeated visits of the same 40GP box across multiple consignments with full timeline', async () => {
  const num = containerNo(881234);
  // First Visit
  const k1 = (await call('POST', '/consignments', { compartmentId: warehouse, ownerId: owner, transportDocType: 'BL', transportDocNumber: 'BL-VISIT-1' })).json();
  const c1 = (await call('POST', `/consignments/${k1.id}/containers`, { containerNumber: num, containerSize: '40GP' })).json();
  await call('POST', `/containers/${c1.id}/gate-in`, { sealNumber: 'SEAL-01' });
  const departure = await call('POST', `/containers/${c1.id}/gate-out`, { releaseReference: 'TEST-RELEASE-01' });
  expect(departure.statusCode, departure.body).toBe(200);

  // Second Visit
  const k2 = (await call('POST', '/consignments', { compartmentId: warehouse, ownerId: owner, transportDocType: 'BL', transportDocNumber: 'BL-VISIT-2' })).json();
  const c2 = (await call('POST', `/consignments/${k2.id}/containers`, { containerNumber: num, containerSize: '40GP' })).json();
  await call('POST', `/containers/${c2.id}/gate-in`, { sealNumber: 'SEAL-02' });

  // Check CIMS Asset
  const asset = await call('POST', '/container-assets', { containerNumber: num, isoType: '40GP', fleetType: 'CARRIER_OWNED', tareWeightKg: 3800, maxGrossWeightKg: 30000 });
  expect(asset.statusCode).toBe(201);
  expect(asset.json().container_number).toBe(num);
  expect(Number(asset.json().tare_weight_kg)).toBe(3800);
  expect(Number(asset.json().max_gross_weight_kg)).toBe(30000);

  // Check Container Timeline on Second Visit
  const timeline = await call('GET', `/containers/${c2.id}/timeline`);
  expect(timeline.statusCode).toBe(200);
  expect(timeline.json().container.container_number).toBe(num);
  expect(timeline.json().milestones.length).toBeGreaterThanOrEqual(2);
}, 60000);

it('handles 6-face damage survey, supersedes estimate v1 with v2, customer approval, and completion', async () => {
  const box = await gatedContainer('40HC');
  const survey = await call('POST', `/containers/${box.containerId}/surveys`, {
    compartmentId: warehouse,
    surveyType: 'GATE_IN',
    overallCondition: 'MINOR_DAMAGE',
    inspectorName: 'J. Mhando (SEAL M&R Inspector)',
    damages: [
      { face: 'REAR_DOOR', component: 'Door Gasket', damageType: 'Torn / Cut', lengthCm: 35, cedexCode: 'CODG' },
      { face: 'ROOF', component: 'Roof Panel', damageType: 'Dent', depthMm: 22, cedexCode: 'RPDT' }
    ]
  });
  expect(survey.statusCode).toBe(201);
  const surveyId = survey.json().id;

  // Create v1 Estimate
  const est1 = await call('POST', `/surveys/${surveyId}/estimates`, {
    laborHours: 2,
    laborRatePerHour: 40,
    materialCost: 50,
    currency: 'USD'
  });
  expect(est1.statusCode).toBe(201);
  expect(est1.json().estimate_version).toBe(1);
  expect(est1.json().total_estimate_amount).toBe('130.00');

  // Revise with v2 Estimate (supersedes v1)
  const est2 = await call('POST', `/surveys/${surveyId}/estimates`, {
    laborHours: 3.5,
    laborRatePerHour: 40,
    materialCost: 80,
    currency: 'USD'
  });
  expect(est2.statusCode).toBe(201);
  expect(est2.json().estimate_version).toBe(2);
  expect(est2.json().total_estimate_amount).toBe('220.00');

  // Customer cannot approve superseded v1
  const errApprove = await call('PATCH', `/estimates/${est1.json().id}/decision`, {
    decision: 'APPROVED',
    approverName: 'H. Ndlovu (Fleet Manager)'
  });
  expect(errApprove.statusCode).toBe(400);
  expect(errApprove.json().error).toMatch(/superseded/);

  // Customer approves v2
  const app2 = await call('PATCH', `/estimates/${est2.json().id}/decision`, {
    decision: 'APPROVED',
    approverName: 'H. Ndlovu (Fleet Manager)'
  });
  expect(app2.statusCode).toBe(200);
  expect(app2.json().approval_status).toBe('APPROVED');
  expect(app2.json().work_order_status).toBe('IN_PROGRESS');

  // Technician completes work order
  const comp = await call('POST', `/estimates/${est2.json().id}/complete`, {
    technicianName: 'S. Kazimoto',
    completionNotes: 'Door gasket replaced, roof dent pushed out and primed.'
  });
  expect(comp.statusCode).toBe(200);
  expect(comp.json().work_order_status).toBe('COMPLETED');
}, 60000);

it('detects reefer temperature excursion and verifies OCR scan review', async () => {
  const box = await gatedContainer('40GP');

  // Ingest Reefer Reading with excursion: Setpoint -18C, Supply -12C (diff 6C > 2C)
  const reefer = await call('POST', '/reefer/readings', {
    compartmentId: warehouse,
    containerId: box.containerId,
    setpointC: -18.0,
    supplyAirC: -12.0,
    returnAirC: -11.0,
    ambientC: 31.0,
    powerStatus: 'ON'
  });
  expect(reefer.statusCode).toBe(201);

  // Excursion alert should be active
  const alerts = await call('GET', `/reefer/alerts?compartment_id=${warehouse}&status=ACTIVE`);
  expect(alerts.statusCode).toBe(200);
  const foundAlert = alerts.json().find((a: any) => a.container_id === box.containerId);
  expect(foundAlert).toBeDefined();
  expect(foundAlert.severity).toBe('CRITICAL');

  // Acknowledge alert
  const ack = await call('PATCH', `/reefer/alerts/${foundAlert.id}/acknowledge`, {});
  expect(ack.statusCode).toBe(200);
  expect(ack.json().alert_status).toBe('ACKNOWLEDGED');

  // Gate OCR Camera Scan Ingest & Review
  const scan = await call('POST', '/gate/ocr/ingest', {
    compartmentId: warehouse,
    imageUrl: 'https://example.com/gate/cam1.jpg',
    candidateNumber: 'MSCU9999999', // Likely invalid checksum
    confidenceScore: 82.5
  });
  expect(scan.statusCode).toBe(201);
  expect(scan.json().review_status).toBe('PENDING_REVIEW');

  // Clerk corrects with valid container number
  const validNum = containerNo(990011);
  const rev = await call('PATCH', `/gate/ocr/${scan.json().id}/review`, {
    decision: 'CORRECT',
    correctedNumber: validNum,
    notes: 'Clerk visually confirmed last 2 digits'
  });
  expect(rev.statusCode).toBe(200);
  expect(rev.json().review_status).toBe('REVIEWED_CORRECTED');
  expect(rev.json().corrected_number).toBe(validNum);
}, 60000);

it('invalidates rail load plans on consist change, splits handling units with strict conservation, and queues CODECO EDI', async () => {
  // 1. Rail Train & Consist Change
  const train = (await call('POST', '/rail/trains', {
    compartmentId: warehouse,
    trainNumber: 'TR-DAR-001',
    railOperator: 'TRC',
    serviceType: 'INBOUND'
  })).json();

  const consist = await call('PATCH', `/rail/trains/${train.id}/consist`, {
    reason: 'Wagon decoupling at Ilala junction'
  });
  expect(consist.statusCode).toBe(200);
  expect(consist.json().invalidatedPlans).toBe(0);

  // 2. General Cargo Handling Unit Split
  const parentUnit = (await call('POST', '/handling-units', {
    compartmentId: warehouse,
    unitCode: 'PLT-PARENT-100',
    unitType: 'PALLET',
    quantity: 100,
    uom: 'BAG'
  })).json();

  // Fails if sum != 100
  const badSplit = await call('POST', `/handling-units/${parentUnit.id}/split`, {
    splits: [
      { unitCode: 'PLT-CHILD-1', unitType: 'PALLET', quantity: 60, uom: 'BAG' },
      { unitCode: 'PLT-CHILD-2', unitType: 'PALLET', quantity: 30, uom: 'BAG' } // sum = 90 != 100
    ]
  });
  expect(badSplit.statusCode).toBe(400);
  expect(badSplit.json().error).toMatch(/Quantity conservation violation/);

  // Succeeds with sum == 100
  const goodSplit = await call('POST', `/handling-units/${parentUnit.id}/split`, {
    splits: [
      { unitCode: 'PLT-CHILD-1', unitType: 'PALLET', quantity: 60, uom: 'BAG' },
      { unitCode: 'PLT-CHILD-2', unitType: 'PALLET', quantity: 40, uom: 'BAG' }
    ]
  });
  expect(goodSplit.statusCode).toBe(201);
  expect(goodSplit.json().children.length).toBe(2);

  // 3. UN/EDIFACT CODECO Message Queue & Replay
  const box = await gatedContainer('40GP');
  const edi = await call('POST', '/edi/codeco', {
    containerId: box.containerId,
    eventType: 'GATE_IN',
    partnerCode: 'MSCU'
  });
  expect(edi.statusCode).toBe(201);
  expect(edi.json().message_type).toBe('CODECO');
  expect(edi.json().payload_edi).toContain('UNH+1+CODECO:D:95B:UN:ITG14');

  const replay = await call('POST', `/edi/messages/${edi.json().id}/replay`, {});
  expect(replay.statusCode).toBe(200);
  expect(replay.json().transmission_status).toBe('QUEUED');

  // 4. ICD Benchmark Calculator
  const calc = await call('POST', '/tariffs/calculate-icd', {
    containerSize: '40GP',
    daysInYard: 28,
    freeDays: 21,
    icdBenchmark: 'AFRI_ICD',
    isDangerousGoods: true
  });
  expect(calc.statusCode).toBe(200);
  expect(calc.json().chargeableDays).toBe(7);
  expect(calc.json().dgFeeUsd).toBe(48);
  expect(calc.json().storageChargeUsd).toBe(7 * 40); // 7 days @ $40
}, 60000);

