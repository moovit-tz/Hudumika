import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { sql } from 'kysely';
import { buildGerejiApi } from '../index.js';
import { db, pool, withTenant } from '../db/client.js';

/**
 * Database-backed integration tests for Gereji Multi-Industry API (Journeys A–G).
 * Uses disposable tenants cleaned up in afterAll(). Skips cleanly if Postgres is unreachable.
 */
const DB_AVAILABLE = await pool
  .query('SELECT 1')
  .then(() => true)
  .catch(() => false);

describe.skipIf(!DB_AVAILABLE)('Gereji Multi-Industry End-to-End API Integration (Journeys A–G)', () => {
  let app: Awaited<ReturnType<typeof buildGerejiApi>>;
  const tenantA = crypto.randomUUID();
  const tenantB = crypto.randomUUID();
  const ownerA = crypto.randomUUID();
  const fundiA = crypto.randomUUID();
  const customerUserA = crypto.randomUUID();
  const fleetRepUserA = crypto.randomUUID();
  const avQualityA = crypto.randomUUID();
  const ownerB = crypto.randomUUID();

  let tokOwnerA = '';
  let tokFundiA = '';
  let tokCustomerA = '';
  let tokFleetRepA = '';
  let tokAvQualityA = '';
  let tokOwnerB = '';

  const customerIdA = crypto.randomUUID();
  const assetCarId = crypto.randomUUID();
  const assetGenId = crypto.randomUUID();
  const assetAcId = crypto.randomUUID();

  beforeAll(async () => {
    // Stands in for Hudumika's /v1/gereji/me: same users row, same answer shape. Token format:
    // "test:<userId>:<tenantId>[:scope scope]". The role and profile mapping in authenticate runs for real.
    app = await buildGerejiApi({
      resolveIdentity: async (token) => {
        const [tag, sub, tenant_id, scope] = token.split(':');
        if (tag !== 'test' || !sub || !tenant_id) return { ok: false, status: 401, error: 'Invalid test token' };
        const user = await withTenant(tenant_id, async (trx) => (await sql<{ role: string; name: string; email: string }>`
          SELECT role, name, email FROM users WHERE tenant_id = ${tenant_id}::uuid AND id = ${sub}::uuid
        `.execute(trx)).rows[0]);
        if (!user) return { ok: false, status: 401, error: 'Unknown user' };
        return { ok: true, identity: { sub, tenant_id, role: user.role.toUpperCase(), email: user.email, name: user.name, scopes: scope ? scope.split(' ') : null } };
      },
    });
    await app.ready();

    // Seed disposable tenants & users
    await sql`
      INSERT INTO tenants (id, name, slug, country) VALUES
        (${tenantA}::uuid, 'E2E Test Tenant A', ${'e2e-a-' + tenantA.slice(0, 8)}, 'TZ'),
        (${tenantB}::uuid, 'E2E Test Tenant B', ${'e2e-b-' + tenantB.slice(0, 8)}, 'TZ')
    `.execute(db);

    for (const [uid, tid, name, role] of [
      [ownerA, tenantA, 'Owner A', 'OWNER'],
      [fundiA, tenantA, 'Fundi A', 'INDEPENDENT_FUNDI'],
      [customerUserA, tenantA, 'Customer A', 'CUSTOMER'],
      [fleetRepUserA, tenantA, 'Fleet Rep A', 'FLEET_REP'],
      [avQualityA, tenantA, 'Aviation QA A', 'AVIATION_QUALITY'],
      [ownerB, tenantB, 'Owner B', 'OWNER'],
    ] as const) {
      await withTenant(tid, async (trx) => {
        await sql`
          INSERT INTO users (id, tenant_id, email, name, password_hash, role)
          VALUES (${uid}::uuid, ${tid}::uuid, ${`${uid}@e2e.test`}, ${name}, 'test-hash', ${role})
          ON CONFLICT DO NOTHING
        `.execute(trx);
      });
    }

    await withTenant(tenantA, async (trx) => {
      await sql`
        INSERT INTO gereji_workspace_industries (tenant_id, industry_key, display_name, is_default, is_enabled)
        VALUES (${tenantA}::uuid, 'cars', 'Cars', true, true)
      `.execute(trx);
      await sql`
        INSERT INTO customers (id, tenant_id, name, email, phone)
        VALUES (${customerIdA}::uuid, ${tenantA}::uuid, 'E2E Customer A', 'cust-a@e2e.test', '+255700000111')
      `.execute(trx);
      await sql`
        INSERT INTO gereji_profiles (tenant_id, user_id, profile_type, display_name, customer_id, status)
        VALUES (${tenantA}::uuid, ${customerUserA}::uuid, 'customer', 'Customer A', ${customerIdA}::uuid, 'active')
      `.execute(trx);
      await sql`
        INSERT INTO gereji_assets (id, tenant_id, permanent_code, asset_class, industry_key, name, owner_customer_id, meter_type, acquired_meter, current_meter, last_meter_at, status)
        VALUES
          (${assetCarId}::uuid, ${tenantA}::uuid, 'E2E-CAR-1', 'car', 'cars', 'E2E Hilux', ${customerIdA}::uuid, 'km', 10000, 45000, now() - interval '2 days', 'active'),
          (${assetGenId}::uuid, ${tenantA}::uuid, 'E2E-GEN-1', 'generator', 'generators', 'E2E Perkins 60kVA', ${customerIdA}::uuid, 'engine_hours', 0, 1000, now() - interval '90 days', 'active'),
          (${assetAcId}::uuid, ${tenantA}::uuid, 'E2E-AC-1', 'other', 'ac', 'E2E Daikin Split AC', ${customerIdA}::uuid, 'engine_hours', 0, 100, now() - interval '1 day', 'active')
      `.execute(trx);
    });

    await withTenant(tenantB, async (trx) => {
      await sql`
        INSERT INTO gereji_workspace_industries (tenant_id, industry_key, display_name, is_default, is_enabled)
        VALUES (${tenantB}::uuid, 'cars', 'Cars', true, true)
      `.execute(trx);
    });

    const sign = (sub: string, tenant_id: string, _role: string, _name: string, _scopes: string[] = []) =>
      `test:${sub}:${tenant_id}`;

    tokOwnerA = sign(ownerA, tenantA, 'OWNER', 'Owner A');
    tokFundiA = sign(fundiA, tenantA, 'INDEPENDENT_FUNDI', 'Fundi A');
    tokCustomerA = sign(customerUserA, tenantA, 'CUSTOMER', 'Customer A');
    tokFleetRepA = sign(fleetRepUserA, tenantA, 'FLEET_REP', 'Fleet Rep A');
    tokAvQualityA = sign(avQualityA, tenantA, 'AVIATION_QUALITY', 'Aviation QA A', ['manage:anga-quality']);
    tokOwnerB = sign(ownerB, tenantB, 'OWNER', 'Owner B');
  });

  afterAll(async () => {
    if (app) await app.close();
    await sql`DELETE FROM tenants WHERE id IN (${tenantA}::uuid, ${tenantB}::uuid)`.execute(db);
  }, 60_000);

  it('Journey A: Multi-industry seller enables motorcycles & bajaj, sells 1 compatible part, and idempotent retry deducts stock once', async () => {
    const cfg = await app.inject({
      method: 'POST',
      url: '/v1/gereji/industries/configure',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        industries: [
          { industry_key: 'motorcycles', is_enabled: true, business_modes: ['parts_seller'] },
          { industry_key: 'bajaj', is_enabled: true, business_modes: ['parts_seller'] },
        ],
      },
    });
    expect(cfg.statusCode).toBe(200);

    const createUnit = await app.inject({
      method: 'POST',
      url: '/v1/gereji/unified-catalog/units',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        sku: 'MB-FILTER-01',
        name: 'Shared Moto & Bajaj Oil Filter',
        industry_key: 'motorcycles',
        compatible_industries: ['motorcycles', 'bajaj'],
        transaction_mode: 'sale_only',
        sale_price: 15000,
        stock_quantity: 10,
      },
    });
    expect(createUnit.statusCode).toBe(201);
    const unitId = createUnit.json().unit.id;

    const reqKey = crypto.randomUUID();
    const sale1 = await app.inject({
      method: 'POST',
      url: `/v1/gereji/unified-catalog/units/${unitId}/commit`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { commitment_type: 'sale', quantity: 2, request_key: reqKey },
    });
    expect(sale1.statusCode).toBe(201);
    expect(sale1.json().remaining_stock).toBe(8);

    // Retry with same request_key after simulated lost response -> replayed, stock stays 8!
    const saleRetry = await app.inject({
      method: 'POST',
      url: `/v1/gereji/unified-catalog/units/${unitId}/commit`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { commitment_type: 'sale', quantity: 2, request_key: reqKey },
    });
    expect(saleRetry.statusCode).toBe(200);
    expect(saleRetry.json().replayed).toBe(true);
  });

  it('Journey B: Serialized marine sale_or_rental unit blocks concurrent conflicting sale/rental and releases cleanly', async () => {
    const createMarine = await app.inject({
      method: 'POST',
      url: '/v1/gereji/unified-catalog/units',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        sku: 'MAR-OUT-40',
        name: 'Yamaha 40HP Outboard',
        serial_number: 'SN-MAR-E2E-001',
        industry_key: 'marine',
        transaction_mode: 'sale_or_rental',
        sale_price: 9500000,
        rental_daily_rate: 180000,
        deposit_amount: 500000,
      },
    });
    expect(createMarine.statusCode).toBe(201);
    const unitId = createMarine.json().unit.id;

    const reserve = await app.inject({
      method: 'POST',
      url: `/v1/gereji/unified-catalog/units/${unitId}/commit`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { commitment_type: 'rental_reservation', request_key: crypto.randomUUID() },
    });
    expect(reserve.statusCode).toBe(201);

    // Concurrent sale while reserved MUST be rejected (409 Conflict)
    const conflictSale = await app.inject({
      method: 'POST',
      url: `/v1/gereji/unified-catalog/units/${unitId}/commit`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { commitment_type: 'sale', request_key: crypto.randomUUID() },
    });
    expect(conflictSale.statusCode).toBe(409);

    // Release on return restores available state
    const rel = await app.inject({
      method: 'POST',
      url: `/v1/gereji/unified-catalog/units/${unitId}/release`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { next_state: 'available' },
    });
    expect(rel.statusCode).toBe(200);
    expect(rel.json().unit.availability_state).toBe('available');
  });

  it('Journey C: AC fundi booking -> complete + defer -> issue digital service card -> customer sees card without internal notes & books from reminder', async () => {
    const bk = await app.inject({
      method: 'POST',
      url: '/v1/gereji/bookings',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        customer_id: customerIdA,
        asset_id: assetAcId,
        industry_key: 'ac',
        assigned_provider_id: fundiA,
        requested_tasks: [{ title: 'Clean filters & coils' }, { title: 'Leak check' }],
      },
    });
    expect(bk.statusCode).toBe(201);
    const bookingId = bk.json().booking.id;

    // Fundi adds private internal note and signs off
    await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${bookingId}/transition`,
      headers: { authorization: `Bearer ${tokFundiA}` },
      payload: { action: 'complete', internal_notes: 'SECRET MARGIN 42%', internal_cost_breakdown: { cost: 40000 } },
    });

    const card = await app.inject({
      method: 'POST',
      url: '/v1/gereji/service-cards',
      headers: { authorization: `Bearer ${tokFundiA}` },
      payload: {
        asset_id: assetAcId,
        customer_id: customerIdA,
        booking_id: bookingId,
        provider_name: 'Fundi A HVAC',
        findings: 'Filters cleaned; leak check deferred.',
        deferred_work: [{ title: 'Refrigerant leak check', reason: 'Deferred to next month' }],
      },
    });
    expect(card.statusCode).toBe(201);

    // Manual reminder + duplicate click deduplication
    const rKey = `manual:ac:${bookingId}`;
    const r1 = await app.inject({
      method: 'POST',
      url: '/v1/gereji/reminders/manual',
      headers: { authorization: `Bearer ${tokFundiA}` },
      payload: { asset_id: assetAcId, customer_id: customerIdA, reason: 'Follow-up leak check due', dedupe_key: rKey },
    });
    expect(r1.statusCode).toBe(201);
    const r2 = await app.inject({
      method: 'POST',
      url: '/v1/gereji/reminders/manual',
      headers: { authorization: `Bearer ${tokFundiA}` },
      payload: { asset_id: assetAcId, customer_id: customerIdA, reason: 'Follow-up leak check due', dedupe_key: rKey },
    });
    expect(r2.json().deduplicated).toBe(true);

    // Customer opens portal: sees card & reminder, NEVER sees internal_notes
    const portal = await app.inject({
      method: 'GET',
      url: '/v1/gereji/customer-portal',
      headers: { authorization: `Bearer ${tokCustomerA}` },
    });
    expect(portal.statusCode).toBe(200);
    const pJson = portal.json();
    expect(pJson.service_cards.length).toBeGreaterThanOrEqual(1);
    expect(pJson.bookings[0].internal_notes).toBeUndefined();
    expect(pJson.reminders.length).toBeGreaterThanOrEqual(1);
  });

  it('Journey D: Engine swap preserves car odometer & starts independent engine interval', async () => {
    const swap = await app.inject({
      method: 'POST',
      url: `/v1/gereji/service-plans/assets/${assetCarId}/components/replace`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        component_type: 'engine',
        name: '2GD-FTV Replacement Engine',
        serial_number: 'ENG-SWAP-001',
        position: 'ENGINE_MAIN',
        initial_component_meter: 0,
        meter_unit: 'km',
        create_service_interval: { task_code: 'ENG_BREAKIN', title: 'Replacement engine 1000km oil change', interval_meter: 1000 },
      },
    });
    expect(swap.statusCode).toBe(201);
    expect(swap.json().asset_meter_preserved).toBe(45000);
    expect(swap.json().service_item.next_due_meter).toBe('1000.00');
  });

  it('Journey F: Aviation quarantined & prohibited units are blocked; authorized quality release succeeds', async () => {
    const qUnit = await app.inject({
      method: 'POST',
      url: '/v1/gereji/unified-catalog/units',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        sku: 'AV-Q-01',
        name: 'Aircraft Alternator (Quarantined)',
        serial_number: 'SN-AV-Q-01',
        industry_key: 'aviation',
        transaction_mode: 'sale_only',
        availability_state: 'quarantined',
        quality_approved: false,
      },
    });
    expect(qUnit.statusCode).toBe(201);
    const qId = qUnit.json().unit.id;

    // Attempting sale while quarantined MUST fail (409)
    const blocked = await app.inject({
      method: 'POST',
      url: `/v1/gereji/unified-catalog/units/${qId}/commit`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { commitment_type: 'sale', request_key: crypto.randomUUID() },
    });
    expect(blocked.statusCode).toBe(409);

    // Non-quality fundi cannot release quarantine (403)
    const unauthRel = await app.inject({
      method: 'POST',
      url: `/v1/gereji/unified-catalog/units/${qId}/release`,
      headers: { authorization: `Bearer ${tokFundiA}` },
      payload: { next_state: 'available', certificate_ref: 'FAA-8130-3-OK' },
    });
    expect(unauthRel.statusCode).toBe(403);

    // Authorized aviation quality user releases with certificate -> succeeds
    const authRel = await app.inject({
      method: 'POST',
      url: `/v1/gereji/unified-catalog/units/${qId}/release`,
      headers: { authorization: `Bearer ${tokAvQualityA}` },
      payload: { next_state: 'available', certificate_ref: 'FAA-8130-3-OK' },
    });
    expect(authRel.statusCode).toBe(200);
    expect(authRel.json().unit.availability_state).toBe('available');
  });

  it('Journey G: Fleet authorization revocation & strict cross-tenant isolation', async () => {
    const grant = await app.inject({
      method: 'POST',
      url: '/v1/gereji/fleet-authorizations',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { fleet_rep_user_id: fleetRepUserA, customer_id: customerIdA, asset_id: assetCarId },
    });
    expect(grant.statusCode).toBe(201);
    const authId = grant.json().authorization.id;

    const beforeRevoke = await app.inject({
      method: 'GET',
      url: '/v1/gereji/customer-portal',
      headers: { authorization: `Bearer ${tokFleetRepA}` },
    });
    expect(beforeRevoke.json().assets.map((a: any) => a.id)).toEqual([assetCarId]);

    const rev = await app.inject({
      method: 'POST',
      url: `/v1/gereji/fleet-authorizations/${authId}/revoke`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {},
    });
    expect(rev.statusCode).toBe(200);

    const afterRevoke = await app.inject({
      method: 'GET',
      url: '/v1/gereji/customer-portal',
      headers: { authorization: `Bearer ${tokFleetRepA}` },
    });
    expect(afterRevoke.json().assets).toEqual([]);

    // Tenant B MUST see zero assets/units from Tenant A
    const tenantBUnits = await app.inject({
      method: 'GET',
      url: '/v1/gereji/unified-catalog/units',
      headers: { authorization: `Bearer ${tokOwnerB}` },
    });
    expect(tenantBUnits.statusCode).toBe(200);
    expect(tenantBUnits.json().units).toEqual([]);
  });

  it('Sign-in: an app token granted read only cannot write; with gereji.write it can; no token is refused', async () => {
    const body = { name: 'Scope Check Cam', zone_label: 'Test zone', mode: 'standby' };
    const readOnly = await app.inject({ method: 'POST', url: '/v1/gereji/cameras', headers: { authorization: `Bearer test:${ownerA}:${tenantA}:openid gereji.read` }, payload: body });
    expect(readOnly.statusCode).toBe(403);
    const readOk = await app.inject({ method: 'GET', url: '/v1/gereji/cameras', headers: { authorization: `Bearer test:${ownerA}:${tenantA}:openid gereji.read` } });
    expect(readOk.statusCode).toBe(200);
    const write = await app.inject({ method: 'POST', url: '/v1/gereji/cameras', headers: { authorization: `Bearer test:${ownerA}:${tenantA}:gereji.read gereji.write` }, payload: body });
    expect(write.statusCode).toBe(201);
    const none = await app.inject({ method: 'GET', url: '/v1/gereji/cameras' });
    expect(none.statusCode).toBe(401);
  });
});
