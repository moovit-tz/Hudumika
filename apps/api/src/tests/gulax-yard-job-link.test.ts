import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// A car in for service is placed in the yard and linked to its job card; its parking and a completed
// wash then bill on the job card's invoice, and the yard can't bill the visit a second time.
// Disposable tenant, "FIXTURE" records.

let a: TestTenant;
let customer = '', branch = '', bay = '', lane = '', washSvc = '', vehicle = '', job = '', visitId = '';
const G = '/v1/gulax';
const Y = `${G}/yard`;
const call = async (method: any, url: string, payload?: any) =>
  (await getApp()).inject({ method, url, headers: authHeaders(a.token), ...(payload !== undefined ? { payload } : {}) });

beforeAll(async () => {
  a = await createTestTenant();
  await withTenant(a.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: a.tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true }, company: { currency: 'TZS' } }) as any }).execute();
    await trx.insertInto('tenant_addons').values(['gulax-yard', 'gulax-wash'].map(addon_code => ({ tenant_id: a.tenantId, addon_code, status: 'active' as const }))).execute();
    await GLService.seedChartOfAccounts(trx, a.tenantId);
    customer = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Fleet Ltd', phone: '+255700000077' } as any).returning('id').executeTakeFirstOrThrow()).id;
  });
  const br = await call('POST', `${G}/branches`, { name: 'FIXTURE Yard Branch', city: 'Dar es Salaam' });
  expect(br.statusCode, br.body).toBe(201); branch = br.json().branch.id;
  const sp = await call('POST', `${Y}/spaces`, { branch_id: branch, zone: 'Front', code: 'P01', space_type: 'parking', size_class: 'large' });
  expect(sp.statusCode, sp.body).toBe(201); bay = sp.json().space?.id ?? sp.json().id;
  const ln = await call('POST', `${Y}/spaces`, { branch_id: branch, zone: 'Wash', code: 'W01', space_type: 'wash_lane', size_class: 'large' });
  expect(ln.statusCode, ln.body).toBe(201); lane = ln.json().space?.id ?? ln.json().id;
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const tf = await call('POST', `${Y}/tariffs`, { branch_id: branch, name: 'Standard', grace_minutes: 0, hourly_rate: 2000, overnight_fee: 0, overnight_cutoff: '23:59', lost_ticket_fee: 0, charge_during_service: true, effective_from: yesterday });
  expect(tf.statusCode, tf.body).toBe(201);
  const ws = await call('POST', `${Y}/wash/services`, { branch_id: branch, name: 'FIXTURE Exterior wash', size_class: 'medium', duration_minutes: 30, price: 15000 });
  expect(ws.statusCode, ws.body).toBe(201); washSvc = ws.json().service?.id ?? ws.json().id;
  const v = await call('POST', `${G}/vehicles`, { registration: 'T 777 FXY', make: 'Toyota', model: 'Hilux', customer_id: customer });
  expect(v.statusCode, v.body).toBe(201); vehicle = v.json().id;
  const j = await call('POST', `${G}/job-cards`, { vehicle_id: vehicle, reported_fault: 'FIXTURE service' });
  expect(j.statusCode, j.body).toBe(201); job = j.json().id;
}, 180_000);

afterAll(async () => {
  if (!a) return;
  await withTenant(a.tenantId, async trx => {
    for (const t of ['gulax_wash_bookings', 'gulax_visit_movements', 'gulax_visit_keys', 'gulax_visits', 'gulax_wash_services', 'gulax_parking_tariffs', 'gulax_space_reservations', 'gulax_yard_spaces',
      'finance_industry_work_lines', 'finance_job_cards', 'finance_vehicle_records']) await sql`delete from ${sql.table(t)} where tenant_id = ${a.tenantId}`.execute(trx).catch(e => console.log(`cleanup ${t}:`, (e as Error).message));
  }).catch(() => {});
  await withTenant(a.tenantId, trx => sql`delete from sales_invoice_lines where invoice_id in (select id from sales_invoices where tenant_id = ${a.tenantId})`.execute(trx)).catch(() => {});
  await withTenant(a.tenantId, trx => sql`update sales_invoices set industry_work_id = null where tenant_id = ${a.tenantId}`.execute(trx)).catch(() => {});
  await withTenant(a.tenantId, trx => sql`delete from finance_industry_work where tenant_id = ${a.tenantId}`.execute(trx)).catch(() => {});
  await dbPlatform.deleteFrom('locations' as any).where('tenant_id', '=', a.tenantId).execute().catch(() => {});
  await a.cleanup();
});

it('finds the vehicle\'s open job card for the assign form', async () => {
  const byId = await call('GET', `${Y}/vehicle-context?vehicle_id=${vehicle}`);
  expect(byId.statusCode, byId.body).toBe(200);
  expect(byId.json().open_job_cards.map((j: any) => j.id)).toContain(job);
  const byPlate = await call('GET', `${Y}/vehicle-context?registration=${encodeURIComponent('t777fxy')}`);
  expect(byPlate.json().open_job_cards.map((j: any) => j.id)).toContain(job);
});

it('placing the car with its job card links the visit', async () => {
  const r = await call('POST', `${Y}/assign`, { branch_id: branch, space_id: bay, registration: 'T 777 FXY', vehicle_id: vehicle, job_card_id: job, size_class: 'medium', mode: 'now', request_key: randomUUID() });
  expect(r.statusCode, r.body).toBe(201);
  visitId = r.json().visit.id;
  expect(r.json().visit.job_card_id).toBe(job);
  expect(r.json().visit.customer_id).toBe(customer);
  // Two hours on site, so parking has something to charge.
  await withTenant(a.tenantId, async trx => {
    await sql`update gulax_visit_movements set moved_at = now() - interval '2 hours 10 minutes' where tenant_id = ${a.tenantId} and visit_id = ${visitId}`.execute(trx);
    await sql`update gulax_visits set arrived_at = now() - interval '2 hours 10 minutes' where tenant_id = ${a.tenantId} and id = ${visitId}`.execute(trx);
  });
});

it('the job card sees the visit, and a wash booked for it', async () => {
  const starts = new Date(Date.now() + 3 * 3_600_000); starts.setMinutes(0, 0, 0);
  const bk = await call('POST', `${Y}/wash/bookings`, { branch_id: branch, lane_space_id: lane, service_id: washSvc, starts: starts.toISOString(), registration: 'T 777 FXY', visit_id: visitId, request_key: randomUUID() });
  expect(bk.statusCode, bk.body).toBe(201);
  const id = bk.json().booking.id;
  expect((await call('PATCH', `${Y}/wash/bookings/${id}`, { status: 'in_progress' })).statusCode).toBe(200);
  expect((await call('PATCH', `${Y}/wash/bookings/${id}`, { status: 'completed' })).statusCode).toBe(200);
  const info = await call('GET', `${Y}/job-cards/${job}/visit`);
  expect(info.statusCode, info.body).toBe(200);
  expect(info.json().linked).toBe(true);
  expect(info.json().visit.id).toBe(visitId);
  expect(info.json().parking.total).toBe(6000); // 3 started hours × 2,000
  expect(info.json().due_now).toBe(21000); // parking + the wash
});

it('the job card invoice carries the parking and the wash, and the visit can\'t be billed again', async () => {
  expect((await call('POST', `${G}/job-cards/${job}/lines`, { type: 'labour', description: 'FIXTURE oil service', quantity: 1, unit_price: 50000 })).statusCode).toBe(201);
  const bill = await call('POST', `${G}/job-cards/${job}/bill`, { approve_open_lines: true });
  expect(bill.statusCode, bill.body).toBe(201);
  expect(bill.json().yard_lines).toBe(2);
  const invoiceId = bill.json().invoice.id;
  const lines = await withTenant(a.tenantId, async trx => (await sql<any>`select name, rate::float8 as rate from sales_invoice_lines where invoice_id = ${invoiceId} order by sort_order`.execute(trx)).rows);
  expect(lines.map((l: any) => l.rate).sort((x: number, y: number) => x - y)).toEqual([6000, 15000, 50000]);
  expect(lines.some((l: any) => /^Parking T777FXY|^Parking T 777 FXY/.test(l.name))).toBe(true);
  const v = await withTenant(a.tenantId, async trx => (await sql<any>`select invoice_id from gulax_visits where id = ${visitId}`.execute(trx)).rows[0]);
  expect(v.invoice_id).toBe(invoiceId);
  const settle = await call('POST', `${Y}/visits/${visitId}/settle`, {});
  expect(settle.statusCode, settle.body).toBe(200);
  expect(settle.json().replayed).toBe(true);
  expect(settle.json().invoice_id).toBe(invoiceId);
});

it('a billed visit can\'t be relinked', async () => {
  const r = await call('POST', `${Y}/visits/${visitId}/link-job-card`, { job_card_id: null });
  expect(r.statusCode).toBe(409);
});

it('a job card with nothing on it says so instead of raising an empty invoice', async () => {
  const j = await call('POST', `${G}/job-cards`, { vehicle_id: vehicle, reported_fault: 'FIXTURE nothing done' });
  expect(j.statusCode, j.body).toBe(201);
  const bill = await call('POST', `${G}/job-cards/${j.json().id}/bill`, { approve_open_lines: true });
  expect(bill.statusCode, bill.body).toBe(409);
  expect(bill.json().error ?? bill.json().message).toMatch(/Nothing to invoice/);
});

it('a job card whose only charges are yard parking still invoices them', async () => {
  const v2 = await call('POST', `${G}/vehicles`, { registration: 'T 778 FXY', make: 'Toyota', model: 'Probox', customer_id: customer });
  expect(v2.statusCode, v2.body).toBe(201);
  const j = await call('POST', `${G}/job-cards`, { vehicle_id: v2.json().id, reported_fault: 'FIXTURE parked only' });
  expect(j.statusCode, j.body).toBe(201);
  const sp = await call('POST', `${Y}/spaces`, { branch_id: branch, zone: 'Front', code: 'P02', space_type: 'parking', size_class: 'large' });
  expect(sp.statusCode, sp.body).toBe(201);
  const r = await call('POST', `${Y}/assign`, { branch_id: branch, space_id: sp.json().space?.id ?? sp.json().id, registration: 'T 778 FXY', vehicle_id: v2.json().id, job_card_id: j.json().id, size_class: 'medium', mode: 'now', request_key: randomUUID() });
  expect(r.statusCode, r.body).toBe(201);
  const vid = r.json().visit.id;
  await withTenant(a.tenantId, async trx => {
    await sql`update gulax_visit_movements set moved_at = now() - interval '1 hour 5 minutes' where tenant_id = ${a.tenantId} and visit_id = ${vid}`.execute(trx);
    await sql`update gulax_visits set arrived_at = now() - interval '1 hour 5 minutes' where tenant_id = ${a.tenantId} and id = ${vid}`.execute(trx);
  });
  const bill = await call('POST', `${G}/job-cards/${j.json().id}/bill`, { approve_open_lines: true });
  expect(bill.statusCode, bill.body).toBe(201);
  expect(bill.json().yard_lines).toBe(1);
  const lines = await withTenant(a.tenantId, async trx => (await sql<any>`select rate::float8 as rate from sales_invoice_lines where invoice_id = ${bill.json().invoice.id}`.execute(trx)).rows);
  expect(lines.map((l: any) => l.rate)).toEqual([4000]); // 2 started hours × 2,000
});

it('a job card is invoiced before it can be delivered', async () => {
  const toReady = async (jobId: string) => {
    for (const s of ['diagnosing', 'in_progress', 'quality_check', 'ready']) {
      const r = await call('PATCH', `${G}/job-cards/${jobId}/status`, { status: s });
      expect(r.statusCode, r.body).toBe(200);
    }
  };
  // Nothing on it, not invoiced: refused.
  const empty = await call('POST', `${G}/job-cards`, { vehicle_id: vehicle, reported_fault: 'FIXTURE handover check' });
  expect(empty.statusCode, empty.body).toBe(201);
  await toReady(empty.json().id);
  const refused = await call('PATCH', `${G}/job-cards/${empty.json().id}/status`, { status: 'delivered' });
  expect(refused.statusCode, refused.body).toBe(409);
  expect(refused.json().error ?? refused.json().message).toMatch(/Create the invoice before delivery/);
  // Work added but not invoiced yet: still refused.
  expect((await call('POST', `${G}/job-cards/${empty.json().id}/lines`, { type: 'labour', description: 'FIXTURE check', quantity: 1, unit_price: 10000 })).statusCode).toBe(201);
  expect((await call('PATCH', `${G}/job-cards/${empty.json().id}/status`, { status: 'delivered' })).statusCode).toBe(409);
  // Invoiced: delivered.
  expect((await call('POST', `${G}/job-cards/${empty.json().id}/bill`, { approve_open_lines: true })).statusCode).toBe(201);
  const ok = await call('PATCH', `${G}/job-cards/${empty.json().id}/status`, { status: 'delivered' });
  expect(ok.statusCode, ok.body).toBe(200);
  expect(ok.json().status).toBe('delivered');
});
