import { validateContainerNumber } from '@hudumika/types';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { dbPlatform, withTenant } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, grantStandaloneProduct, type TestTenant } from './helpers.js';

// Terminal operations (migration 927, plus 929): gate scans, surveys and
// repair estimates, reefer readings, rail, handling units and CODECO messages,
// driven through the HTTP routes the Terminal page calls.

function containerNo(seed: number) {
  const base = `TRMU${String(seed).padStart(6, '0').slice(-6)}`;
  const probe = validateContainerNumber(`${base}0`);
  return probe.valid ? `${base}0` : `${base}${probe.expectedCheckDigit}`;
}

let a: TestTenant, b: TestTenant;
let icd: string, owner: string, containerId: string, boxNumber: string;
async function call(method: any, url: string, payload?: any, tenant = a) {
  return (await getApp()).inject({ method, url: `/v1/seal${url}`, headers: authHeaders(tenant.token), ...(payload ? { payload } : {}) });
}

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  await dbPlatform.updateTable('tenants').set({ plan: 'enterprise' }).where('id', 'in', [a.tenantId, b.tenantId]).execute();
  await grantStandaloneProduct(a.tenantId, 'seal');
  await grantStandaloneProduct(b.tenantId, 'seal');
  owner = await withTenant(a.tenantId, async trx => (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'Example Importer', category: 'sme', active: true, avatar_initials: 'EI', avatar_color: '#0b7264' } as any).returning('id').executeTakeFirstOrThrow()).id);
  const c = await call('POST', '/compartments', { code: 'ICD-T', name: 'Terminal test depot', warehouseType: 'icd' });
  expect(c.statusCode, c.body).toBe(200);
  icd = c.json().id;
  const seed = Math.floor(Math.random() * 900000);
  boxNumber = containerNo(seed);
  const k = await call('POST', '/consignments', { compartmentId: icd, ownerId: owner, transportDocType: 'BL', transportDocNumber: `BL-TR-${seed}` });
  expect(k.statusCode, k.body).toBe(200);
  const box = await call('POST', `/consignments/${k.json().id}/containers`, { containerNumber: boxNumber, containerSize: '40GP' });
  expect(box.statusCode, box.body).toBe(200);
  containerId = box.json().id;
}, 120000);

afterAll(async () => {
  // SEAL's movement ledger is append-only, so fixture tenants are disabled, not deleted.
  for (const t of [a, b]) {
    if (!t) continue;
    await dbPlatform.updateTable('tenants').set({ active: false, name: 'SEAL terminal fixture (immutable audit)' }).where('id', '=', t.tenantId).execute();
    await dbPlatform.updateTable('users').set({ active: false }).where('tenant_id', '=', t.tenantId).execute();
  }
}, 120000);

it('records a typed gate scan without a photo and auto-confirms a valid, certain number', async () => {
  const r = await call('POST', '/gate/ocr/ingest', { compartmentId: icd, candidateNumber: boxNumber, confidenceScore: 100 });
  expect(r.statusCode, r.body).toBe(201);
  expect(r.json().image_url).toBeNull();
  expect(r.json().review_status).toBe('CONFIRMED_AUTOMATIC');
});

it('queues an uncertain scan for review, and a clerk correction must pass the check digit', async () => {
  const r = await call('POST', '/gate/ocr/ingest', { compartmentId: icd, candidateNumber: 'TRMU1234560', confidenceScore: 70, imageUrl: 'https://example.com/gate.jpg' });
  expect(r.statusCode, r.body).toBe(201);
  expect(r.json().review_status).toBe('PENDING_REVIEW');
  const bad = await call('PATCH', `/gate/ocr/${r.json().id}/review`, { decision: 'CORRECT', correctedNumber: 'TRMU0000002' });
  expect(bad.statusCode).toBe(400);
  const ok = await call('PATCH', `/gate/ocr/${r.json().id}/review`, { decision: 'CORRECT', correctedNumber: boxNumber });
  expect(ok.statusCode, ok.body).toBe(200);
  expect(ok.json().review_status).toBe('REVIEWED_CORRECTED');
  expect((await call('PATCH', `/gate/ocr/${r.json().id}/review`, { decision: 'REJECT', correctedNumber: boxNumber }, b)).statusCode).toBe(404);
  expect((await call('GET', '/gate/ocr', undefined, b)).json()).toHaveLength(0);
});

it('runs a survey through estimate, approval and completion, and refuses work before approval', async () => {
  const s = await call('POST', `/containers/${containerId}/surveys`, { compartmentId: icd, surveyType: 'YARD_ROUTINE', overallCondition: 'MINOR_DAMAGE', damages: [{ face: 'REAR_DOOR', component: 'Door gasket', damageType: 'Torn', lengthCm: 25 }] });
  expect(s.statusCode, s.body).toBe(201);
  const e = await call('POST', `/surveys/${s.json().id}/estimates`, { laborHours: 2, laborRatePerHour: 40, materialCost: 30, currency: 'USD' });
  expect(e.statusCode, e.body).toBe(201);
  expect(Number(e.json().total_estimate_amount)).toBe(110);
  expect((await call('POST', `/estimates/${e.json().id}/complete`, {})).statusCode).toBe(400);
  expect((await call('PATCH', `/estimates/${e.json().id}/decision`, { decision: 'APPROVED', approverName: 'Line agent' })).statusCode).toBe(200);
  const done = await call('POST', `/estimates/${e.json().id}/complete`, { technicianName: 'Workshop' });
  expect(done.statusCode, done.body).toBe(200);
  expect(done.json().work_order_status).toBe('COMPLETED');
  const tl = (await call('GET', `/containers/${containerId}/timeline`)).json();
  expect(tl.surveys.length).toBeGreaterThan(0);
  expect((await call('GET', `/containers/${containerId}/timeline`, undefined, b)).statusCode).toBe(404);
});

it('raises an excursion alert from a warm reefer reading and lets it be acknowledged', async () => {
  const r = await call('POST', '/reefer/readings', { compartmentId: icd, containerId, setpointC: -18, supplyAirC: -9, returnAirC: -8 });
  expect(r.statusCode, r.body).toBe(201);
  const alerts = (await call('GET', `/reefer/alerts?compartment_id=${icd}`)).json();
  expect(alerts.length).toBeGreaterThan(0);
  const ack = await call('PATCH', `/reefer/alerts/${alerts[0].id}/acknowledge`);
  expect(ack.statusCode, ack.body).toBe(200);
  expect(ack.json().alert_status).toBe('ACKNOWLEDGED');
});

it('schedules a train and changes its consist', async () => {
  const t = await call('POST', '/rail/trains', { compartmentId: icd, trainNumber: 'TT-01', railOperator: 'Example Rail', serviceType: 'INBOUND' });
  expect(t.statusCode, t.body).toBe(201);
  const c = await call('PATCH', `/rail/trains/${t.json().id}/consist`, { reason: 'Two wagons uncoupled' });
  expect(c.statusCode, c.body).toBe(200);
  expect(c.json().invalidatedPlans).toBe(0);
});

it('records units of every type and splits one once, retiring the parent quantity', async () => {
  for (const unitType of ['PALLET', 'VEHICLE_RORO', 'OVERSIZED_OOG']) {
    const r = await call('POST', '/handling-units', { compartmentId: icd, unitCode: `U-${unitType}`, unitType, quantity: unitType === 'PALLET' ? 100 : 1, uom: 'PCS' });
    expect(r.statusCode, `${unitType}: ${r.body}`).toBe(201);
  }
  const parent = (await call('GET', `/handling-units?compartment_id=${icd}`)).json().find((u: any) => u.unit_code === 'U-PALLET');
  const wrong = await call('POST', `/handling-units/${parent.id}/split`, { splits: [{ unitCode: 'U-PALLET-1', unitType: 'PALLET', quantity: 60, uom: 'PCS' }, { unitCode: 'U-PALLET-2', unitType: 'PALLET', quantity: 30, uom: 'PCS' }] });
  expect(wrong.statusCode).toBe(400);
  const ok = await call('POST', `/handling-units/${parent.id}/split`, { splits: [{ unitCode: 'U-PALLET-1', unitType: 'PALLET', quantity: 60, uom: 'PCS' }, { unitCode: 'U-PALLET-2', unitType: 'PALLET', quantity: 40, uom: 'PCS' }] });
  expect(ok.statusCode, ok.body).toBe(201);
  expect(Number(ok.json().parent.quantity)).toBe(0);
  const again = await call('POST', `/handling-units/${parent.id}/split`, { splits: [{ unitCode: 'U-PALLET-3', unitType: 'PALLET', quantity: 50, uom: 'PCS' }, { unitCode: 'U-PALLET-4', unitType: 'PALLET', quantity: 50, uom: 'PCS' }] });
  expect(again.statusCode).toBe(409);
  const units = (await call('GET', `/handling-units?compartment_id=${icd}`)).json();
  const onHand = units.filter((u: any) => u.unit_code.startsWith('U-PALLET')).reduce((t: number, u: any) => t + Number(u.quantity), 0);
  expect(onHand).toBe(100);
  expect((await call('GET', '/handling-units', undefined, b)).json()).toHaveLength(0);
});

it('queues a CODECO gate message and replays it', async () => {
  const m = await call('POST', '/edi/codeco', { containerId, eventType: 'GATE_IN', partnerCode: 'EXLN', isTest: true });
  expect(m.statusCode, m.body).toBe(201);
  expect(m.json().transmission_status).toBe('QUEUED');
  expect(m.json().payload_edi).toContain('CODECO');
  const r = await call('POST', `/edi/messages/${m.json().id}/replay`);
  expect(r.statusCode, r.body).toBe(200);
  expect((await call('GET', '/edi/messages', undefined, b)).json()).toHaveLength(0);
});

it('estimates ICD storage charges', async () => {
  const r = await call('POST', '/tariffs/calculate-icd', { containerSize: '40GP', daysInYard: 25, freeDays: 21, icdBenchmark: 'AFRI_ICD' });
  expect(r.statusCode, r.body).toBe(200);
  expect(r.json().chargeableDays).toBe(4);
  expect(Number(r.json().totalChargeUsd)).toBeGreaterThan(0);
});
