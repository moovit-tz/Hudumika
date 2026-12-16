import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { dbPlatform, withTenant } from '../db/client.js';
import { createTestTenant, registerGulaxBusiness, getApp, authHeaders, type TestTenant } from './helpers.js';

// Platform staff's Gulax page: totals, the workspace list and changing a kind of business.
let platform: TestTenant, shop: TestTenant;
const P = '/v1/gulax/platform-admin';
const call = async (method: any, url: string, payload?: any, t: TestTenant = platform) =>
  (await getApp()).inject({ method, url, headers: authHeaders(t.token), ...(payload !== undefined ? { payload } : {}) });

beforeAll(async () => {
  platform = await createTestTenant('SUPER_ADMIN');
  shop = await createTestTenant();
  await withTenant(shop.tenantId, trx => trx.insertInto('tenant_settings').values({ tenant_id: shop.tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true } }) as any }).execute());
  await registerGulaxBusiness(shop.tenantId, 'parts');
}, 120000);
afterAll(async () => {
  await dbPlatform.deleteFrom('staff_audit_log').where('actor_user_id', '=', platform.userId).execute().catch(() => {});
  await shop?.cleanup(); await platform?.cleanup();
}, 120000);

it('refuses everyone but platform staff', async () => {
  for (const url of [`${P}/metrics`, `${P}/workspaces`]) expect((await call('GET', url, undefined, shop)).statusCode).toBe(403);
  expect((await call('PUT', `${P}/workspaces/${shop.tenantId}/business`, { business_type: 'finance', reason: 'FIXTURE reason' }, shop)).statusCode).toBe(403);
});

it('returns totals and finds a workspace by name and kind', async () => {
  const m = await call('GET', `${P}/metrics?days=30`);
  expect(m.statusCode).toBe(200);
  for (const v of Object.values(m.json().metrics)) expect(typeof v).toBe('number');
  expect(m.json().types.parts).toBeGreaterThan(0);
  const { slug } = await dbPlatform.selectFrom('tenants').select('slug').where('id', '=', shop.tenantId).executeTakeFirstOrThrow();
  expect((await call('GET', `${P}/workspaces?q=${slug}&type=parts`)).json().workspaces.map((w: any) => w.id)).toEqual([shop.tenantId]);
  expect((await call('GET', `${P}/workspaces?q=${slug}&type=finance`)).json().total).toBe(0);
});

it('changes the kind of business with a reason, and records who did it', async () => {
  const url = `${P}/workspaces/${shop.tenantId}/business`;
  expect((await call('PUT', url, { business_type: 'garage' })).statusCode).toBe(400);
  expect((await call('PUT', `${P}/workspaces/${randomUUID()}/business`, { business_type: 'garage', reason: 'FIXTURE reason' })).statusCode).toBe(404);
  expect((await call('PUT', url, { business_type: 'garage', reason: 'FIXTURE they run a workshop' })).statusCode).toBe(200);
  expect((await call('GET', '/v1/gulax/me', undefined, shop)).json().business.type).toBe('garage');
  const log = await dbPlatform.selectFrom('staff_audit_log').selectAll().where('target_id', '=', shop.tenantId).where('action', '=', 'gulax.business_type.changed').execute();
  expect(log).toHaveLength(1);
  expect(log[0].detail as any).toMatchObject({ from: 'parts', to: 'garage' });
});
