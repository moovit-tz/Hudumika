import { beforeAll, afterAll, it, expect } from 'vitest';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

// Gereji supplier portal (migration 960). FIXTURES: disposable tenants, a "FIXTURE" supplier.

let a: TestTenant, b: TestTenant;
let supplier: string, token: string, listing: string;
const app = () => getApp();
const call = async (method: any, url: string, payload?: any, t = a, tok?: string) =>
  (await app()).inject({ method, url, headers: authHeaders(tok ?? t.token), ...(payload !== undefined ? { payload } : {}) });
const anon = async (method: any, url: string, payload?: any) => (await app()).inject({ method, url, ...(payload !== undefined ? { payload } : {}) });
const P = '/v1/gereji/supplier-portal';
const L = '/v1/gereji-supplier-link';

beforeAll(async () => {
  a = await createTestTenant(); b = await createTestTenant();
  for (const t of [a, b]) await withTenant(t.tenantId, trx => trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gereji: true } }) as any }).execute());
}, 120000);

afterAll(async () => {
  // Listing history is append-only; it goes with its listing (and the listing with its supplier) through the FK cascade.
  if (a) await withTenant(a.tenantId, trx => sql`delete from suppliers where tenant_id = ${a.tenantId}`.execute(trx));
  if (a) await a.cleanup(); if (b) await b.cleanup();
}, 120000);

it('staff add a supplier and issue a link; only the hash is stored', async () => {
  const s = await call('POST', `${P}/suppliers`, { name: 'FIXTURE Spares Ltd', email: 'fixture-spares@example.com', currency: 'TZS' });
  expect(s.statusCode, s.body).toBe(201); supplier = s.json().id;
  const l = await call('POST', `${P}/suppliers/${supplier}/link`, { days: 7 });
  expect(l.statusCode, l.body).toBe(201);
  token = l.json().token; expect(l.json().path).toBe(`/supplier/${token}`);
  const stored = await withTenant(a.tenantId, trx => trx.selectFrom('gereji_supplier_portal_links').select(['token_hash', 'created_by']).where('tenant_id', '=', a.tenantId).execute());
  expect(stored.length).toBe(1); expect(stored[0].token_hash).not.toBe(token);
  expect(stored[0].created_by).toBe(a.userId);                         // who issued it is recorded
  const list = (await call('GET', `${P}/suppliers`)).json();
  expect(list.find((x: any) => x.id === supplier).active_link).toBeTruthy();
});

it('the supplier keeps a price list through the link, and every change is in the history', async () => {
  const v = await anon('GET', `${L}/${token}`);
  expect(v.statusCode, v.body).toBe(200);
  expect(v.json().supplier.name).toBe('FIXTURE Spares Ltd'); expect(v.json().listings).toEqual([]);
  const c = await anon('POST', `${L}/${token}/listings`, { name: 'FIXTURE brake pads', part_number: 'FX-BP-1', brand: 'FIXTURE', unit_price: 45000, available_qty: 12, lead_time_days: 2 });
  expect(c.statusCode, c.body).toBe(201); listing = c.json().id;
  expect(c.json().currency).toBe('TZS');
  expect((await anon('POST', `${L}/${token}/listings`, { name: 'FIXTURE dup', part_number: 'fx-bp-1', unit_price: 1 })).statusCode).toBe(409);
  const u = await anon('PATCH', `${L}/${token}/listings/${listing}`, { unit_price: 47500 });
  expect(u.statusCode, u.body).toBe(200); expect(u.json().unit_price).toBe(47500);
  const staff = (await call('GET', `${P}/listings?supplier_id=${supplier}`)).json();
  expect(staff.length).toBe(1); expect(staff[0].supplier_name).toBe('FIXTURE Spares Ltd');
  const h = (await call('GET', `${P}/listings/${listing}/history`)).json();
  expect(h.map((x: any) => x.action)).toEqual(['updated', 'created']);
  expect(h[0].changes.unit_price).toEqual([45000, 47500]); expect(h[0].via).toBe('supplier_link');
  await expect_rejects(withTenant(a.tenantId, trx => sql`update gereji_supplier_listing_history set via = 'staff' where tenant_id = ${a.tenantId}`.execute(trx)));
});

it('staff can hide a listing but cannot edit the supplier\'s price', async () => {
  expect((await call('PATCH', `${P}/listings/${listing}`, { unit_price: 1 })).statusCode).toBe(400);
  const off = await call('PATCH', `${P}/listings/${listing}`, { is_active: false });
  expect(off.statusCode, off.body).toBe(200); expect(off.json().is_active).toBe(false);
  expect((await call('GET', `${P}/listings?supplier_id=${supplier}`)).json().length).toBe(0);
});

it('keeps other workspaces out and honours revocation', async () => {
  expect((await call('GET', `${P}/listings/${listing}/history`, undefined, b)).json()).toEqual([]);
  expect((await call('POST', `${P}/suppliers/${supplier}/link`, {}, b)).statusCode).toBe(404);
  expect((await call('PATCH', `${P}/listings/${listing}`, { is_active: true }, b)).statusCode).toBe(404);
  // Re-issuing replaces the old link.
  const again = await call('POST', `${P}/suppliers/${supplier}/link`, {});
  expect(again.statusCode).toBe(201);
  expect((await anon('GET', `${L}/${token}`)).statusCode).toBe(410);
  const fresh = again.json().token;
  expect((await anon('GET', `${L}/${fresh}`)).statusCode).toBe(200);
  expect((await call('POST', `${P}/suppliers/${supplier}/link/revoke`)).json().revoked).toBe(1);
  expect((await anon('GET', `${L}/${fresh}`)).statusCode).toBe(410);
  expect((await anon('GET', `${L}/not-a-real-token-at-all-xxxxx`)).statusCode).toBe(404);
});

it('only a manager may issue links', async () => {
  const officer = await a.addUser('JUNIOR');
  expect((await call('POST', `${P}/suppliers/${supplier}/link`, {}, a, officer.token)).statusCode).toBe(403);
});

async function expect_rejects(p: Promise<unknown>) { let threw = false; try { await p; } catch { threw = true; } expect(threw).toBe(true); }
