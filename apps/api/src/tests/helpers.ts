// Shared setup for the HR integration tests: a real Fastify app (every
// plugin and route actually registered, via registerApp()), a real
// throwaway tenant + user in the real dev database, and a real signed JWT
// — driven through server.inject() rather than mocks, matching how every
// P0 fix in this module was verified by hand during the audit that
// produced this suite.
import { sql } from 'kysely';
import { loginEmail } from '../lib/login-email.js';
import { randomUUID } from 'crypto';
import { server, registerApp } from '../index.js';
import { dbPlatform } from '../db/client.js';
import type { UserRole } from '@hudumika/types';

export async function getApp() {
  await registerApp();
  return server;
}

export interface TestTenant {
  tenantId: string;
  userId: string;
  token: string;
  /** Mints another user in the same tenant with a different role — for
   *  testing "this role should be refused" without standing up a whole
   *  second tenant. */
  addUser(role: UserRole | 'OWNER' | 'SELLER' | 'LENDER' | 'INSURER' | 'TECHNICIAN' | 'MECHANIC'): Promise<{ userId: string; token: string }>;
  cleanup(): Promise<void>;
}

/**
 * Deletes a test workspace and everything it owns. Many tables reference tenants or users without
 * ON DELETE CASCADE, so each table that blocks the delete has its rows for this workspace removed
 * first. Only a workspace made by createTestTenant can be deleted, and only its own rows are.
 */
export async function deleteTestTenant(tenantId: string): Promise<void> {
  const t = await dbPlatform.selectFrom('tenants').select('slug').where('id', '=', tenantId).executeTakeFirst();
  if (!t) return;
  if (!/^hr-test-[0-9a-f]{8}$/.test(t.slug)) throw new Error('Not a test workspace');
  // Each delete commits by itself. One transaction for all of it locks thousands of tables, and a
  // workspace with many rows then runs Postgres out of lock space.
  const clear = async (what: string, where: ReturnType<typeof sql>, depth = 0): Promise<void> => {
    const blockers: string[] = [];
    for (let i = 0; i < 60; i++) {
      try { await sql`delete from ${sql.table(what)} where ${where}`.execute(dbPlatform); return; }
      catch (e: any) {
        blockers.push(String(e?.constraint));
        if (e?.code !== '23503' || !e.table || e.table === what || depth > 8) throw e;
        const cols = (await sql<{ c: string }>`select a.attname as c from pg_attribute a where a.attrelid = ${e.table}::regclass and a.attnum > 0 and not a.attisdropped
          and (a.attname = 'tenant_id' or a.attnum in (select k.conkey[1] from pg_constraint k where k.contype = 'f' and k.conrelid = a.attrelid and k.confrelid = 'tenants'::regclass))`.execute(dbPlatform)).rows;
        const owner = cols.map(x => sql`${sql.ref(x.c)} = ${tenantId}::uuid`);
        if (!owner.length) throw e;
        await clear(e.table, sql`(${sql.join(owner, sql` or `)})`, depth + 1);
      }
    }
    throw new Error(`Could not clear ${what}: ${blockers.slice(-3).join('; ')}`);
  };
  await clear('users', sql`tenant_id = ${tenantId}::uuid`);
  await clear('tenants', sql`id = ${tenantId}::uuid`);
}

/** A fresh tenant (plan 'starter', which already grants 'nexushr' — see
 *  migration 060/170) with one admin user, ready to call any HR route
 *  against. Tenant deletion cascades to every row this test created. */
export async function createTestTenant(role: UserRole = 'TENANT_ADMIN'): Promise<TestTenant> {
  await getApp();
  const suffix = randomUUID().slice(0, 8);
  const tenant = await dbPlatform.insertInto('tenants').values({
    slug: `hr-test-${suffix}`,
    name: `HR Test Tenant ${suffix}`,
    plan: 'starter',
  }).returningAll().executeTakeFirstOrThrow();

  async function addUser(userRole: UserRole | 'OWNER' | 'SELLER' | 'LENDER' | 'INSURER' | 'TECHNICIAN' | 'MECHANIC') {
    const user = await dbPlatform.insertInto('users').values({
      tenant_id: tenant.id,
      email: `${userRole.toLowerCase()}-${randomUUID().slice(0, 8)}@hr-test.invalid`,
      password_hash: 'not-a-real-hash-tests-sign-jwts-directly',
      role: userRole as any,
      name: `Test ${userRole}`,
    }).returningAll().executeTakeFirstOrThrow();
    const now = Math.floor(Date.now() / 1000);
    const token = server.jwt.sign({
      sub: user.id, tenant_id: tenant.id, role: userRole as any, email: loginEmail(user), name: user.name,
      iat: now, exp: now + 3600,
    });
    return { userId: user.id, token };
  }

  const primary = await addUser(role);

  return {
    tenantId: tenant.id,
    userId: primary.userId,
    token: primary.token,
    addUser,
    cleanup: () => deleteTestTenant(tenant.id),
  };
}

/**
 * Subscribes a test tenant to a real standalone commercial product (SEAL,
 * ClearOS, etc.) the same way a paying tenant actually gets access —
 * migrations 685/688 unbundled both from every base plan's free grant
 * (`package_features`) into priced standalone products, backfilling only
 * tenants that existed at migration time with a grandfathered
 * `tenant_product_subscriptions` row. A brand-new test tenant created
 * after those migrations gets neither the free grant nor the backfill, so
 * `plan: 'enterprise'` alone (the pre-685/688 assumption some fixtures
 * still make) no longer unlocks either app — this is that real purchase
 * path, not a weakened gate. `packageCode` defaults to the live `-addon`
 * carrier (`seal-addon`/`clearos-addon`); pass an explicit code only to
 * exercise a different tier.
 */
export async function grantStandaloneProduct(tenantId: string, productKey: 'seal' | 'clearos', packageCode?: string) {
  const product = await dbPlatform.selectFrom('commercial_products').select('id')
    .where('product_key', '=', productKey).executeTakeFirstOrThrow();
  await dbPlatform.insertInto('tenant_product_subscriptions').values({
    tenant_id: tenantId,
    commercial_product_id: product.id,
    package_code: packageCode ?? `${productKey}-addon`,
    status: 'active',
    started_at: new Date(),
  }).onConflict(oc => oc.columns(['tenant_id', 'commercial_product_id']).doUpdateSet({ status: 'active' })).execute();
}

export function authHeaders(token: string) {
  // inject infers JSON for object payloads; bodyless DELETE must omit it.
  return { authorization: `Bearer ${token}` };
}

/**
 * Two requests with one Idempotency-Key, sent together. The first runs; the other gets the same answer,
 * or 409 "still being processed" if it arrives before the first is done (middleware/idempotency.ts).
 * Either way, sending it again afterwards must replay the first answer. Returns that answer.
 */
export async function sendTwiceTogether<R extends { statusCode: number; body: string; headers: Record<string, unknown> }>(send: () => Promise<R>): Promise<R> {
  const both = await Promise.all([send(), send()]);
  const ok = both.filter(r => r.statusCode >= 200 && r.statusCode < 300);
  const rest = both.filter(r => !ok.includes(r));
  if (!ok.length || rest.some(r => r.statusCode !== 409)) throw new Error(`Expected one success and at most one 409, got ${both.map(r => `${r.statusCode} ${r.body}`).join(' | ')}`);
  const again = await send();
  if (again.statusCode !== ok[0].statusCode || again.body !== ok[0].body || again.headers['idempotent-replayed'] !== 'true') throw new Error(`The retry was not a replay: ${again.statusCode} ${again.body}`);
  return again;
}

/** Registers a test workspace as one kind of Gulax business (gulax-business.service.ts). */
export async function registerGulaxBusiness(tenantId: string, type: 'garage' | 'parts' | 'dealer' | 'finance' | 'insurance') {
  await dbPlatform.insertInto('gulax_business_profiles' as any).values({ tenant_id: tenantId, business_type: type } as any)
    .onConflict(oc => oc.column('tenant_id' as any).doUpdateSet({ business_type: type } as any)).execute();
}
