import { beforeAll, afterAll, it, expect } from 'vitest';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { TRAService } from '../services/tra.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Journey K, fiscal timeouts: a receipt that got no reply from TRA is "uncertain", never silently
// resent (which would file a second receipt for one sale). The send path itself needs TRA's
// certificates to run, so it isn't exercised here; this covers what happens after it: the refusal
// to resend, and both ways a person resolves it. Disposable tenant, test environment config.

let a: TestTenant;
let junior: { userId: string; token: string };
const inv: string[] = [];
const call = async (method: any, url: string, payload?: any, token = a.token) =>
  (await getApp()).inject({ method, url, headers: authHeaders(token), ...(payload !== undefined ? { payload } : {}) });

beforeAll(async () => {
  a = await createTestTenant(); junior = await a.addUser('JUNIOR');
  await withTenant(a.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: a.tenantId, settings: JSON.stringify({ 'enabled-apps': { finops: true }, company: { currency: 'TZS', country: 'TZ' } }) as any }).execute();
    await sql`insert into tra_vfd_config (tenant_id, tin, reg_id, receipt_code, environment, gc, dc, gross_total) values (${a.tenantId}, '100000000', 'FXREG', 'FXRC', 'test', 41, 3, 1000000)`.execute(trx);
    const cust = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Buyer' } as any).returning('id').executeTakeFirstOrThrow()).id;
    for (const n of ['FX-INV-1', 'FX-INV-2']) {
      const i = (await trx.insertInto('sales_invoices').values({ tenant_id: a.tenantId, invoice_number: n, customer_id: cust, client_address: JSON.stringify([]), currency: 'TZS',
        exchange_rate: 1, status: 'Unpaid', received: 0, version: 1, created_by: a.userId, tra_status: 'uncertain', tra_rctnum: 42, tra_rctvnum: 'FXRC42',
        tra_qr_url: 'https://verify.tra.go.tz/FXRC42' } as any).returning('id').executeTakeFirstOrThrow()).id;
      await trx.insertInto('sales_invoice_lines').values({ invoice_id: i, name: 'FIXTURE service', unit: 'each', rate: 100000, qty: 1, tax_pct: 18, currency: 'TZS', sort_order: 0 } as any).execute();
      inv.push(i);
    }
  });
}, 120000);

afterAll(async () => {
  if (!a) return;
  await withTenant(a.tenantId, async trx => {
    await sql`delete from invoice_activity_log where tenant_id = ${a.tenantId}`.execute(trx).catch(() => {});
    await sql`delete from sales_invoice_lines where invoice_id in (select id from sales_invoices where tenant_id = ${a.tenantId})`.execute(trx);
    await sql`delete from sales_invoices where tenant_id = ${a.tenantId}`.execute(trx);
    await sql`delete from tra_vfd_config where tenant_id = ${a.tenantId}`.execute(trx);
  });
  await dbPlatform.deleteFrom('customers').where('tenant_id', '=', a.tenantId).execute().catch(() => {});
  await a.cleanup();
}, 120000);

it('an uncertain receipt is not resent; the counter does not move', async () => {
  const r = await TRAService.submitInvoice(a.tenantId, inv[0]);
  expect(r.success).toBe(false); expect(r.uncertain).toBe(true);
  expect(r.error).toMatch(/FXRC42.*may already be filed/);
  expect(r.verificationUrl).toBe('https://verify.tra.go.tz/FXRC42');
  const gc = await withTenant(a.tenantId, async trx => Number((await sql<any>`select gc from tra_vfd_config where tenant_id = ${a.tenantId}`.execute(trx)).rows[0].gc));
  expect(gc).toBe(41);
  // Through the submit route too: 409 "uncertain", not a plain failure.
  const viaRoute = await call('POST', `/v1/tra/invoices/${inv[1]}/submit`);
  expect(viaRoute.statusCode, viaRoute.body).toBe(409);
  expect(viaRoute.json()).toMatchObject({ uncertain: true, rctvNum: 'FXRC42', verificationUrl: 'https://verify.tra.go.tz/FXRC42' });
});

it('resolving needs finance rights, a recorded answer, and only applies to an uncertain receipt', async () => {
  expect((await call('POST', `/v1/tra/invoices/${inv[0]}/resolve-uncertain`, { outcome: 'filed', note: 'FIXTURE seen on TRA' }, junior.token)).statusCode).toBe(403);
  expect((await call('POST', `/v1/tra/invoices/${inv[0]}/resolve-uncertain`, { outcome: 'maybe', note: 'x' })).statusCode).toBe(400);
});

it('"TRA has it": submitted under the same receipt, gross total advanced once', async () => {
  const r = await call('POST', `/v1/tra/invoices/${inv[0]}/resolve-uncertain`, { outcome: 'filed', note: 'FIXTURE FXRC42 shows on verify.tra.go.tz' });
  expect(r.statusCode, r.body).toBe(200); expect(r.json().tra_status).toBe('submitted');
  const row = await withTenant(a.tenantId, async trx => (await sql<any>`select tra_status, tra_ack_code, tra_rctvnum from sales_invoices where id = ${inv[0]}`.execute(trx)).rows[0]);
  expect(row).toMatchObject({ tra_status: 'submitted', tra_ack_code: 0, tra_rctvnum: 'FXRC42' });
  const total = await withTenant(a.tenantId, async trx => Number((await sql<any>`select gross_total from tra_vfd_config where tenant_id = ${a.tenantId}`.execute(trx)).rows[0].gross_total));
  expect(total).toBe(1000000 + 118000);
  expect((await call('POST', `/v1/tra/invoices/${inv[0]}/resolve-uncertain`, { outcome: 'filed', note: 'FIXTURE again' })).statusCode).toBe(409);
  // A later submit returns the stored receipt rather than filing again.
  const again = await TRAService.submitInvoice(a.tenantId, inv[0]);
  expect(again.success).toBe(true); expect(again.ackMsg).toBe('Already submitted');
});

it('"TRA doesn\'t have it": back to failed so it can be filed, without reusing the receipt number', async () => {
  const r = await call('POST', `/v1/tra/invoices/${inv[1]}/resolve-uncertain`, { outcome: 'not_filed', note: 'FIXTURE FXRC42 not found on verify.tra.go.tz' });
  expect(r.statusCode, r.body).toBe(200); expect(r.json().tra_status).toBe('failed');
  const row = await withTenant(a.tenantId, async trx => (await sql<any>`select tra_status, tra_ack_msg from sales_invoices where id = ${inv[1]}`.execute(trx)).rows[0]);
  expect(row.tra_status).toBe('failed'); expect(row.tra_ack_msg).toMatch(/not reused/);
});
