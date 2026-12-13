import { beforeAll, afterAll, it, expect } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Journey K: authorised sharing with historical-ownership privacy, contractor access, audit
// exports, restricted roles and cross-tenant isolation. Disposable tenants, "FIXTURE" records.

let a: TestTenant, b: TestTenant;
let manager: { userId: string; token: string }, junior: { userId: string; token: string };
let firstOwner: string, secondOwner: string, vehicle: string, asset: string, oldJob: string, newJob: string;
const G = '/v1/gereji';
const call = async (method: any, url: string, payload?: any, token = a.token) =>
  (await getApp()).inject({ method, url, headers: authHeaders(token), ...(payload !== undefined ? { payload } : {}) });
const anon = async (method: any, url: string, payload?: any) => (await getApp()).inject({ method, url, ...(payload !== undefined ? { payload } : {}) });

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  manager = await a.addUser('MANAGER'); junior = await a.addUser('JUNIOR');
  for (const t of [a, b]) await withTenant(t.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gereji: true }, company: { currency: 'TZS' } }) as any }).execute();
    await GLService.seedChartOfAccounts(trx, t.tenantId);
  });
  await withTenant(a.tenantId, async trx => {
    firstOwner = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE First Owner Plc', phone: '+255700000111' } as any).returning('id').executeTakeFirstOrThrow()).id;
    secondOwner = (await trx.insertInto('customers').values({ tenant_id: a.tenantId, name: 'FIXTURE Second Owner Ltd', phone: '+255700000222' } as any).returning('id').executeTakeFirstOrThrow()).id;
  });
  const v = await call('POST', `${G}/vehicles`, { registration: 'T 900 FIX', make: 'Toyota', model: 'Land Cruiser', customer_id: firstOwner });
  vehicle = v.json().id;
  asset = await withTenant(a.tenantId, async trx => (await sql<{ id: string }>`insert into gereji_assets (tenant_id, permanent_code, asset_class, name, meter_type, current_meter, vehicle_record_id, owner_customer_id, custodian_name)
    values (${a.tenantId}, 'FX-LC-1', 'car', 'FIXTURE Land Cruiser', 'km', 80000, ${vehicle}, ${firstOwner}, 'FIXTURE Driver Juma') returning id`.execute(trx)).rows[0].id);
  // Work done for the first owner…
  oldJob = (await call('POST', `${G}/job-cards`, { vehicle_id: vehicle, reported_fault: 'FIXTURE 80,000 km service' })).json().id;
  await call('POST', `${G}/job-cards/${oldJob}/lines`, { type: 'labour', description: 'FIXTURE 80k service', quantity: 1, unit_price: 250000 });
  await withTenant(a.tenantId, trx => sql`update finance_job_cards set received_at = now() - interval '30 days' where id = ${oldJob}`.execute(trx));
  await withTenant(a.tenantId, trx => sql`insert into gereji_asset_history (tenant_id, asset_id, event_type, effective_at, from_value, to_value, actor_name, notes)
    values (${a.tenantId}, ${asset}, 'custody_change', now() - interval '20 days', 'FIXTURE Driver Juma', 'FIXTURE Driver Neema', 'Manager', 'FIXTURE handed over at Kariakoo, call +255700000111')`.execute(trx));
  // …then it's sold to the second owner.
  const sold = await call('PATCH', `${G}/assets/${asset}`, { owner_customer_id: secondOwner, custodian_name: 'FIXTURE Fleet Officer', note: 'FIXTURE sold, logbook transferred' }, manager.token);
  expect(sold.statusCode, sold.body).toBe(200);
  newJob = (await call('POST', `${G}/job-cards`, { vehicle_id: vehicle, reported_fault: 'FIXTURE pre-sale inspection follow-up' })).json().id;
  await call('POST', `${G}/job-cards/${newJob}/lines`, { type: 'labour', description: 'FIXTURE brake pads', quantity: 1, unit_price: 180000 });
}, 180000);

afterAll(async () => {
  for (const t of [a, b]) if (t) {
    // One transaction per table: a failure in one must not abort the rest.
    for (const tbl of ['gereji_share_links', 'gereji_audit_exports', 'finance_industry_work_lines', 'finance_job_cards', 'gereji_assets', 'finance_vehicle_records'])
      await withTenant(t.tenantId, trx => sql`delete from ${sql.table(tbl)} where tenant_id = ${t.tenantId}`.execute(trx)).catch(e => console.log('cleanup', tbl, (e as Error).message));
    await withTenant(t.tenantId, trx => sql`delete from finance_industry_work where tenant_id = ${t.tenantId}`.execute(trx)).catch(() => {});
    await dbPlatform.deleteFrom('customers').where('tenant_id', '=', t.tenantId).execute().catch(() => {});
    await t.cleanup().catch(e => console.log('cleanup:', (e as Error).message, t.tenantId));
  }
}, 180000);

let passportToken: string, passportLink: string;
it('only a manager shares, only within the workspace', async () => {
  const body = { kind: 'passport', target_id: asset, recipient: 'FIXTURE prospective buyer', purpose: 'Pre-purchase check', include_costs: true };
  expect((await call('POST', `${G}/sharing/links`, body, junior.token)).statusCode).toBe(403);
  expect((await call('POST', `${G}/sharing/links`, body, b.token)).statusCode).toBe(404);
  const r = await call('POST', `${G}/sharing/links`, body, manager.token);
  expect(r.statusCode, r.body).toBe(201);
  passportToken = r.json().token; passportLink = r.json().id;
});

it('a shared passport keeps the work history but not who owned or held it before, nor their costs', async () => {
  const r = await anon('GET', `/v1/gereji-share/${passportToken}`);
  expect(r.statusCode, r.body).toBe(200);
  const raw = r.body;
  for (const secret of ['First Owner', '+255700000111', 'Driver Juma', 'Driver Neema', 'Kariakoo', 'Test MANAGER', 'Test TENANT_ADMIN']) expect(raw.includes(secret), secret).toBe(false);
  const p = r.json().passport;
  expect(p.asset.current_owner).toBe('FIXTURE Second Owner Ltd');
  expect(p.privacy).toMatchObject({ owners_before_current_redacted: true, costs_shown: true, staff_names_shown: false });
  const owner = p.history.find((h: any) => h.event === 'owner_change');
  expect(owner.from).toBe('An earlier owner'); expect(owner.to).toBe('FIXTURE Second Owner Ltd');
  const old = p.service.find((s: any) => s.reported === 'FIXTURE 80,000 km service');
  const recent = p.service.find((s: any) => s.reported === 'FIXTURE pre-sale inspection follow-up');
  expect(old.work[0].description).toBe('FIXTURE 80k service'); expect(old.work[0].amount).toBeUndefined(); expect(old.total).toBeUndefined();
  expect(recent.total).toBe(180000);
});

it('with the sharer\'s permission, earlier owners are shown; withdrawn links stop working', async () => {
  const r = await call('POST', `${G}/sharing/links`, { kind: 'passport', target_id: asset, recipient: 'FIXTURE insurer', purpose: 'Claim history review', include_prior_owners: true }, manager.token);
  const full = await anon('GET', `/v1/gereji-share/${r.json().token}`);
  expect(full.body.includes('FIXTURE First Owner Plc')).toBe(true);
  expect(full.json().passport.service[0].total).toBeUndefined();          // costs weren't allowed on this one
  expect((await call('POST', `${G}/sharing/links/${r.json().id}/revoke`, {}, manager.token)).statusCode).toBe(200);
  expect((await anon('GET', `/v1/gereji-share/${r.json().token}`)).statusCode).toBe(410);
  expect((await anon('GET', `/v1/gereji-share/not-a-real-token-at-all-xxxxx`)).statusCode).toBe(404);
  expect((await anon('POST', `/v1/gereji-share/${passportToken}/report`, { summary: 'FIXTURE x', charge: 1, report_key: randomUUID() })).statusCode).toBe(403);
});

it('a contractor sees the vehicle and the work, never the customer, and files a report for approval', async () => {
  expect((await call('POST', `${G}/sharing/links`, { kind: 'contractor_job', target_id: newJob, recipient: 'FIXTURE AutoElec Ltd', purpose: 'Diagnose charging fault', include_costs: true }, manager.token)).statusCode).toBe(400);
  const l = await call('POST', `${G}/sharing/links`, { kind: 'contractor_job', target_id: newJob, recipient: 'FIXTURE AutoElec Ltd', purpose: 'Diagnose and repair charging fault' }, manager.token);
  const tok = l.json().token;
  const v = await anon('GET', `/v1/gereji-share/${tok}`);
  expect(v.statusCode).toBe(200);
  expect(v.json().job.vehicle.registration).toBe('T 900 FIX');
  for (const secret of ['Second Owner', 'First Owner', '+255700000222', 'FIXTURE brake pads', '180000']) expect(v.body.includes(secret), secret).toBe(false);
  const key = randomUUID();
  const rep = await anon('POST', `/v1/gereji-share/${tok}/report`, { summary: 'FIXTURE replaced alternator regulator', hours: 2, charge: 120000, invoice_ref: 'FX-AE-55', report_key: key });
  expect(rep.statusCode, rep.body).toBe(201);
  expect((await anon('POST', `/v1/gereji-share/${tok}/report`, { summary: 'FIXTURE replaced alternator regulator', hours: 2, charge: 120000, report_key: key })).json().replayed).toBe(true);
  const line = await withTenant(a.tenantId, async trx => (await sql<any>`select approved, rate::float8 as rate, description from finance_industry_work_lines where id = ${rep.json().line_id}`.execute(trx)).rows[0]);
  expect(line).toMatchObject({ approved: false, rate: 120000 });
  expect(line.description).toMatch(/^Contractor \(FIXTURE AutoElec Ltd\)/);
  // The access log shows both views and the report.
  const access = (await call('GET', `${G}/sharing/links/${l.json().id}/access`, undefined, manager.token)).json().access.map((x: any) => x.action);
  expect(access).toEqual(['viewed', 'report']);
});

it('audit exports: a fingerprinted CSV, formula-safe, recorded, managers only', async () => {
  await withTenant(a.tenantId, trx => sql`insert into gereji_asset_history (tenant_id, asset_id, event_type, effective_at, notes) values (${a.tenantId}, ${asset}, 'inspection', now(), '=HYPERLINK("http://x")')`.execute(trx));
  expect((await call('GET', `${G}/sharing/audit-export?kind=asset_history&id=${asset}`, undefined, junior.token)).statusCode).toBe(403);
  const r = await call('GET', `${G}/sharing/audit-export?kind=asset_history&id=${asset}`, undefined, manager.token);
  expect(r.statusCode).toBe(200);
  expect(r.headers['content-type']).toMatch(/text\/csv/);
  expect(r.headers['x-content-sha256']).toBe(createHash('sha256').update(r.body).digest('hex'));
  expect(r.body.split('\r\n')[0]).toBe('effective_at,event_type,from_value,to_value,actor_name,notes,evidence_ref,created_at');
  expect(r.body).toContain(`"'=HYPERLINK(""http://x"")"`);
  const rec = await withTenant(a.tenantId, async trx => (await sql<any>`select kind, row_count, sha256 from gereji_audit_exports where tenant_id = ${a.tenantId}`.execute(trx)).rows);
  expect(rec).toHaveLength(1); expect(rec[0].sha256).toBe(r.headers['x-content-sha256']);
  expect((await call('GET', `${G}/sharing/audit-export?kind=share_access&id=${passportLink}`, undefined, manager.token)).statusCode).toBe(200);
  expect((await call('GET', `${G}/sharing/audit-export?kind=asset_history&id=${asset}`, undefined, b.token)).statusCode).toBe(404);
});

it('a customer job-report link shows the steps, notes and proof list, prices only when allowed, and is read-only', async () => {
  // The step workflow lives in the job card's inspection JSON (gereji-web job card "This step").
  const wf = {
    checks: { received: { handover: '2026-12-12T08:00:00.000Z' }, diagnosing: { approved: '2026-12-12T09:00:00.000Z' } },
    parts_on_order: false,
    notes: [{ id: 'n1', stage: 'diagnosing', text: 'FIXTURE customer keeps old pads', at: '2026-12-12T09:05:00.000Z' }],
    evidence: [{ id: randomUUID(), file: `${randomUUID()}.jpg`, name: 'pads.jpg', kind: 'photo', mime: 'image/jpeg', size: 1000, stage: 'diagnosing', target: 'scan', at: '2026-12-12T09:02:00.000Z' }],
  };
  expect((await call('PATCH', `${G}/job-cards/${newJob}`, { inspection: { workflow: wf } }, manager.token)).statusCode).toBe(200);

  expect((await call('POST', `${G}/sharing/links`, { kind: 'job_report', target_id: newJob, recipient: 'FIXTURE Customer', purpose: 'Job done', include_prior_owners: true }, manager.token)).statusCode).toBe(400);
  const noPrices = await call('POST', `${G}/sharing/links`, { kind: 'job_report', target_id: newJob, recipient: 'FIXTURE Customer', purpose: 'Progress update' }, manager.token);
  expect(noPrices.statusCode, noPrices.body).toBe(201);
  const v = await anon('GET', `/v1/gereji-share/${noPrices.json().token}`);
  expect(v.statusCode, v.body).toBe(200);
  const rep = v.json().report;
  expect(v.json().kind).toBe('job_report');
  expect(rep.job_id).toBe(newJob);
  expect(rep.costs_shown).toBe(false);
  expect(rep.total).toBeUndefined();
  expect(rep.items[0].description).toBe('FIXTURE brake pads');
  expect(rep.items[0].unit_price).toBeUndefined();
  expect(rep.workflow.checks.diagnosing.approved).toBe('2026-12-12T09:00:00.000Z');
  expect(rep.workflow.notes[0].text).toBe('FIXTURE customer keeps old pads');
  expect(rep.workflow.evidence).toHaveLength(1);
  // Read-only: a customer link can't file a contractor report.
  expect((await anon('POST', `/v1/gereji-share/${noPrices.json().token}/report`, { summary: 'FIXTURE x', charge: 1, report_key: randomUUID() })).statusCode).toBe(403);

  const withPrices = await call('POST', `${G}/sharing/links`, { kind: 'job_report', target_id: newJob, recipient: 'FIXTURE Customer', purpose: 'Invoice attached', include_costs: true }, manager.token);
  const p = (await anon('GET', `/v1/gereji-share/${withPrices.json().token}`)).json().report;
  expect(p.costs_shown).toBe(true);
  expect(p.items[0].unit_price).toBe(180000);
  // The contractor test above added its own charge to this job: the total is every line, priced.
  expect(p.total).toBe(p.items.reduce((t: number, i: any) => t + i.total, 0));
  expect(p.items.every((i: any) => typeof i.unit_price === 'number')).toBe(true);
});
