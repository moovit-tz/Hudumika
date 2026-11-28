import { validateContainerNumber, sealFacilityFunctionProblem, sealNonWarehousableReason, sealFacilityFunctions } from '@hudumika/types';
import { beforeAll, afterAll, it, expect, describe } from 'vitest';
import { dbPlatform, withTenant } from '../db/client.js';
import { SealService } from '../services/seal.service.js';
import { FacilityRuleError } from '../services/seal-facility.service.js';
import { createTestTenant, getApp, authHeaders, grantStandaloneProduct, type TestTenant } from './helpers.js';

// Facility profiles (migration 928): the facility's type and functions decide
// what SEAL allows there. Bonds, ICDs, CFSs, ECDs, container yards and plain
// warehouses each get the operations they are licensed for.

describe('facility catalogue', () => {
  it('keeps customs functions off facilities customs does not control', () => {
    expect(sealFacilityFunctionProblem('ecd', ['empty_containers', 'bonded_storage'])).toMatch(/not under customs control/);
    expect(sealFacilityFunctionProblem('standard_warehouse', ['goods_storage', 'temporary_storage'])).toMatch(/not under customs control/);
    expect(sealFacilityFunctionProblem('ecd', ['empty_containers', 'laden_containers'])).toMatch(/cannot have full containers/);
    expect(sealFacilityFunctionProblem('transit_shed', ['goods_storage', 'bonded_storage'])).toMatch(/cannot have bonded storage/);
    expect(sealFacilityFunctionProblem('icd', ['destuffing'])).toMatch(/needs goods storage/);
    expect(sealFacilityFunctionProblem('icd', ['laden_containers', 'destuffing', 'goods_storage'])).toBeNull();
  });
  it('flags goods that cannot be warehoused', () => {
    expect(sealNonWarehousableReason('9301.10')).toMatch(/arms and ammunition/);
    expect(sealNonWarehousableReason('3604.10.00')).toMatch(/fireworks/);
    expect(sealNonWarehousableReason('8703.23')).toBeNull();
  });
  it('falls back to the type defaults when nothing is saved', () => {
    expect(sealFacilityFunctions('ecd', [])).toEqual(['empty_containers', 'container_repair']);
    expect(sealFacilityFunctions('icd', ['laden_containers'])).toEqual(['laden_containers']);
  });
});

function containerNo(seed: number) {
  const base = `FPRU${String(seed).padStart(6, '0').slice(-6)}`;
  const probe = validateContainerNumber(`${base}0`);
  return probe.valid ? `${base}0` : `${base}${probe.expectedCheckDigit}`;
}

let a: TestTenant, b: TestTenant;
let line: string, importer: string, keeper: string;
let ecd: string, icd: string, bond: string, privateBond: string, warehouse: string;
const app = () => getApp();
async function call(method: any, url: string, payload?: any, tenant = a) {
  return (await app()).inject({ method, url: `/v1/seal${url}`, headers: authHeaders(tenant.token), ...(payload ? { payload } : {}) });
}
let seed = Math.floor(Math.random() * 900000);
async function box(compartmentId: string, ownerId: string, body: Record<string, any> = {}) {
  seed += 1;
  const k = await call('POST', '/consignments', { compartmentId, ownerId, transportDocType: 'BL', transportDocNumber: `BL-FP-${seed}` });
  expect(k.statusCode, k.body).toBe(200);
  const c = await call('POST', `/consignments/${k.json().id}/containers`, { containerNumber: containerNo(seed), containerSize: '40GP', ...body });
  return { consignmentId: k.json().id as string, res: c };
}

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  await dbPlatform.updateTable('tenants').set({ plan: 'enterprise' }).where('id', 'in', [a.tenantId, b.tenantId]).execute();
  await grantStandaloneProduct(a.tenantId, 'seal');
  await grantStandaloneProduct(b.tenantId, 'seal');
  await withTenant(a.tenantId, async trx => {
    const mk = async (name: string) => (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name, category: 'sme', active: true, avatar_initials: 'FP', avatar_color: '#0b7264' } as any).returning('id').executeTakeFirstOrThrow()).id;
    line = await mk('Example Shipping Line'); importer = await mk('Example Importer'); keeper = await mk('Example Bond Keeper');
  });
  const create = async (body: any) => { const r = await call('POST', '/compartments', body); expect(r.statusCode, r.body).toBe(200); return r.json(); };
  ecd = (await create({ code: 'ECD-1', name: 'Empty depot', warehouseType: 'ecd' })).id;
  icd = (await create({ code: 'ICD-1', name: 'Inland depot', warehouseType: 'icd', approvedCapacityTeu: 3 })).id;
  bond = (await create({ code: 'BW-1', name: 'Public bond', warehouseType: 'public_bonded' })).id;
  privateBond = (await create({ code: 'PB-1', name: 'Private bond', warehouseType: 'private_bonded' })).id;
  warehouse = (await create({ code: 'WH-1', name: 'General warehouse', warehouseType: 'standard_warehouse' })).id;
}, 120000);

afterAll(async () => {
  // The movement ledger is append-only, so the fixture tenant is disabled, not deleted.
  if (a) await dbPlatform.updateTable('tenants').set({ active: false, name: 'SEAL facility fixture (immutable audit)' }).where('id', '=', a.tenantId).execute();
  if (a) await dbPlatform.updateTable('users').set({ active: false }).where('tenant_id', '=', a.tenantId).execute();
  if (b) await b.cleanup();
}, 120000);

it('stores the type defaults and refuses a function the type cannot have', async () => {
  const row = (await call('GET', `/compartments/${ecd}`)).json().compartment;
  expect(row.functions).toEqual(['empty_containers', 'container_repair']);
  expect(row.custody_scope).toBe('common_user');
  const bad = await call('PATCH', `/compartments/${ecd}`, { functions: ['empty_containers', 'bonded_storage'] });
  expect(bad.statusCode).toBe(422);
  expect(bad.json().error).toMatch(/not under customs control/);
  // Changing the type without functions resets them to the new type's defaults.
  const tmp = (await call('POST', '/compartments', { code: 'TMP-1', name: 'Turns into ECD', warehouseType: 'public_bonded' })).json();
  const changed = await call('PATCH', `/compartments/${tmp.id}`, { warehouseType: 'ecd' });
  expect(changed.statusCode, changed.body).toBe(200);
  expect(changed.json().functions).toEqual(['empty_containers', 'container_repair']);
  expect((await call('GET', `/compartments/${privateBond}`)).json().compartment.custody_scope).toBe('own_goods');
});

it('runs an empty depot: empties only, no tally, release against a booking, daily stock for the line', async () => {
  const full = await box(ecd, line, { loadStatus: 'full' });
  expect(full.res.statusCode).toBe(422);
  const empty = await box(ecd, line);
  expect(empty.res.statusCode, empty.res.body).toBe(200);
  expect(empty.res.json().load_status).toBe('empty');
  const id = empty.res.json().id;
  expect((await call('POST', `/containers/${id}/gate-in`, {})).statusCode).toBe(200);
  expect((await call('POST', `/containers/${id}/devan-tally`, { lines: [{ description: 'x', qty: 1, uom: 'PCS' }] })).statusCode).toBe(409);

  const second = await box(ecd, line);
  const id2 = second.res.json().id;
  expect((await call('POST', `/containers/${id2}/gate-in`, {})).statusCode).toBe(200);
  // One box was already in the yard yesterday.
  await withTenant(a.tenantId, trx => trx.updateTable('seal_containers').set({ gate_in_at: new Date(Date.now() - 2 * 86400000) }).where('id', '=', id2).execute());

  const noRef = await call('POST', `/containers/${id}/gate-out`, {});
  expect(noRef.statusCode).toBe(422);
  expect(noRef.json().error).toMatch(/booking or release order/);
  const out = await call('POST', `/containers/${id}/gate-out`, { releaseReference: 'BKG-1001', vehicleReg: 'T 100 AAA' });
  expect(out.statusCode, out.body).toBe(200);
  expect(out.json().container.release_reference).toBe('BKG-1001');
  expect((await call('POST', `/containers/${id}/gate-out`, { releaseReference: 'BKG-1001' })).statusCode).toBe(409);

  const today = new Date().toISOString().slice(0, 10);
  const report = await call('GET', `/compartments/${ecd}/empty-stock-report?date=${today}`);
  expect(report.statusCode, report.body).toBe(200);
  const row = report.json().lines.find((l: any) => l.ownerId === line && l.size === '40GP');
  expect(row).toMatchObject({ line: 'Example Shipping Line', opening: 1, in: 1, out: 1, closing: 1 });
  expect((await call('GET', `/compartments/${warehouse}/empty-stock-report?date=${today}`)).statusCode).toBe(422);
});

it('keeps foreign goods out of a general warehouse and private bonds to the keeper', async () => {
  const foreign = await call('POST', '/lots', { compartmentId: warehouse, ownerId: importer, description: 'Uncleared tiles', customsStatus: 'FOREIGN_DUTY_SUSPENDED', qty: 5, uom: 'PCS' });
  expect(foreign.statusCode).toBe(422);
  expect(foreign.json().error).toMatch(/not a customs-controlled facility/);
  const local = await call('POST', '/lots', { compartmentId: warehouse, ownerId: importer, description: 'Local tiles', customsStatus: 'DOMESTIC', qty: 5, uom: 'PCS' });
  expect(local.statusCode, local.body).toBe(200);
  expect(local.json().expiresOn).toBeNull();

  const noKeeper = await call('POST', '/lots', { compartmentId: privateBond, ownerId: keeper, description: 'Keeper goods', customsStatus: 'FOREIGN_DUTY_SUSPENDED', qty: 1, uom: 'PCS' });
  expect(noKeeper.statusCode).toBe(422);
  expect(noKeeper.json().error).toMatch(/Set the keeper/);
  expect((await call('PATCH', `/compartments/${privateBond}`, { keeperOwnerId: keeper })).statusCode).toBe(200);
  const other = await call('POST', '/lots', { compartmentId: privateBond, ownerId: importer, description: 'Someone else', customsStatus: 'FOREIGN_DUTY_SUSPENDED', qty: 1, uom: 'PCS' });
  expect(other.statusCode).toBe(422);
  const own = await call('POST', '/lots', { compartmentId: privateBond, ownerId: keeper, description: 'Keeper goods', customsStatus: 'FOREIGN_DUTY_SUSPENDED', qty: 1, uom: 'PCS' });
  expect(own.statusCode, own.body).toBe(200);
});

it('starts the bonded period, refuses non-warehousable goods and allows one re-warehousing', async () => {
  const arms = await call('POST', '/lots', { compartmentId: bond, ownerId: importer, description: 'Rifles', hsCode: '9303.20', customsStatus: 'FOREIGN_DUTY_SUSPENDED', qty: 2, uom: 'PCS' });
  expect(arms.statusCode).toBe(422);
  expect(arms.json().error).toMatch(/reg 64/);
  const dg = await call('POST', '/lots', { compartmentId: bond, ownerId: importer, description: 'Solvent', customsStatus: 'FOREIGN_DUTY_SUSPENDED', qty: 2, uom: 'DRM', isDangerousGoods: true, imdgClass: '3' });
  expect(dg.statusCode).toBe(422);
  expect(dg.json().error).toMatch(/not licensed for dangerous goods/);

  const lot = await call('POST', '/lots', { compartmentId: bond, ownerId: importer, description: 'Tyres', hsCode: '4011.10', customsStatus: 'FOREIGN_DUTY_SUSPENDED', qty: 40, uom: 'PCS', warehousedOn: '2026-01-01' });
  expect(lot.statusCode, lot.body).toBe(200);
  expect(String(lot.json().expiresOn).slice(0, 10)).toBe('2026-06-30'); // 1 Jan + 180 days
  const id = lot.json().id;

  const report = (await call('GET', `/facility-compliance?compartment_id=${bond}`)).json();
  const row = report.lots.find((l: any) => l.id === id);
  expect(row).toMatchObject({ regime: 'bonded', state: 'overdue', rewarehouseCount: 0 });

  const once = await call('POST', `/lots/${id}/rewarehouse`, { approvalReference: 'TRA/RW/77' });
  expect(once.statusCode, once.body).toBe(200);
  expect(String(once.json().expires_on).slice(0, 10)).toBe('2026-09-28'); // + 90 days
  const twice = await call('POST', `/lots/${id}/rewarehouse`, { approvalReference: 'TRA/RW/78' });
  expect(twice.statusCode).toBe(422);
  expect(twice.json().error).toMatch(/already been re-warehoused once/);
});

it('gives uncleared cargo at an ICD the 21-day limit and blocks moving it to a general warehouse', async () => {
  const lot = await call('POST', '/lots', { compartmentId: icd, ownerId: importer, description: 'Uncleared bags', customsStatus: 'FOREIGN_DUTY_SUSPENDED', qty: 10, uom: 'BAG', warehousedOn: '2026-11-01' });
  expect(lot.statusCode, lot.body).toBe(200);
  expect(String(lot.json().expiresOn).slice(0, 10)).toBe('2026-11-22');
  expect((await call('POST', `/lots/${lot.json().id}/rewarehouse`, { approvalReference: 'X-1' })).statusCode).toBe(422);
  await expect(withTenant(a.tenantId, trx => SealService.recordMovement(trx, a.tenantId, {
    actorId: a.userId, movementType: 'transfer', lotId: lot.json().id, toCompartmentId: warehouse, qtyDelta: 0, reasonCode: 'TEST',
  } as any))).rejects.toBeInstanceOf(FacilityRuleError);
});

it('holds an ICD to its approved capacity and needs a customs release to let a full box out', async () => {
  const first = await box(icd, importer);
  expect(first.res.statusCode, first.res.body).toBe(200);
  expect(first.res.json().load_status).toBe('full');
  const firstId = first.res.json().id;
  expect((await call('POST', `/containers/${firstId}/gate-in`, {})).statusCode).toBe(200);
  const second = await box(icd, importer);
  const over = await call('POST', `/containers/${second.res.json().id}/gate-in`, {});
  expect(over.statusCode).toBe(409);
  expect(over.json().error).toMatch(/approved holding capacity \(2 of 3 TEU/);

  await withTenant(a.tenantId, trx => trx.updateTable('seal_containers').set({ gate_in_at: new Date(Date.now() - 25 * 86400000) }).where('id', '=', firstId).execute());
  const report = (await call('GET', `/facility-compliance?compartment_id=${icd}`)).json();
  expect(report.containers.find((c: any) => c.id === firstId)).toMatchObject({ state: 'overdue', limitDays: 21 });

  const blocked = await call('POST', `/containers/${firstId}/gate-out`, {});
  expect(blocked.statusCode).toBe(422);
  expect(blocked.json().error).toMatch(/customs release reference/);
  const released = await call('POST', `/containers/${firstId}/gate-out`, { releaseReference: 'TANCIS-REL-55' });
  expect(released.statusCode, released.body).toBe(200);
  expect(released.json().consignmentCleared).toBe(true);
  expect((await call('POST', `/containers/${second.res.json().id}/gate-in`, {})).statusCode).toBe(200);
});

it('keeps licences per facility, flags expiry and isolates tenants', async () => {
  const soon = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
  const customs = await call('POST', `/compartments/${icd}/licences`, { authority: 'TRA', category: 'Customs ICD licence', licenceNumber: 'ICD/001', expiresOn: soon });
  expect(customs.statusCode, customs.body).toBe(201);
  expect((await call('POST', `/compartments/${icd}/licences`, { authority: 'TASAC', category: 'Dry port licence (ICD)', issuedOn: '2026-05-01', expiresOn: '2026-01-01' })).statusCode).toBe(400);
  expect((await call('POST', `/compartments/${icd}/licences`, { authority: 'TASAC', category: 'Dry port licence (ICD)', licenceNumber: 'DP/9', expiresOn: '2031-05-01' })).statusCode).toBe(201);
  expect((await call('GET', `/compartments/${icd}/licences`)).json()).toHaveLength(2);

  const report = (await call('GET', '/facility-compliance')).json();
  expect(report.licences.find((l: any) => l.id === customs.json().id)).toMatchObject({ state: 'expiring' });
  expect(report.missingLicences.some((m: any) => m.compartmentId === ecd)).toBe(true);

  expect((await call('GET', `/compartments/${icd}/licences`, undefined, b)).json()).toEqual([]);
  expect((await call('PATCH', `/licences/${customs.json().id}`, { authority: 'TRA', category: 'Hijack' }, b)).statusCode).toBe(404);
  expect((await call('DELETE', `/licences/${customs.json().id}`, undefined, b)).statusCode).toBe(404);
  const leaked = await withTenant(b.tenantId, trx => trx.selectFrom('seal_facility_licences').select('id').execute());
  expect(leaked).toEqual([]);
  expect((await call('DELETE', `/licences/${customs.json().id}`)).statusCode).toBe(200);
});
