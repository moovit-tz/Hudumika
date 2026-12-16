import { afterAll, beforeAll, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

/**
 * One workspace, one kind of business: a garage or shop is a customer of the finance and insurance
 * marketplaces, never a provider, whatever its users' roles are.
 */
const T: Record<string, TestTenant> = {};
const call = async (who: string, method: any, path: string, payload?: any) => {
  const r = await (await getApp()).inject({ method, url: `/v1/gulax/${path}`, headers: authHeaders(T[who].token), ...(payload !== undefined ? { payload } : {}) });
  return { status: r.statusCode, body: r.json() };
};
const wrongType = (r: { status: number; body: any }) => r.status === 403 && r.body.code === 'WRONG_BUSINESS_TYPE';
const TYPES = ['garage', 'parts', 'dealer', 'finance', 'insurance'];

beforeAll(async () => {
  for (const k of [...TYPES, 'undeclared', 'trading']) {
    T[k] = await createTestTenant();
    await withTenant(T[k].tenantId, trx => trx.insertInto('tenant_settings').values({ tenant_id: T[k].tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true } }) as any }).execute());
  }
  for (const k of TYPES) expect((await call(k, 'POST', 'business', { business_type: k })).status).toBe(200);
  await sql`insert into finance_job_cards (tenant_id, job_number, status) values (${T.trading.tenantId}::uuid, 'ZZ-1', 'open')`.execute(dbPlatform).catch(async () => {
    await sql`insert into sales_invoices (tenant_id, invoice_number, client_name, status, currency, received) values (${T.trading.tenantId}::uuid, 'ZZ-1', 'ZZ', 'Draft', 'TZS', 0)`.execute(dbPlatform);
  });
});
afterAll(async () => { for (const t of Object.values(T)) await t?.cleanup(); });

// [call, who may make it]. Everyone else must be refused for being the wrong kind of business.
const MATRIX: [string, string, any, string[]][] = [
  ['GET', 'job-cards', undefined, ['garage']],
  ['GET', 'yard/board', undefined, ['garage']],
  ['GET', 'store/products', undefined, ['garage', 'parts', 'dealer']],
  ['GET', 'marketplace/listings', undefined, ['garage', 'parts', 'dealer']],
  ['POST', 'insurance/policies', {}, ['insurance']],
  ['GET', 'insurance-market/provider', undefined, ['insurance']],
  ['POST', 'insurance-market/products', {}, ['insurance']],
  ['GET', 'insurance-market/distributors', undefined, ['insurance']],
  [`POST`, `insurance-market/shares/${randomUUID()}/quotes`, {}, ['insurance']],
  ['GET', 'finance-market/provider', undefined, ['dealer', 'finance']],
  ['POST', 'finance-market/products', {}, ['dealer', 'finance']],
  ['POST', `finance-market/shares/${randomUUID()}/offers`, {}, ['dealer', 'finance']],
  ['GET', 'financing', undefined, ['dealer', 'finance']],
  ['POST', 'finance-market/applications', { applicant_type: 'tenant_business' }, ['garage', 'parts', 'dealer']],
  ['POST', 'finance-market/applications', { applicant_type: 'customer' }, ['dealer']],
  ['POST', 'insurance-market/requests', { application_mode: 'direct_business' }, ['garage', 'parts', 'dealer']],
  ['POST', 'insurance-market/requests', { application_mode: 'distributor' }, ['dealer', 'insurance']],
];
it.each(MATRIX)('%s %s %j', async (method, path, body, allowed) => {
  for (const k of TYPES) expect(wrongType(await call(k, method, path, body)), `${k} ${method} ${path}`).toBe(!allowed.includes(k));
});

it('lets every business browse both marketplaces and answer a provider', async () => {
  for (const k of TYPES) {
    expect((await call(k, 'GET', 'finance-market/market/products')).status, k).toBe(200);
    expect((await call(k, 'GET', 'insurance-market/market/products')).status, k).toBe(200);
    expect(wrongType(await call(k, 'POST', `insurance-market/shares/${randomUUID()}/respond`, { answer: 'x' }))).toBe(false);
  }
});

it('treats a workspace that has not chosen as a garage, and lets it choose once', async () => {
  expect((await call('undeclared', 'GET', 'me')).body.business).toEqual({ type: 'garage', declared: false, needs_setup: true });
  expect(wrongType(await call('undeclared', 'GET', 'insurance-market/provider'))).toBe(true);
  expect((await call('undeclared', 'POST', 'business', { business_type: 'insurance' })).status).toBe(200);
  expect((await call('undeclared', 'GET', 'insurance-market/provider')).status).toBe(200);
  expect((await call('undeclared', 'POST', 'business', { business_type: 'garage' })).status).toBe(409);
});

it('refuses to turn a trading garage into an insurer or lender', async () => {
  expect((await call('trading', 'GET', 'me')).body.business).toEqual({ type: 'garage', declared: false, needs_setup: false });
  expect((await call('trading', 'POST', 'business', { business_type: 'insurance' })).status).toBe(409);
  expect(wrongType(await call('trading', 'PUT', 'finance-market/provider', { display_name: 'ZZ', kind: 'bank' }))).toBe(true);
});

it("keeps a customer's login out of the business's books", async () => {
  for (const [type, role] of [['garage', 'CUSTOMER'], ['garage', 'FLEET_REP'], ['finance', 'CUSTOMER'], ['insurance', 'CUSTOMER']]) {
    const { token } = await T[type].addUser(role as any);
    const get = async (method: any, path: string, payload?: any) => (await (await getApp()).inject({ method, url: `/v1/gulax/${path}`, headers: authHeaders(token), ...(payload ? { payload } : {}) })).statusCode;
    expect(await get('GET', 'me')).toBe(200);
    for (const p of ['overview', 'invoices', 'job-cards', 'vehicles', 'team', 'finance-market/applications', 'insurance-market/requests', 'insurance-market/provider']) expect([p, await get('GET', p)]).toEqual([p, 403]);
    expect(await get('POST', 'finance-market/applications', { applicant_type: 'tenant_business' })).toBe(403);
  }
});

it('lets platform staff sign in to a workspace whose top user is an owner', async () => {
  const platform = await createTestTenant('SUPER_ADMIN'), shop = await createTestTenant('OWNER' as any);
  try {
    const as = async (t: TestTenant) => (await getApp()).inject({ method: 'POST', url: '/auth/impersonate', headers: authHeaders(t.token), payload: { tenant_id: shop.tenantId } });
    const r = await as(platform);
    expect(r.statusCode).toBe(200);
    expect(r.json().user.id).toBe(shop.userId);
    expect((await as(shop)).statusCode).toBe(403);
  } finally { await shop.cleanup(); await platform.cleanup(); }
});
