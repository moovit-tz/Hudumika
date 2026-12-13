import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Journey I (hire part): hourly, daily and meter-hour hire; overlap refusal; extension; late
// return; damage charged and waived; deposit held, applied and refunded; partial payment of the
// rest; cancellation; cross-tenant isolation. Disposable tenants, "FIXTURE" records.

let a: TestTenant, b: TestTenant;
let manager: { userId: string; token: string }, junior: { userId: string; token: string };
let customer: string, generator: string, compressor: string;
const H = '/v1/gereji/hire';
const call = async (method: any, url: string, payload?: any, token = a.token, headers: Record<string, string> = {}) =>
  (await getApp()).inject({ method, url, headers: { ...authHeaders(token), ...headers }, ...(payload !== undefined ? { payload } : {}) });
const iso = (s: string) => new Date(s).toISOString();

async function ledger(tenantId: string, contractId: string) {
  const rows = await withTenant(tenantId, trx => sql<{ code: string; net: string }>`
    select a.code, sum(l.debit - l.credit)::text as net from journal_lines l join journal_entries e on e.id = l.journal_entry_id
      join chart_of_accounts a on a.id = l.account_id
     where e.tenant_id = ${tenantId} and (l.dimensions ->> 'hire_contract_id' = ${contractId}
        or e.source_id::text in (select invoice_id::text from gereji_hire_contracts where id = ${contractId} and invoice_id is not null))
     group by a.code`.execute(trx));
  return Object.fromEntries(rows.rows.map(r => [r.code, Number(r.net)]));
}

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  manager = await a.addUser('MANAGER'); junior = await a.addUser('JUNIOR');
  for (const t of [a, b]) await withTenant(t.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gereji: true }, company: { currency: 'TZS' } }) as any }).execute();
    await GLService.seedChartOfAccounts(trx, t.tenantId);
  });
  await withTenant(a.tenantId, async trx => {
    customer = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Hirer Ltd' } as any).returning('id').executeTakeFirstOrThrow()).id;
    generator = (await sql<{ id: string }>`insert into gereji_assets (tenant_id, permanent_code, asset_class, name, meter_type, current_meter)
      values (${a.tenantId}, 'FX-GEN-1', 'generator', 'FIXTURE 60 kVA replacement generator', 'engine_hours', 1520) returning id`.execute(trx)).rows[0].id;
    compressor = (await sql<{ id: string }>`insert into gereji_assets (tenant_id, permanent_code, asset_class, name, meter_type)
      values (${a.tenantId}, 'FX-CMP-1', 'plant', 'FIXTURE air compressor', 'km') returning id`.execute(trx)).rows[0].id;
  });
  const rates = [
    { asset_id: generator, basis: 'day', rate: 180000, currency: 'TZS', minimum_units: 1, rounding: 'half_up', grace_minutes: 60, late_rate: 220000, deposit_amount: 300000 },
    { asset_id: generator, basis: 'meter_hour', rate: 30000, currency: 'TZS', minimum_units: 2, rounding: 'exact', grace_minutes: 0, late_rate: 50000, deposit_amount: 100000 },
    { asset_id: compressor, basis: 'elapsed_hour', rate: 25000, currency: 'TZS', minimum_units: 4, rounding: 'up', grace_minutes: 15, late_rate: 40000, deposit_amount: 200000 },
  ];
  for (const r of rates) { const res = await call('POST', `${H}/rates`, r, manager.token); expect(res.statusCode, res.body).toBe(201); }
}, 120000);

afterAll(async () => {
  for (const t of [a, b]) if (t) {
    // Events and damage are append-only; they go with their contracts through the cascade.
    await withTenant(t.tenantId, async trx => {
      await sql`delete from gereji_hire_contracts where tenant_id = ${t.tenantId}`.execute(trx);
      await sql`delete from gereji_hire_rates where tenant_id = ${t.tenantId}`.execute(trx);
      await sql`delete from gereji_assets where tenant_id = ${t.tenantId}`.execute(trx);
    });
    await dbPlatform.deleteFrom('invoice_payments' as any).where('tenant_id', '=', t.tenantId).execute().catch(() => {});
    await dbPlatform.deleteFrom('customers').where('tenant_id', '=', t.tenantId).execute().catch(() => {});
    await t.cleanup();
  }
}, 120000);

let daily: string;
it('daily hire: the overlap is refused, a deposit is held as a liability, and it can be extended', async () => {
  expect((await call('POST', `${H}/rates`, { asset_id: generator, basis: 'day', rate: 1, currency: 'TZS' }, junior.token)).statusCode).toBe(403);
  const r = await call('POST', `${H}/contracts`, { asset_id: generator, customer_id: customer, basis: 'day', agreed_start: iso('2027-03-01T09:00:00Z'), agreed_end: iso('2027-03-03T09:00:00Z'), request_key: randomUUID() });
  expect(r.statusCode, r.body).toBe(201); daily = r.json().id;
  const clash = await call('POST', `${H}/contracts`, { asset_id: generator, customer_id: customer, basis: 'meter_hour', agreed_start: iso('2027-03-02T09:00:00Z'), agreed_end: iso('2027-03-02T18:00:00Z'), request_key: randomUUID() });
  expect(clash.statusCode).toBe(409);
  // Not without the deposit.
  expect((await call('POST', `${H}/contracts/${daily}/out`, {})).statusCode).toBe(409);
  const key = randomUUID();
  const dep = await call('POST', `${H}/contracts/${daily}/deposit`, { amount: 300000, received_into: '1021', request_key: key });
  expect(dep.statusCode, dep.body).toBe(201);
  expect((await call('POST', `${H}/contracts/${daily}/deposit`, { amount: 300000, received_into: '1021', request_key: key })).json().replayed).toBe(true);
  expect(await ledger(a.tenantId, daily)).toEqual({ '1021': 300000, '2180': -300000 });
  const ext = await call('POST', `${H}/contracts/${daily}/extend`, { agreed_end: iso('2027-03-04T09:00:00Z'), reason: 'FIXTURE site work ran over' });
  expect(ext.statusCode, ext.body).toBe(200);
});

it('daily hire: returned late with damage; settlement invoices it, applies the deposit, and the rest is paid in parts', async () => {
  expect((await call('POST', `${H}/contracts/${daily}/out`, { out_at: iso('2027-03-01T09:00:00Z') })).statusCode).toBe(200);
  const ret = await call('POST', `${H}/contracts/${daily}/return`, { returned_at: iso('2027-03-04T15:00:00Z'), condition: 'FIXTURE canopy dented' });
  expect(ret.statusCode, ret.body).toBe(200);
  // 3 agreed days used; 6 h late → half a day at the late rate.
  expect(ret.json().charges.lines.map((l: any) => [l.kind, l.units, l.amount])).toEqual([['hire', 3, 540000], ['late', 0.5, 110000]]);
  expect((await call('POST', `${H}/contracts/${daily}/damage`, { description: 'FIXTURE scratched panel', amount: 50000, decision: 'waive', reason: 'FIXTURE pre-existing' }, junior.token)).statusCode).toBe(403);
  expect((await call('POST', `${H}/contracts/${daily}/damage`, { description: 'FIXTURE scratched panel', amount: 50000, decision: 'waive', reason: 'FIXTURE pre-existing' }, manager.token)).statusCode).toBe(201);
  expect((await call('POST', `${H}/contracts/${daily}/damage`, { description: 'FIXTURE dented canopy', amount: 120000, decision: 'charge' })).statusCode).toBe(201);
  const s = await call('POST', `${H}/contracts/${daily}/settle`, { refund_to: '1010' });
  expect(s.statusCode, s.body).toBe(200);
  const st = s.json();
  expect(st.invoice_total).toBe(540000 + 110000 + 120000);   // no tax code on a fresh tenant
  expect(st.deposit_applied).toBe(300000); expect(st.deposit_refunded).toBe(0);
  expect(st.balance_due).toBe(470000); expect(st.invoice_status).toBe('Partial');
  expect((await call('POST', `${H}/contracts/${daily}/settle`, {})).json().replayed).toBe(true);
  // Partial payments of the rest, through the normal invoice payment route.
  for (const [amt, k] of [[200000, randomUUID()], [270000, randomUUID()]] as const) {
    const p = await call('POST', `/v1/invoices/${st.invoice_id}/payment`, { amount: amt, method: 'mobile_money' }, a.token, { 'idempotency-key': k });
    expect(p.statusCode, p.body).toBe(200);
  }
  const g = await ledger(a.tenantId, daily);
  expect(g['2180']).toBe(0);                    // the deposit liability is gone
  expect(g['1100']).toBe(0);                    // the invoice is fully settled
  expect(g['4000'] ?? g['4500']).toBe(-770000);  // income = hire + late + damage only
});

it('hourly hire: a deposit larger than the charge is refunded; deposits never count as income', async () => {
  const r = await call('POST', `${H}/contracts`, { asset_id: compressor, customer_id: customer, basis: 'elapsed_hour', agreed_start: iso('2027-03-10T08:00:00Z'), agreed_end: iso('2027-03-10T17:00:00Z'), request_key: randomUUID() });
  const id = r.json().id;
  await call('POST', `${H}/contracts/${id}/deposit`, { amount: 200000, request_key: randomUUID() });
  await call('POST', `${H}/contracts/${id}/out`, { out_at: iso('2027-03-10T08:10:00Z') });
  await call('POST', `${H}/contracts/${id}/return`, { returned_at: iso('2027-03-10T13:40:00Z') });
  const s = (await call('POST', `${H}/contracts/${id}/settle`, { refund_to: '1001' })).json();
  expect(s.invoice_total).toBe(150000);          // 5 h 30 → 6 h
  expect(s.deposit_applied).toBe(150000); expect(s.deposit_refunded).toBe(50000);
  expect(s.invoice_status).toBe('Paid');
  const g = await ledger(a.tenantId, id);
  expect(g['2180']).toBe(0); expect(g['1010']).toBe(200000); expect(g['1001']).toBe(-50000);
});

it('meter-hour hire is priced from the hour meter, and a meter going backwards is refused', async () => {
  const r = await call('POST', `${H}/contracts`, { asset_id: generator, customer_id: customer, basis: 'meter_hour', agreed_start: iso('2027-03-20T08:00:00Z'), agreed_end: iso('2027-03-21T08:00:00Z'), request_key: randomUUID() });
  const id = r.json().id;
  await call('POST', `${H}/contracts/${id}/deposit`, { amount: 100000, request_key: randomUUID() });
  expect((await call('POST', `${H}/contracts/${id}/out`, {})).statusCode).toBe(400);      // meter reading required
  await call('POST', `${H}/contracts/${id}/out`, { out_at: iso('2027-03-20T08:00:00Z'), out_meter: 1520.4 });
  expect((await call('POST', `${H}/contracts/${id}/return`, { returned_at: iso('2027-03-20T20:00:00Z'), return_meter: 1500 })).statusCode).toBe(400);
  const ret = await call('POST', `${H}/contracts/${id}/return`, { returned_at: iso('2027-03-20T20:00:00Z'), return_meter: 1527.15 });
  expect(ret.json().charges.total).toBe(202500);
});

it('a reserved hire can be cancelled and its deposit comes back in full', async () => {
  const r = await call('POST', `${H}/contracts`, { asset_id: compressor, customer_id: customer, basis: 'elapsed_hour', agreed_start: iso('2027-04-01T08:00:00Z'), agreed_end: iso('2027-04-01T12:00:00Z'), request_key: randomUUID() });
  const id = r.json().id;
  await call('POST', `${H}/contracts/${id}/deposit`, { amount: 200000, request_key: randomUUID() });
  const c = await call('POST', `${H}/contracts/${id}/cancel`, { reason: 'FIXTURE job postponed' });
  expect(c.statusCode, c.body).toBe(200); expect(c.json().deposit_refunded).toBe(200000);
  expect(await ledger(a.tenantId, id)).toEqual({ '1010': 0, '2180': 0 });
  // The cancelled booking no longer blocks the slot.
  expect((await call('POST', `${H}/contracts`, { asset_id: compressor, customer_id: customer, basis: 'elapsed_hour', agreed_start: iso('2027-04-01T08:00:00Z'), agreed_end: iso('2027-04-01T12:00:00Z'), request_key: randomUUID() })).statusCode).toBe(201);
});

it('history is append-only and other workspaces see nothing', async () => {
  let threw = false;
  try { await withTenant(a.tenantId, trx => sql`update gereji_hire_events set amount = 0 where tenant_id = ${a.tenantId}`.execute(trx)); } catch { threw = true; }
  expect(threw).toBe(true);
  expect((await call('GET', `${H}/contracts/${daily}`, undefined, b.token)).statusCode).toBe(404);
  expect((await call('GET', `${H}/contracts`, undefined, b.token)).json().contracts).toEqual([]);
  expect((await call('POST', `${H}/contracts/${daily}/damage`, { description: 'FIXTURE x', amount: 1, decision: 'charge' }, b.token)).statusCode).toBe(404);
});
