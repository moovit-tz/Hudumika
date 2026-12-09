/**
 * §8 data control plane, through the real routes, with disposable tenants.
 *
 *   - roles: analyst, publisher, steward, investigator hold different, non-overlapping powers
 *   - consent: only the workspace itself opts in; non-participants never reach a commercial cell
 *   - governance: a commercial definition is refused until a steward clears its fields
 *   - lifecycle: propose → rights (2nd person) → define → check → submit → publish (2nd person) → v2
 *   - buyers: exactly the purchased version, payment-gated activation, expiry blocks, summary detail
 *   - suppression holds in what buyers receive, after filtering
 *   - investigations: purpose + case, masked by default, unmask permission, logged, no impersonation,
 *     identifiable export needs another person’s approval, revocation stops downloads
 *
 * Store orders are placed through the real store API in disposable seller tenants (this month, a
 * user-assigned country code and channel names unique to this run). Field-catalogue decisions this test makes are
 * restored afterwards; test staff are revoked; test sellers opt out again and test products are revoked.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { ensureStaffRoleTemplates } from '../services/staff-access.service.js';
import { syncFieldInventory } from '../services/data-products/governance.js';
import { lineageOf, SOURCES } from '../services/data-products/sources.js';
import { DATA_SHARING_CONSENT_VERSION } from '../routes/data-products.routes.js';
import { getApp, createTestTenant, authHeaders, type TestTenant } from './helpers.js';

type App = Awaited<ReturnType<typeof getApp>>;
let app: App;
const tag = crypto.randomUUID().slice(0, 6);
// tenants.country is an ISO code: use a user-assigned one (never a real country), reset afterwards.
const USER_ASSIGNED = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(c => `X${c}`).concat([...'MNOPQRSTUVWXYZ'].map(c => `Q${c}`));
const COUNTRY = USER_ASSIGNED[crypto.randomInt(USER_ASSIGNED.length)];
const NOW = new Date();
const FROM = `${NOW.toISOString().slice(0, 7)}-01`;
const TO = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
const CH = { web: `web-${tag}`, shop: `shop-${tag}`, phone: `phone-${tag}` };
const U: Record<string, { userId: string; token: string }> = {};
let P: TestTenant; const W: TestTenant[] = []; let NP: TestTenant; let B1: TestTenant; let B2: TestTenant;
const slug: Record<string, string> = {};
let restoreFields: any[] = [];
const productIds: string[] = [];

const get = (who: string, url: string) => app.inject({ method: 'GET', url, headers: authHeaders(U[who].token) });
const send = (who: string, method: 'POST' | 'PUT', url: string, payload: unknown = {}) => app.inject({ method, url, headers: authHeaders(U[who].token), payload: payload as any });
const ok = <T = any>(r: { statusCode: number; body: string; json: () => any }, code = 200): T => { expect(r.statusCode, r.body).toBe(code); return r.json(); };
const status = (r: { statusCode: number }) => r.statusCode;

async function addStaff(who: string, role: string) {
  const u = await P.addUser('MANAGER'); U[who] = u;
  const email = (await dbPlatform.selectFrom('users').select('email').where('id', '=', u.userId).executeTakeFirstOrThrow()).email;
  ok(await send('sa', 'POST', '/v1/staff/staff', { email }));
  ok(await send('sa', 'POST', `/v1/staff/staff/${u.userId}/roles`, { role_key: role, reason: 'data products test' }));
}
const productOf: Record<string, string> = {};
/** Real store orders through the store API (it raises the sales invoice and posts to the ledger — disposable tenants only). */
async function orders(t: TestTenant, channel: string, lines: number) {
  if (!productOf[t.tenantId]) {
    await withTenant(t.tenantId, async trx => {
      await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gereji: true }, company: { currency: 'TZS' } }) as any }).execute();
      await GLService.seedChartOfAccounts(trx, t.tenantId);
    });
    const p = await app.inject({ method: 'POST', url: '/v1/gereji/store/products', headers: authHeaders(t.token),
      payload: { name: 'FIXTURE brake pad set', code: `FX-${crypto.randomUUID().slice(0, 8)}`, sale_price: 50000, purchase_price: 30000, unit: 'each', status: 'active', opening_stock: 1000 } });
    productOf[t.tenantId] = ok(p, 201).id;
  }
  const r = await app.inject({ method: 'POST', url: '/v1/gereji/store/orders', headers: authHeaders(t.token), payload: {
    request_key: crypto.randomUUID(), source: channel, customer_name: 'Amina Juma', customer_email: 'amina.juma@example.invalid', customer_phone: '+255700000001',
    items: Array.from({ length: lines }, () => ({ product_id: productOf[t.tenantId], quantity: 1 })) } });
  ok(r, 201);
}
const optIn = async (t: TestTenant, v: 'opted_in' | 'opted_out' = 'opted_in') =>
  ok(await app.inject({ method: 'PUT', url: '/v1/data-sharing', headers: authHeaders(t.token), payload: { commercial: v, consent_version: DATA_SHARING_CONSENT_VERSION } }));

describe('data control plane and data products', () => {
  beforeAll(async () => {
    app = await getApp();
    await ensureStaffRoleTemplates();
    P = await createTestTenant('TENANT_ADMIN');
    for (let i = 0; i < 4; i++) W.push(await createTestTenant('TENANT_ADMIN'));
    NP = await createTestTenant('TENANT_ADMIN'); B1 = await createTestTenant('TENANT_ADMIN'); B2 = await createTestTenant('TENANT_ADMIN');
    for (const t of [...W, NP]) await sql`update tenants set country = ${COUNTRY} where id = ${t.tenantId}`.execute(dbPlatform);
    for (const [k, t] of Object.entries({ B1, B2 })) slug[k] = (await sql<any>`select slug from tenants where id = ${t.tenantId}`.execute(dbPlatform)).rows[0].slug;

    const sa = await P.addUser('MANAGER'); U.sa = sa;
    await dbPlatform.insertInto('staff_members').values({ user_id: sa.userId }).execute();
    const saRole = await dbPlatform.selectFrom('staff_roles').select('id').where('key', '=', 'superadmin').executeTakeFirstOrThrow();
    await dbPlatform.insertInto('staff_role_grants').values({ user_id: sa.userId, role_id: saRole.id, reason: 'test bootstrap' }).execute();
    await addStaff('analyst', 'platform_analyst');
    await addStaff('publisher', 'commercial_publisher');
    await addStaff('steward', 'data_steward');
    await addStaff('investigator', 'support_investigator');
    // The investigator's customer scope: W[0] only.
    ok(await send('sa', 'PUT', `/v1/staff/customers/${W[0].tenantId}/ownership`, { owner_user_id: U.investigator.userId, reason: 'test setup' }));

    // Fixtures: web 4 sellers × 4 lines, shop 3 sellers × 4 lines, phone 2 sellers; the non-participant sells a lot.
    for (const t of W) await orders(t, CH.web, 4);
    for (const t of W.slice(0, 3)) await orders(t, CH.shop, 4);
    for (const t of W.slice(0, 2)) await orders(t, CH.phone, 3);
    await orders(NP, CH.web, 10);

    await syncFieldInventory();
    const src = SOURCES.parts_demand;
    const fields = lineageOf(src, src.measures.map(m => m.key), src.dimensions.map(d => d.key));
    restoreFields = (await sql<any>`select * from data_field_catalog where (source_table || '.' || column_name) = any(${fields})`.execute(dbPlatform)).rows;
  }, 240_000);

  afterAll(async () => {
    for (const f of restoreFields) await sql`update data_field_catalog set classification = ${f.classification}, authorized_uses = ${f.authorized_uses}, commercial_eligible = ${f.commercial_eligible},
      export_eligible = ${f.export_eligible}, reviewed_by = ${f.reviewed_by}, reviewed_at = ${f.reviewed_at} where id = ${f.id}`.execute(dbPlatform);
    for (const id of productIds) await send('steward', 'POST', `/v1/staff/data/products/${id}/revoke`, { note: 'Test product cleanup' }).catch(() => null);
    for (const t of W) await optIn(t, 'opted_out').catch(() => null);
    await sql`update tenants set country = null where id = any(${[...W, NP].map(t => t.tenantId)}::uuid[])`.execute(dbPlatform).catch(() => null);
    await sql`update staff_members set status = 'revoked' where user_id = any(${Object.values(U).map(u => u.userId)}::uuid[])`.execute(dbPlatform).catch(() => null);
  }, 120_000);

  it('keeps monitoring, investigation and commercial powers apart', async () => {
    const me = (who: string) => get(who, '/v1/staff/data/me').then(r => ok(r).permissions.sort());
    expect(await me('analyst')).toEqual(['data.define', 'data.monitor']);
    expect(await me('publisher')).toEqual(['data.define', 'data.entitle', 'data.publish']);
    expect(await me('steward')).toEqual(['data.approve', 'data.govern']);
    expect(await me('investigator')).toEqual(['data.export_identifiable', 'data.investigate', 'data.unmask']);
    expect(status(await get('publisher', '/v1/staff/data/monitor'))).toBe(403);
    expect(status(await get('investigator', '/v1/staff/data/monitor'))).toBe(403);
    expect(status(await send('analyst', 'POST', '/v1/staff/data/investigations', { tenant_id: W[0].tenantId, purpose: 'Looking at something for a reason', case_ref: 'C-1', subjects: ['orders'] }))).toBe(403);
    expect(status(await send('steward', 'POST', '/v1/staff/data/products', {}))).toBe(403);
    expect(status(await send('publisher', 'PUT', '/v1/staff/data/policy', {}))).toBe(403);
  });

  it('monitors activity with definitions, filters and coverage', async () => {
    const m = ok(await get('analyst', `/v1/staff/data/monitor?from=${FROM}&to=${TO}&country=${COUNTRY}`));
    const orders = m.metrics.find((x: any) => x.key === 'store_orders');
    expect(orders.value).toBe(4 + 3 + 2 + 1);
    expect(orders.filters_applied).toEqual(['period', 'country']);
    expect(orders.definition).toMatch(/any status/);
    for (const x of m.metrics) for (const k of ['definition', 'unit', 'source', 'coverage', 'filters_applied']) expect(x, `${x.key}.${k}`).toHaveProperty(k);
    expect(m.tenants.map((t: any) => t.id).sort()).toEqual([...W, NP].map(t => t.tenantId).sort());
    const one = ok(await get('analyst', `/v1/staff/data/monitor?from=${FROM}&to=${TO}&tenant=${W[0].tenantId}`));
    expect(one.metrics.find((x: any) => x.key === 'store_orders').value).toBe(3);
  });

  it('lets only the workspace opt itself in', async () => {
    const mgr = await W[0].addUser('MANAGER');
    expect(status(await app.inject({ method: 'PUT', url: '/v1/data-sharing', headers: authHeaders(mgr.token), payload: { commercial: 'opted_in', consent_version: DATA_SHARING_CONSENT_VERSION } }))).toBe(403);
    expect(status(await app.inject({ method: 'PUT', url: '/v1/data-sharing', headers: authHeaders(W[0].token), payload: { commercial: 'opted_in', consent_version: 'old' } }))).toBe(400);
    for (const t of W) await optIn(t);
    const view = ok(await app.inject({ method: 'GET', url: '/v1/data-sharing', headers: authHeaders(W[0].token) }));
    expect(view.participation.commercial).toBe('opted_in');
    // Recording contract terms never opts anyone in.
    ok(await send('steward', 'PUT', `/v1/staff/data/participation/${NP.tenantId}/terms`, { contract_ref: 'MSA-1', excluded_sources: [], restricted_rights: [] }));
    const np = (await sql<any>`select commercial from data_participation where tenant_id = ${NP.tenantId}`.execute(dbPlatform)).rows[0];
    expect(np).toBeUndefined();
    expect(status(await send('steward', 'PUT', `/v1/staff/data/participation/${NP.tenantId}/terms`, { restricted_rights: ['insurance_portfolio'] }))).toBe(400);
  });

  let defV1: any; let product: any;
  const defBody = (over: any = {}) => ({ def_key: `parts-${tag}`, name: 'Parts demand test', source: 'parts_demand', purpose: 'commercial', measures: ['order_lines', 'sold_qty', 'sales_value_usd'],
    dimensions: ['country', 'channel'], grain: 'month', period_from: FROM, period_to: TO, filters: { country: [COUNTRY] }, ...over });

  it('refuses a commercial definition until a steward clears its fields', async () => {
    const r = await send('analyst', 'POST', '/v1/staff/data/definitions', defBody());
    expect(r.statusCode, r.body).toBe(409);
    expect(r.json().error).toMatch(/not cleared for commercial use/);
    const fields = ok(await get('steward', '/v1/staff/data/fields?source=parts_demand')).fields;
    expect(fields.length).toBe(restoreFields.length);
    // A personal field can never be made commercial.
    const personal = ok(await get('steward', '/v1/staff/data/fields?table=gereji_store_orders&q=customer_phone')).fields[0];
    expect(personal.classification).toBe('personal');
    expect(status(await send('steward', 'PUT', `/v1/staff/data/fields/${personal.id}`, { classification: 'personal', authorized_uses: ['commercial'], commercial_eligible: true }))).toBe(400);
    ok(await send('steward', 'PUT', '/v1/staff/data/fields', { ids: fields.map((f: any) => f.id), patch: { classification: 'internal', authorized_uses: ['operations', 'monitoring', 'commercial'], commercial_eligible: true } }));
    defV1 = ok(await send('analyst', 'POST', '/v1/staff/data/definitions', defBody()), 201).definition;
    expect(defV1.lineage).toContain('gereji_store_order_items.quantity');
  });

  it('computes commercial cells from consenting sellers only, with suppression intact', async () => {
    const prev = ok(await send('analyst', 'POST', '/v1/staff/data/definitions/preview', defBody()));
    const by = Object.fromEntries(prev.rows.map((c: any) => [c.dims.channel, c]));
    expect(by[CH.web].suppressed).toBe(false);
    expect(by[CH.web].values.sold_qty).toBe(16);           // the non-participant's 10 units are not there
    expect(by.other.suppressed).toBe('cohort');             // phone: 2 sellers, coarsened and blanked
    expect(by[CH.shop].suppressed).toBe('complementary');   // otherwise recoverable from the country total
    expect(prev.cohort.excluded_no_consent).toBeGreaterThanOrEqual(1);
    // Asking only for the blanked cell returns it blank.
    const f = ok(await send('analyst', 'POST', '/v1/staff/data/definitions/preview', defBody({ filters: { country: [COUNTRY], channel: [CH.shop] } })));
    expect(f.rows).toHaveLength(1);
    expect(f.rows[0].values.sold_qty).toBeNull();
    // Operational analytics see everyone (still aggregated), under their own permission.
    const op = ok(await send('analyst', 'POST', '/v1/staff/data/definitions/preview', defBody({ purpose: 'operational' })));
    expect(op.rows.find((c: any) => c.dims.channel === CH.web).values.sold_qty).toBe(16 + 10);
  });

  it('runs a product through review with two people, then a second version', async () => {
    product = ok(await send('publisher', 'POST', '/v1/staff/data/products', {
      product_key: `parts-index-${tag}`, name: `Parts index ${tag}`, source: 'parts_demand', audience: 'Parts distributors planning stock', question: 'What sells, by channel and country?',
      methodology: 'Monthly cells from store order lines of consenting sellers.', limitations: 'Store sales only; suppressed small cells.', permitted_use: 'Internal planning only; no resale.',
      refresh_cadence: 'Monthly', price_usd: 250 }), 201).product;
    productIds.push(product.id);
    const pid = product.id;
    expect(status(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/define`, { definition_id: defV1.id }))).toBe(409); // rights first
    expect(status(await send('steward', 'POST', `/v1/staff/data/products/${pid}/approve-rights`, { basis: 'Sellers opted in under data-sharing-2026-12; aggregate only.' }))).toBe(200);
    ok(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/define`, { definition_id: defV1.id }));
    const checked = ok(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/check`));
    expect(checked.checks.pass, JSON.stringify(checked.checks.checks)).toBe(true);
    ok(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/submit`, {}));
    expect(status(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/review`, { decision: 'publish', note: 'Self-approval' }))).toBe(403);
    const v1 = ok(await send('steward', 'POST', `/v1/staff/data/products/${pid}/review`, { decision: 'publish', note: 'Checks pass' })).version;
    expect(v1.version).toBe(1);

    const defV2 = ok(await send('publisher', 'POST', '/v1/staff/data/definitions', defBody({ measures: ['order_lines', 'sold_qty'] })), 201).definition;
    expect(defV2.version).toBe(2);
    ok(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/define`, { definition_id: defV2.id }));
    expect(ok(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/check`)).checks.pass).toBe(true);
    ok(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/submit`, {}));
    expect(ok(await send('steward', 'POST', `/v1/staff/data/products/${pid}/review`, { decision: 'publish', note: 'Second version: fewer measures' })).version.version).toBe(2);
    const detail = ok(await get('publisher', `/v1/staff/data/products/${pid}`));
    expect(detail.versions.map((v: any) => [v.version, v.status])).toEqual([[2, 'published'], [1, 'superseded']]);
    expect(detail.events.map((e: any) => e.action)).toEqual(['proposed', 'rights_approved', 'defined', 'checks_passed', 'submitted', 'published', 'defined', 'checks_passed', 'submitted', 'published']);
  });

  it('gives buyers exactly what they bought, when paid, until it expires', async () => {
    const pid = product.id, key = product.product_key;
    U.b1 = { userId: B1.userId, token: B1.token }; U.b2 = { userId: B2.userId, token: B2.token };
    // Only the current version is on sale.
    expect(status(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/entitlements`, { buyer_workspace: slug.B1, version: 1, complimentary_reason: 'Pilot partner evaluation' }))).toBe(409);
    expect(status(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/entitlements`, { buyer_workspace: slug.B1, price_usd: 0 }))).toBe(409); // free needs a reason
    const e1 = ok(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/entitlements`, { buyer_workspace: slug.B1, price_usd: 0, complimentary_reason: 'Pilot partner evaluation', months: 1 }), 201).entitlement;
    const e2 = ok(await send('publisher', 'POST', `/v1/staff/data/products/${pid}/entitlements`, { buyer_workspace: slug.B2, detail: 'summary' }), 201).entitlement;
    expect(e1.status).toBe('active');
    expect(e2.status).toBe('pending_payment');
    const inv = (await sql<any>`select * from subscription_invoices where id = ${e2.invoice_id}`.execute(dbPlatform)).rows[0];
    expect([inv.kind, inv.status, Number(inv.amount), inv.currency]).toEqual(['data_product', 'due', 250, 'USD']);

    const data = (who: string, v: number, q = '') => get(who, `/v1/data-products/${key}/data?version=${v}${q}`);
    const got = ok(await data('b1', 2));
    expect(got.version).toBe(2);
    expect(got.columns.map((c: any) => c.key)).toEqual(['order_lines', 'sold_qty']);
    expect(got.rows.find((c: any) => c.dims.channel === CH.shop).values.sold_qty).toBeNull();   // suppression survives delivery
    expect(status(await data('b1', 1))).toBe(403);                                               // not the version bought
    expect((await data('b2', 2)).json().error).toMatch(/invoice is paid/);
    // The buyer pays through billing (settlement simulated here as the gateway would record it).
    await sql`update subscription_invoices set status = 'paid', paid_at = now() where id = ${inv.id}`.execute(dbPlatform);
    const paid = ok(await data('b2', 2, '&channel=dashboard'));
    expect(paid.detail).toBe('summary');
    const csv = await data('b2', 2, '&format=csv');
    expect(csv.statusCode).toBe(200);
    expect(csv.body.split('\n')[0]).toBe('period,country,channel,order_lines,sold_qty,contributors,records,suppressed');
    expect(csv.body).toContain(`${CH.shop},suppressed,suppressed`);
    // Catalogue shows it with methodology and a sample; another workspace sees no entitlement.
    const cat = ok(await get('b1', '/v1/data-products'));
    const listed = cat.products.find((p: any) => p.product_key === key);
    expect(listed.version).toBe(2);
    expect(listed.sample.every((r: any) => !r.suppressed)).toBe(true);
    expect(cat.entitlements.map((e: any) => e.id)).toEqual([e1.id]);
    // Expiry blocks further access; usage was metered per channel.
    await sql`update data_entitlements set starts_at = now() - interval '2 months', expires_at = now() - interval '1 minute' where id = ${e1.id}`.execute(dbPlatform);
    expect((await data('b1', 2)).json().error).toMatch(/expired/);
    const usage = (await sql<any>`select channel, count(*)::int n from data_usage where product_id = ${pid} group by 1 order by 1`.execute(dbPlatform)).rows;
    expect(usage).toEqual([{ channel: 'api', n: 1 }, { channel: 'dashboard', n: 1 }, { channel: 'download', n: 1 }]);
    // Revoking the entitlement stops access at once.
    ok(await send('publisher', 'POST', `/v1/staff/data/entitlements/${e2.id}/revoke`, { reason: 'Breach of permitted use' }));
    expect((await data('b2', 2)).json().error).toMatch(/revoked/);
  });

  it('runs purpose-bound, masked, logged investigations without impersonation', async () => {
    const sessionsBefore = (await sql<any>`select count(*)::int n from staff_access_sessions where staff_user_id = ${U.investigator.userId}`.execute(dbPlatform).catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n;
    expect(status(await send('investigator', 'POST', '/v1/staff/data/investigations', { tenant_id: W[0].tenantId, purpose: 'short', case_ref: 'C-9', subjects: ['orders'] }))).toBe(400);
    expect(status(await send('investigator', 'POST', '/v1/staff/data/investigations', { tenant_id: W[1].tenantId, purpose: 'Customer reports a duplicated order charge', case_ref: 'CASE-77', subjects: ['orders'] }))).toBe(404);
    const inv = ok(await send('investigator', 'POST', '/v1/staff/data/investigations', { tenant_id: W[0].tenantId, purpose: 'Customer reports a duplicated order charge', case_ref: 'CASE-77', subjects: ['orders'] }), 201).investigation;
    const masked = ok(await get('investigator', `/v1/staff/data/investigations/${inv.id}/records?subject=orders`));
    expect(masked.rows.length).toBe(3);
    expect(masked.masked_fields).toEqual(expect.arrayContaining(['customer_name', 'customer_email', 'customer_phone']));
    expect(masked.rows[0].customer_email).toBe('a•••@example.invalid');
    expect(masked.rows[0].customer_phone).not.toContain('700000');
    const open = ok(await get('investigator', `/v1/staff/data/investigations/${inv.id}/records?subject=orders&unmask=1`));
    expect(open.rows[0].customer_phone).toBe('+255700000001');
    expect(status(await get('investigator', `/v1/staff/data/investigations/${inv.id}/records?subject=customers`))).toBe(403);
    const log = ok(await get('investigator', `/v1/staff/data/investigations/${inv.id}`)).log;
    expect(log.map((l: any) => l.unmasked_fields.length > 0)).toEqual([false, true]);
    const audit = (await sql<any>`select action, purpose from staff_audit_log where actor_user_id = ${U.investigator.userId} and action like 'data.investigation.%' order by created_at`.execute(dbPlatform)).rows;
    expect(audit.map(a => a.action)).toEqual(['data.investigation.open', 'data.investigation.read', 'data.investigation.read_unmasked']);
    expect(audit[1].purpose).toBe('CASE-77: Customer reports a duplicated order charge');

    // Identifiable export: someone else approves; downloads are logged; revocation stops them.
    const ex = ok(await send('investigator', 'POST', `/v1/staff/data/investigations/${inv.id}/exports`, { subject: 'orders', unmask: false, justification: 'Evidence pack for the disputed charge on CASE-77' }), 201).export;
    expect(ex.status).toBe('pending_approval');
    expect((await get('investigator', `/v1/staff/data/exports/${ex.id}/download`)).json().error).toMatch(/pending approval/);
    ok(await send('steward', 'POST', `/v1/staff/data/exports/${ex.id}/decide`, { decision: 'approve', note: 'Matches the case' }));
    const dl = ok(await get('investigator', `/v1/staff/data/exports/${ex.id}/download`));
    expect(dl.rows).toHaveLength(3);
    expect(dl.rows[0].customer_email).toContain('•');
    ok(await send('steward', 'POST', `/v1/staff/data/exports/${ex.id}/revoke`, { reason: 'Case closed' }));
    expect(status(await get('investigator', `/v1/staff/data/exports/${ex.id}/download`))).toBe(409);
    expect(ok(await get('steward', `/v1/staff/data/exports/${ex.id}`)).access).toHaveLength(1);
    const sessionsAfter = (await sql<any>`select count(*)::int n from staff_access_sessions where staff_user_id = ${U.investigator.userId}`.execute(dbPlatform).catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n;
    expect(sessionsAfter).toBe(sessionsBefore);
  });

  it('drops a seller who withdraws consent from the next computation', async () => {
    await optIn(W[3], 'opted_out');
    // Country total (one cell, so no complementary suppression): web 3×4 + shop 3×4 + phone 2×3; W[3]'s 4 are gone.
    const prev = ok(await send('analyst', 'POST', '/v1/staff/data/definitions/preview', defBody({ dimensions: ['country'] })));
    expect(prev.rows).toHaveLength(1);
    expect(prev.rows[0].values.sold_qty).toBe(12 + 12 + 6);
    await optIn(W[3]);
    const back = ok(await send('analyst', 'POST', '/v1/staff/data/definitions/preview', defBody({ dimensions: ['country'] })));
    expect(back.rows[0].values.sold_qty).toBe(16 + 12 + 6);
  });
});
