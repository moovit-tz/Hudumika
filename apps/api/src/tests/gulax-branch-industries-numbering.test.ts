import { afterAll, beforeAll, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { dbPlatform, withTenant } from '../db/client.js';
import { sql } from 'kysely';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

const T: Record<string, TestTenant> = {};
const call = async (who: string, method: any, path: string, payload?: any) => {
  const r = await (await getApp()).inject({ method, url: `/v1/gulax/${path}`, headers: authHeaders(T[who].token), ...(payload !== undefined ? { payload } : {}) });
  return { status: r.statusCode, body: r.json() };
};
const branch = { a: randomUUID(), b: randomUUID() } as Record<string, string>;

beforeAll(async () => {
  for (const k of ['a', 'b', 'insurer', 'shop']) {
    T[k] = await createTestTenant();
    await withTenant(T[k].tenantId, trx => trx.insertInto('tenant_settings').values({ tenant_id: T[k].tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true } }) as any }).execute());
  }
  await withTenant(T.shop.tenantId, trx => GLService.seedChartOfAccounts(trx, T.shop.tenantId));
  for (const k of ['a', 'b']) await withTenant(T[k].tenantId, async trx => {
    await sql`insert into locations (id, tenant_id, code, name, type, city, country) values (${branch[k]}::uuid, ${T[k].tenantId}::uuid, 'ZZ', 'ZZ branch', 'WAREHOUSE', 'Dar es Salaam', 'Tanzania')`.execute(trx);
    await sql`insert into gulax_workspace_industries (tenant_id, industry_key, display_name, is_enabled) values (${T[k].tenantId}::uuid, 'cars', 'Cars', true), (${T[k].tenantId}::uuid, 'marine', 'Marine', true), (${T[k].tenantId}::uuid, 'aviation', 'Aviation', false)`.execute(trx);
  });
});
afterAll(async () => { for (const t of Object.values(T)) await t?.cleanup(); });

it('keeps a branch to the industries its garage has switched on', async () => {
  expect((await call('a', 'PUT', `branches/${branch.a}/industries`, { industries: ['cars'] })).status).toBe(200);
  expect((await call('a', 'GET', 'branches/industries')).body.industries[branch.a]).toEqual(['cars']);
  expect((await call('a', 'PUT', `branches/${branch.a}/industries`, { industries: ['aviation'] })).status).toBeGreaterThanOrEqual(400);
  expect((await call('a', 'GET', 'branches/industries')).body.industries[branch.a]).toEqual(['cars']);
});

it('does not let one garage see or change another garage\'s branch', async () => {
  expect((await call('b', 'PUT', `branches/${branch.a}/industries`, { industries: ['cars'] })).status).toBe(404);
  expect((await call('b', 'GET', 'branches/industries')).body.industries[branch.a]).toBeUndefined();
});

it('lets a second business buy from the same insurer', async () => {
  const ok = async (who: string, method: string, path: string, body?: any) => { const r = await call(who, method, path, body); expect(r.status, `${path} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
  await ok('insurer', 'POST', 'business', { business_type: 'insurance' });
  await ok('insurer', 'PUT', 'insurance-market/provider', { display_name: 'ZZ Cover', kind: 'insurer', licence_ref: 'ZZ-1', jurisdictions: ['TZ'] });
  await sql`update gulax_ins_providers set verification_status = 'verified' where provider_tenant_id = ${T.insurer.tenantId}::uuid`.execute(dbPlatform);
  await ok('insurer', 'POST', 'insurance-market/provider/publish', { publish: true });
  // shop_stock: one of the three cover lines the database used to refuse (migration 1049).
  const { product } = await ok('insurer', 'POST', 'insurance-market/products', { product_key: 'zz-stock', name: 'ZZ stock', line: 'shop_stock', cover_type: 'comprehensive', currency: 'TZS', asset_classes: ['inventory'],
    max_sum_insured: 1e8, base_rate_pct: 1, required_documents: [], terms_text: 'ZZ test terms, long enough to pass.' });
  await ok('insurer', 'POST', `insurance-market/products/${product.id}/publish`, {});
  const numbers: string[] = [];
  for (const who of ['a', 'b']) {
    const start = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const { request } = await ok(who, 'POST', 'insurance-market/requests', { application_mode: 'direct_business', asset_class: 'inventory', asset_description: 'ZZ stock', sum_insured: 1e6, currency: 'TZS', cover_start: start, request_key: randomUUID() });
    await ok(who, 'POST', `insurance-market/requests/${request.id}/submit`, { consent: { text_version: 'gulax-insurance-consent-2026-12', customer_agreed: true }, insurers: [{ product_id: product.id }] });
    const seen = await ok('insurer', 'GET', `insurance-market/requests/${request.id}`);
    await ok('insurer', 'POST', `insurance-market/shares/${seen.shares[0].id}/quotes`, {});
    const q = (await ok(who, 'GET', `insurance-market/requests/${request.id}`)).quotes[0];
    const { binding } = await ok(who, 'POST', `insurance-market/quotes/${q.id}/accept`, { version: q.version, customer_confirmed: true, collector: 'insurer', request_key: randomUUID() });
    numbers.push(binding.binding_number);
  }
  expect(numbers).toEqual(['IB-00001', 'IB-00002']);
});

it('lists a parts seller\'s own sales as its invoices and counts undated payments as income', async () => {
  expect((await call('shop', 'POST', 'business', { business_type: 'parts' })).status).toBe(200);
  const product = await call('shop', 'POST', 'store/products', { name: 'ZZ filter', sale_price: 5000, track_inventory: false, status: 'active' });
  expect(product.status).toBe(201);
  const sale = await call('shop', 'POST', 'store/orders', { request_key: 'zz-sale-0001', customer_name: 'ZZ buyer', payment_method: 'cash', items: [{ product_id: (product.body.product ?? product.body).id, quantity: 2 }] });
  expect(sale.status).toBeLessThan(300);
  const order = sale.body.order ?? sale.body;
  // No payment_date, as the counter sends it.
  expect((await call('shop', 'POST', `store/orders/${order.id}/payments`, { amount: 10000, method: 'cash', request_key: 'zz-pay-00001' })).status).toBeLessThan(300);
  const list = (await call('shop', 'GET', 'invoices')).body.invoices;
  expect(list).toHaveLength(1);
  expect(list[0].customer_name).toBe('ZZ buyer');
  const paid = (await dbPlatform.selectFrom('invoice_payments').select(sql<number>`coalesce(sum(amount), 0)::float8`.as('s')).where('tenant_id', '=', T.shop.tenantId).executeTakeFirstOrThrow()).s;
  expect(paid).toBeGreaterThan(0);
  const series = (await call('shop', 'GET', 'overview?days=7')).body.series as { revenue: number }[];
  expect(series.reduce((s, d) => s + d.revenue, 0)).toBe(paid);
});
