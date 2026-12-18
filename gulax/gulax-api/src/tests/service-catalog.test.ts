import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { buildGulaxApi } from '../index.js';
import { db, pool, withTenant } from '../db/client.js';
import { BUILT_IN_INDUSTRIES } from '../lib/industry-templates.js';
import { INDUSTRY_SERVICE_SEEDS, getStarterServicesForIndustry } from '../lib/industry-services.js';

describe('Multi-Industry Service Catalog seeds', () => {
  it('provides non-empty priced services for every built-in industry', () => {
    for (const ind of Object.values(BUILT_IN_INDUSTRIES)) {
      const seeds = INDUSTRY_SERVICE_SEEDS[ind.industry_key];
      expect(seeds.length, `${ind.industry_key} should have starter services`).toBeGreaterThanOrEqual(4);
      const codes = new Set<string>();
      for (const s of seeds) {
        expect(s.service_code.length).toBeGreaterThan(2);
        expect(codes.has(s.service_code)).toBe(false);
        codes.add(s.service_code);
        expect(s.default_price).toBeGreaterThan(0);
        expect(s.cost_price).toBeGreaterThanOrEqual(0);
        expect(['labour', 'sublet', 'other']).toContain(s.line_type);
      }
    }
  });

  it('covers Love Your Car TZ automotive service categories in the cars pack', () => {
    const cars = INDUSTRY_SERVICE_SEEDS.cars;
    const cats = new Set(cars.map((s) => s.category));
    expect(cats).toEqual(
      new Set([
        'Servicing & Maintenance',
        'Diagnostics & Troubleshooting',
        'Suspension, Brakes & Alignment',
        'Body Work & Repairs',
        'Painting & Custom Upgrades',
        'Detailing, Tint & Wash',
        'Car Audio & Electronics',
      ]),
    );
  });

  it('adds the missing kinds of work without repeating a code', () => {
    for (const ind of Object.values(BUILT_IN_INDUSTRIES)) {
      const all = getStarterServicesForIndustry(ind.industry_key);
      expect(new Set(all.map((s) => s.service_code)).size, ind.industry_key).toBe(all.length);
      expect(all.every((s) => s.default_price > 0 && s.cost_price < s.default_price), ind.industry_key).toBe(true);
    }
    const ac = getStarterServicesForIndustry('ac').map((s) => s.service_code);
    expect(ac).toEqual(expect.arrayContaining(['AC-INS-SPL', 'AC-INS-MOVE', 'AC-CALL']));
  });

  it('generates prefixed starter services for custom tenant industries', () => {
    const droneSeeds = getStarterServicesForIndustry('commercial_drones');
    expect(droneSeeds.length).toBeGreaterThanOrEqual(4);
    expect(droneSeeds[0].service_code.startsWith('COMMERCI-')).toBe(true);
  });
});

const DB_AVAILABLE = await pool
  .query('SELECT 1')
  .then(() => true)
  .catch(() => false);

describe.skipIf(!DB_AVAILABLE)('Service Catalog API & RLS Integration', () => {
  let app: Awaited<ReturnType<typeof buildGulaxApi>>;
  const tenantA = crypto.randomUUID();
  const tenantB = crypto.randomUUID();
  const ownerA = crypto.randomUUID();
  const juniorA = crypto.randomUUID();
  const ownerB = crypto.randomUUID();
  let createdId = '';

  beforeAll(async () => {
    app = await buildGulaxApi({
      resolveIdentity: async (token) => {
        const [, sub, tid] = token.split(':');
        if (!sub || !tid) return { ok: false, status: 401, error: 'Bad token' };
        const role = sub === juniorA ? 'JUNIOR' : 'OWNER';
        return {
          ok: true,
          identity: {
            sub,
            tenant_id: tid,
            role,
            email: `${sub}@test.local`,
            name: 'Test User',
            scopes: null,
          },
        };
      },
    });
    await app.ready();

    await sql`
      INSERT INTO tenants (id, name, slug, country) VALUES
        (${tenantA}::uuid, 'SVC Test A', ${'svc-a-' + tenantA.slice(0, 8)}, 'TZ'),
        (${tenantB}::uuid, 'SVC Test B', ${'svc-b-' + tenantB.slice(0, 8)}, 'TZ')
    `.execute(db);

    await withTenant(tenantA, async (trx) => {
      await sql`
        INSERT INTO gulax_workspace_industries (tenant_id, industry_key, display_name, is_default, is_enabled)
        VALUES (${tenantA}::uuid, 'cars', 'Cars & Light Vehicles', true, true)
      `.execute(trx);
    });
  });

  afterAll(async () => {
    await app?.close();
    await withTenant(tenantA, (trx) => sql`DELETE FROM gulax_service_catalog WHERE tenant_id = ${tenantA}::uuid`.execute(trx));
    await withTenant(tenantB, (trx) => sql`DELETE FROM gulax_service_catalog WHERE tenant_id = ${tenantB}::uuid`.execute(trx));
    await sql`DELETE FROM tenants WHERE id IN (${tenantA}::uuid, ${tenantB}::uuid)`.execute(db);
  }, 60000);

  it('auto-seeds LYC automotive services on first GET and lets managers create & price services', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/gulax/services',
      headers: { authorization: `Bearer test:${ownerA}:${tenantA}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.services.length).toBeGreaterThanOrEqual(20);
    expect(body.services.some((s: any) => s.service_code === 'CAR-DET-TINT')).toBe(true);

    // Junior tech cannot create services
    const denied = await app.inject({
      method: 'POST',
      url: '/v1/gulax/services',
      headers: { authorization: `Bearer test:${juniorA}:${tenantA}` },
      payload: {
        industry_key: 'cars',
        category: 'Detailing, Tint & Wash',
        name: 'Unauthorized Detail',
        default_price: 50000,
      },
    });
    expect(denied.statusCode).toBe(403);

    // Manager creates custom service in custom industry
    const created = await app.inject({
      method: 'POST',
      url: '/v1/gulax/services',
      headers: { authorization: `Bearer test:${ownerA}:${tenantA}` },
      payload: {
        industry_key: 'marine',
        service_code: 'MAR-CUSTOM-01',
        category: 'Hull & Survey',
        name: 'Custom Dive Hull Scrub',
        default_price: 310000,
        cost_price: 120000,
        estimated_hours: 3,
      },
    });
    expect(created.statusCode).toBe(201);
    createdId = created.json().service.id;
    expect(created.json().service.default_price).toBe(310000);
  });

  it('enforces tenant isolation and supports price updates + multi-industry bulk seeding', async () => {
    // Tenant B cannot update Tenant A's service
    const cross = await app.inject({
      method: 'PATCH',
      url: `/v1/gulax/services/${createdId}`,
      headers: { authorization: `Bearer test:${ownerB}:${tenantB}` },
      payload: { default_price: 1 },
    });
    expect(cross.statusCode).toBe(404);

    // Tenant A updates price
    const updated = await app.inject({
      method: 'PATCH',
      url: `/v1/gulax/services/${createdId}`,
      headers: { authorization: `Bearer test:${ownerA}:${tenantA}` },
      payload: { default_price: 345000, is_active: true },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().service.default_price).toBe(345000);

    // Bulk seed all 13 industries for Tenant A
    const seeded = await app.inject({
      method: 'POST',
      url: '/v1/gulax/services/seed',
      headers: { authorization: `Bearer test:${ownerA}:${tenantA}` },
      payload: { scope: 'all' },
    });
    expect(seeded.statusCode).toBe(200);
    expect(seeded.json().industries_seeded.length).toBeGreaterThanOrEqual(13);
  });
});
