import { beforeAll, afterAll, it, expect } from 'vitest';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Journey I: warranty recovery reaches the ledger and lowers the passport's lifetime cost;
// deposits and loan principal never inflate it. Disposable tenant, "FIXTURE" records.

let a: TestTenant;
let manager: { userId: string; token: string }, junior: { userId: string; token: string };
let vehicle: string, passport: string, claim: string;
const G = '/v1/gereji';
const call = async (method: any, url: string, payload?: any, token = a.token) =>
  (await getApp()).inject({ method, url, headers: authHeaders(token), ...(payload !== undefined ? { payload } : {}) });

beforeAll(async () => {
  a = await createTestTenant();
  manager = await a.addUser('MANAGER'); junior = await a.addUser('JUNIOR');
  await withTenant(a.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: a.tenantId, settings: JSON.stringify({ 'enabled-apps': { gereji: true }, company: { currency: 'TZS' } }) as any }).execute();
    await GLService.seedChartOfAccounts(trx, a.tenantId);
    vehicle = (await sql<{ id: string }>`insert into finance_vehicle_records (tenant_id, registration) values (${a.tenantId}, 'T 100 FIX') returning id`.execute(trx)).rows[0].id;
    passport = (await sql<{ id: string }>`insert into gereji_assets (tenant_id, permanent_code, asset_class, name, meter_type, vehicle_record_id)
      values (${a.tenantId}, 'FX-TRK-1', 'truck', 'FIXTURE fleet truck', 'km', ${vehicle}) returning id`.execute(trx)).rows[0].id;
  });
}, 120000);

afterAll(async () => {
  if (!a) return;
  await withTenant(a.tenantId, async trx => {
    await sql`delete from gereji_warranty_claims where tenant_id = ${a.tenantId}`.execute(trx);
    // Asset costs are append-only; they go with their passport through the FK cascade.
    await sql`delete from gereji_assets where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from finance_vehicle_records where tenant_id = ${a.tenantId}`.execute(trx);
  });
  await dbPlatform.deleteFrom('customers').where('tenant_id', '=', a.tenantId).execute().catch(() => {});
  await a.cleanup();
}, 120000);

it('deposits and loan principal are recorded but do not inflate lifetime cost', async () => {
  for (const [category, amount] of [['acquisition', 60000000], ['deposit', 6000000], ['loan_principal', 48000000], ['parts', 2000000], ['interest', 900000]] as const) {
    const r = await call('POST', `${G}/assets/${passport}/costs`, { cost_date: '2027-01-10', category, amount }, manager.token);
    expect(r.statusCode, r.body).toBe(201);
  }
  const tco = (await call('GET', `${G}/assets/${passport}`)).json().tco;
  expect(tco.gross_operating_cost).toBe(60000000 + 2000000 + 900000);
  expect(tco.excluded_cashflows).toBe(6000000 + 48000000);
  expect(tco.by_category.deposit).toBeUndefined(); expect(tco.by_category.loan_principal).toBeUndefined();
});

it('a warranty claim is settled only through a recovery, capped at the approved amount', async () => {
  const c = await call('POST', `${G}/warranty`, { vehicle_id: vehicle, description: 'FIXTURE failed alternator under supplier warranty', claimed_amount: 800000, supplier_name: 'FIXTURE Parts Co' });
  expect(c.statusCode, c.body).toBe(201); claim = c.json().id;
  expect(c.json().claim_number).toBe('WC-00001');
  expect((await call('PATCH', `${G}/warranty/${claim}/review`, { status: 'under_review' })).statusCode).toBe(200);
  expect((await call('PATCH', `${G}/warranty/${claim}/review`, { status: 'partially_approved', approved_amount: 700000 })).statusCode).toBe(200);
  expect((await call('PATCH', `${G}/warranty/${claim}/review`, { status: 'settled' })).statusCode).toBe(422);
  expect((await call('POST', `${G}/warranty/${claim}/settle`, { recovered_amount: 700000 }, junior.token)).statusCode).toBe(403);
  expect((await call('POST', `${G}/warranty/${claim}/settle`, { recovered_amount: 750000 })).statusCode).toBe(400);
});

it('the recovery posts Dr bank / Cr direct costs and lowers the passport\'s lifetime cost', async () => {
  const s = await call('POST', `${G}/warranty/${claim}/settle`, { recovered_amount: 700000, received_into: '1010', recovered_on: '2027-02-01', reference: 'FX-CN-77' });
  expect(s.statusCode, s.body).toBe(200);
  expect(s.json().passport_credited).toBe(true);
  expect((await call('POST', `${G}/warranty/${claim}/settle`, { recovered_amount: 700000 })).json().replayed).toBe(true);
  const g = await withTenant(a.tenantId, trx => sql<{ code: string; net: string }>`
    select a.code, sum(l.debit - l.credit)::text as net from journal_lines l join journal_entries e on e.id = l.journal_entry_id join chart_of_accounts a on a.id = l.account_id
     where e.tenant_id = ${a.tenantId} and l.dimensions ->> 'warranty_claim_id' = ${claim} group by a.code`.execute(trx));
  expect(Object.fromEntries(g.rows.map(r => [r.code, Number(r.net)]))).toEqual({ '1010': 700000, '5000': -700000 });
  const tco = (await call('GET', `${G}/assets/${passport}`)).json().tco;
  expect(tco.recoveries_and_disposal).toBe(700000);
  expect(tco.net_tco).toBe(60000000 + 2000000 + 900000 - 700000);
  // A second claim gets the next number even after the first is settled.
  const c2 = await call('POST', `${G}/warranty`, { vehicle_id: vehicle, description: 'FIXTURE second claim', claimed_amount: 1000 });
  expect(c2.json().claim_number).toBe('WC-00002');
});
