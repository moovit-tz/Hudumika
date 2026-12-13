import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import http from 'node:http';
import { sql } from 'kysely';
import { buildGulaxApi } from '../index.js';
import { db, pool, withTenant } from '../db/client.js';

/**
 * Database-backed integration tests for Gulax Multi-Industry API (Journeys A–G).
 * Uses disposable tenants cleaned up in afterAll(). Skips cleanly if Postgres is unreachable.
 */
const DB_AVAILABLE = await pool
  .query('SELECT 1')
  .then(() => true)
  .catch(() => false);

describe.skipIf(!DB_AVAILABLE)('Gulax Multi-Industry End-to-End API Integration (Journeys A–G)', () => {
  let app: Awaited<ReturnType<typeof buildGulaxApi>>;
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
    // Stands in for Hudumika's /v1/gulax/me: same users row, same answer shape. Token format:
    // "test:<userId>:<tenantId>[:scope scope]". The role and profile mapping in authenticate runs for real.
    app = await buildGulaxApi({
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

  it('P0 Security: Reminders, local captures, and profile directory enforce same-tenant relationship authorization', async () => {
    const otherCustomerId = crypto.randomUUID();
    const otherCustomerUserId = crypto.randomUUID();
    await withTenant(tenantA, async (trx) => {
      await sql`
        INSERT INTO users (id, tenant_id, email, name, password_hash, role)
        VALUES (${otherCustomerUserId}::uuid, ${tenantA}::uuid, ${`${otherCustomerUserId}@e2e.test`}, 'Other Cust A', 'h', 'CUSTOMER')
      `.execute(trx);
      await sql`
        INSERT INTO customers (id, tenant_id, name, email, phone)
        VALUES (${otherCustomerId}::uuid, ${tenantA}::uuid, 'Other Unrelated Cust', 'secret-other@e2e.test', '+255799999999')
      `.execute(trx);
      await sql`
        INSERT INTO gereji_profiles (tenant_id, user_id, profile_type, display_name, customer_id, status)
        VALUES (${tenantA}::uuid, ${otherCustomerUserId}::uuid, 'customer', 'Other Cust A', ${otherCustomerId}::uuid, 'active')
      `.execute(trx);
    });

    const tokOtherCust = `test:${otherCustomerUserId}:${tenantA}`;

    // 1. Staff creates a manual reminder for customerIdA / assetCarId (creates local_comms_capture)
    const manual = await app.inject({
      method: 'POST',
      url: '/v1/gereji/reminders/manual',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        asset_id: assetCarId,
        customer_id: customerIdA,
        reason: 'Confidential oil reminder for Cust A',
        channel: 'sms',
        dedupe_key: `p0-rem-${crypto.randomUUID()}`,
      },
    });
    expect(manual.statusCode).toBe(201);

    // 2. Unrelated same-tenant customer CANNOT see Cust A's reminders or tenant-wide captures
    const otherRem = await app.inject({
      method: 'GET',
      url: `/v1/gereji/reminders?customer_id=${customerIdA}`,
      headers: { authorization: `Bearer ${tokOtherCust}` },
    });
    expect(otherRem.statusCode).toBe(200);
    expect(otherRem.json().reminders).toEqual([]);
    expect(otherRem.json().local_comms_capture).toEqual([]);

    // 3. Unrelated customer CANNOT change Cust A's communication preferences (403)
    const prefDenied = await app.inject({
      method: 'PUT',
      url: `/v1/gereji/reminders/preferences/${customerIdA}`,
      headers: { authorization: `Bearer ${tokOtherCust}` },
      payload: { preferred_channel: 'email' },
    });
    expect(prefDenied.statusCode).toBe(403);

    // 4. Customer CANNOT trigger tenant-wide reminder evaluation or manual reminder (403)
    const evalDenied = await app.inject({
      method: 'POST',
      url: '/v1/gereji/reminders/run-evaluation',
      headers: { authorization: `Bearer ${tokCustomerA}` },
      payload: {},
    });
    expect(evalDenied.statusCode).toBe(403);

    // 5. Authorized Fleet Rep sees authorized asset reminder with phone/email redacted & zero captures
    const fleetGrant = await app.inject({
      method: 'POST',
      url: '/v1/gereji/fleet-authorizations',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { fleet_rep_user_id: fleetRepUserA, customer_id: customerIdA, asset_id: assetCarId },
    });
    expect(fleetGrant.statusCode).toBe(201);

    const fleetRem = await app.inject({
      method: 'GET',
      url: '/v1/gereji/reminders',
      headers: { authorization: `Bearer ${tokFleetRepA}` },
    });
    expect(fleetRem.statusCode).toBe(200);
    expect(fleetRem.json().local_comms_capture).toEqual([]);
    expect(fleetRem.json().reminders.length).toBeGreaterThanOrEqual(1);
    for (const row of fleetRem.json().reminders) {
      expect(row.customer_phone).toBeNull();
      expect(row.customer_email).toBeNull();
    }

    // 6. Non-staff cannot list other users' profiles in GET /profiles
    const custProfiles = await app.inject({
      method: 'GET',
      url: '/v1/gereji/profiles',
      headers: { authorization: `Bearer ${tokCustomerA}` },
    });
    expect(custProfiles.statusCode).toBe(200);
    expect(custProfiles.json().profiles.every((p: any) => p.user_id === customerUserA)).toBe(true);
  });

  it('Workspace Industries & Payment Destinations: enforces empty/last-disable defaults, custom industries, modes, and verification roles', async () => {
    const tenantC = crypto.randomUUID();
    const ownerC = crypto.randomUUID();
    const mgrUserA = crypto.randomUUID();
    await sql`INSERT INTO tenants (id, name, slug, country) VALUES (${tenantC}::uuid, 'E2E Test Tenant C', ${'e2e-c-' + tenantC.slice(0, 8)}, 'TZ')`.execute(db);
    await withTenant(tenantC, (trx) => sql`
      INSERT INTO users (id, tenant_id, email, name, password_hash, role)
      VALUES (${ownerC}::uuid, ${tenantC}::uuid, ${`${ownerC}@e2e.test`}, 'Owner C', 'test-hash', 'OWNER')
    `.execute(trx));
    await withTenant(tenantA, (trx) => sql`
      INSERT INTO users (id, tenant_id, email, name, password_hash, role)
      VALUES (${mgrUserA}::uuid, ${tenantA}::uuid, ${`${mgrUserA}@e2e.test`}, 'Workshop Manager A', 'test-hash', 'MANAGER')
    `.execute(trx));

    const tokOwnerC = `test:${ownerC}:${tenantC}`;
    const mgrTokenA = `test:${mgrUserA}:${tenantA}`;

    try {
      // 1. Fresh empty tenant C has default_industry = null (no phantom 'cars' default)
      const emptyRes = await app.inject({
        method: 'GET',
        url: '/v1/gereji/industries',
        headers: { authorization: `Bearer ${tokOwnerC}` },
      });
      expect(emptyRes.statusCode).toBe(200);
      expect(emptyRes.json().default_industry).toBeNull();
      expect(emptyRes.json().workspace_industries).toEqual([]);

      // 2. Enable motorcycles & marine + custom solar_inverters with distinct business_modes, set solar_inverters default
      const cfg1 = await app.inject({
        method: 'POST',
        url: '/v1/gereji/industries/configure',
        headers: { authorization: `Bearer ${tokOwnerC}` },
        payload: {
          default_industry_key: 'solar_inverters',
          industries: [
            { industry_key: 'motorcycles', is_enabled: true, business_modes: ['parts_seller', 'service_company'] },
            { industry_key: 'marine', is_enabled: true, business_modes: ['rental_operator'] },
            {
              industry_key: 'solar_inverters',
              display_name: 'Solar & Inverters',
              is_custom: true,
              is_enabled: true,
              business_modes: ['service_company', 'hybrid'],
              asset_identifier_label: 'Inverter Serial / Site ID',
              meter_types: ['engine_hours', 'cycles'],
            },
          ],
        },
      });
      expect(cfg1.statusCode, cfg1.body).toBe(200);
      expect(cfg1.json().default_industry).toBe('solar_inverters');

      // Reload and verify stored custom + built-in industries, modes, and default
      const reload1 = await app.inject({
        method: 'GET',
        url: '/v1/gereji/industries',
        headers: { authorization: `Bearer ${tokOwnerC}` },
      });
      expect(reload1.json().default_industry).toBe('solar_inverters');
      const customRow = reload1.json().workspace_industries.find((r: any) => r.industry_key === 'solar_inverters');
      const marineRow = reload1.json().workspace_industries.find((r: any) => r.industry_key === 'marine');
      expect(customRow.is_custom).toBe(true);
      expect(customRow.business_modes).toEqual(['service_company', 'hybrid']);
      expect(marineRow.business_modes).toEqual(['rental_operator']);

      // 3. Disable custom default -> default shifts to an enabled built-in, custom is_default becomes false
      const disableCustom = await app.inject({
        method: 'POST',
        url: '/v1/gereji/industries/configure',
        headers: { authorization: `Bearer ${tokOwnerC}` },
        payload: {
          industries: [
            { industry_key: 'solar_inverters', is_enabled: false, business_modes: ['service_company', 'hybrid'] },
          ],
        },
      });
      expect(disableCustom.statusCode).toBe(200);
      expect(['marine', 'motorcycles']).toContain(disableCustom.json().default_industry);
      const customAfterDisable = disableCustom.json().workspace_industries.find((r: any) => r.industry_key === 'solar_inverters');
      expect(customAfterDisable.is_default).toBe(false);
      expect(customAfterDisable.is_enabled).toBe(false);

      // 4. Disable remaining industries -> disabling the last enabled clears default_industry to null
      const disableRest = await app.inject({
        method: 'POST',
        url: '/v1/gereji/industries/configure',
        headers: { authorization: `Bearer ${tokOwnerC}` },
        payload: {
          industries: [
            { industry_key: 'motorcycles', is_enabled: false, business_modes: ['service_company'] },
            { industry_key: 'marine', is_enabled: false, business_modes: ['rental_operator'] },
          ],
        },
      });
      expect(disableRest.statusCode).toBe(200);
      expect(disableRest.json().default_industry).toBeNull();
      expect(disableRest.json().workspace_industries.every((r: any) => !r.is_default)).toBe(true);

      // 5. Permission checks: restricted user blocked on configure/destinations; MANAGER cannot verify; OWNER verifies
      const custCfg = await app.inject({
        method: 'POST',
        url: '/v1/gereji/industries/configure',
        headers: { authorization: `Bearer ${tokCustomerA}` },
        payload: { industries: [{ industry_key: 'cars', is_enabled: true }] },
      });
      expect(custCfg.statusCode).toBe(403);

      const mgrUnverified = await app.inject({
        method: 'POST',
        url: '/v1/gereji/industries/payment-destinations',
        headers: { authorization: `Bearer ${mgrTokenA}` },
        payload: {
          method: 'bank',
          provider_name: 'CRDB Bank',
          account_name: 'Workshop Operating',
          account_number: '0150000111222',
          is_verified: false,
        },
      });
      expect(mgrUnverified.statusCode).toBe(201);
      const destId = mgrUnverified.json().destination.id;
      expect(mgrUnverified.json().destination.is_verified).toBe(false);

      const mgrVerifyBlocked = await app.inject({
        method: 'PATCH',
        url: `/v1/gereji/industries/payment-destinations/${destId}/verify`,
        headers: { authorization: `Bearer ${mgrTokenA}` },
        payload: { is_verified: true },
      });
      expect(mgrVerifyBlocked.statusCode).toBe(403);

      const ownerVerifyOk = await app.inject({
        method: 'PATCH',
        url: `/v1/gereji/industries/payment-destinations/${destId}/verify`,
        headers: { authorization: `Bearer ${tokOwnerA}` },
        payload: { is_verified: true },
      });
      expect(ownerVerifyOk.statusCode).toBe(200);
      expect(ownerVerifyOk.json().destination.is_verified).toBe(true);
    } finally {
      await sql`DELETE FROM tenants WHERE id = ${tenantC}::uuid`.execute(db);
    }
  });

  it('Mobile Sync & Offline Idempotency: enforces /assets/:id/readings contract, replay, stale base_version 409, and booking evidence transition', async () => {
    // 1. Apply car service plan to assetCarId (acquired 10k, current 45k)
    const applyPlan = await app.inject({
      method: 'POST',
      url: `/v1/gereji/service-plans/assets/${assetCarId}/apply-template`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { industry_key: 'cars', baseline_meter: 44000 },
    });
    expect(applyPlan.statusCode, applyPlan.body).toBe(201);

    const schedBefore = await app.inject({
      method: 'GET',
      url: `/v1/gereji/service-plans/assets/${assetCarId}/schedule`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
    });
    const baseVer = Number(schedBefore.json().asset.sync_version ?? 1);

    // 2. Record meter reading via canonical /service-plans/assets/:assetId/readings with request_key + base_version
    const rkMeter = `mob-m-${crypto.randomUUID()}`;
    const r1 = await app.inject({
      method: 'POST',
      url: `/v1/gereji/service-plans/assets/${assetCarId}/readings`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        reading_value: 49500,
        unit: 'km',
        source: 'manual',
        base_version: baseVer,
        request_key: rkMeter,
      },
    });
    expect(r1.statusCode, r1.body).toBe(201);
    expect(r1.json().replayed).toBe(false);
    expect(r1.json().asset_version).toBe(baseVer + 1);
    expect(r1.json().recalculated.some((it: any) => ['due_soon', 'due', 'overdue'].includes(it.status))).toBe(true);

    // 3. Replaying same request_key returns 200 replayed: true with exact single reading in DB
    const r1Replay = await app.inject({
      method: 'POST',
      url: `/v1/gereji/service-plans/assets/${assetCarId}/readings`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        reading_value: 49500,
        unit: 'km',
        source: 'manual',
        base_version: baseVer,
        request_key: rkMeter,
      },
    });
    expect(r1Replay.statusCode, r1Replay.body).toBe(200);
    expect(r1Replay.json().replayed).toBe(true);

    // Count readings matching rkMeter -> must be exactly 1
    await withTenant(tenantA, async (trx) => {
      const cnt = await sql<{ n: number }>`
        SELECT count(*)::int AS n FROM gereji_meter_readings
        WHERE tenant_id = ${tenantA}::uuid AND asset_id = ${assetCarId}::uuid AND request_key = ${rkMeter}
      `.execute(trx);
      expect(cnt.rows[0].n).toBe(1);
    });

    // 4. Stale base_version returns 409 VERSION_CONFLICT
    const rStale = await app.inject({
      method: 'POST',
      url: `/v1/gereji/service-plans/assets/${assetCarId}/readings`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        reading_value: 50000,
        unit: 'km',
        source: 'manual',
        base_version: baseVer,
        request_key: `mob-m-stale-${crypto.randomUUID()}`,
      },
    });
    expect(rStale.statusCode).toBe(409);
    expect(rStale.json().code).toBe('VERSION_CONFLICT');

    // 5. Offline booking evidence_note transition idempotency + stale base_version conflict
    const bkRes = await app.inject({
      method: 'POST',
      url: '/v1/gereji/bookings',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { customer_id: customerIdA, asset_id: assetCarId, industry_key: 'cars', assigned_provider_id: fundiA },
    });
    expect(bkRes.statusCode).toBe(201);
    const bkId = bkRes.json().booking.id;

    const accRes = await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${bkId}/transition`,
      headers: { authorization: `Bearer ${tokFundiA}` },
      payload: { action: 'accept', request_key: `bk-acc-${crypto.randomUUID()}` },
    });
    expect(accRes.statusCode).toBe(200);
    const bkVer = Number(accRes.json().booking.sync_version);

    const rkEv = `bk-ev-${crypto.randomUUID()}`;
    const ev1 = await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${bkId}/transition`,
      headers: { authorization: `Bearer ${tokFundiA}` },
      payload: { action: 'record_evidence', notes: 'Front tyre pressure 28 PSI', base_version: bkVer, request_key: rkEv },
    });
    expect(ev1.statusCode, ev1.body).toBe(200);
    expect(ev1.json().booking.completion_evidence.length).toBe(1);

    const evReplay = await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${bkId}/transition`,
      headers: { authorization: `Bearer ${tokFundiA}` },
      payload: { action: 'record_evidence', notes: 'Front tyre pressure 28 PSI', base_version: bkVer, request_key: rkEv },
    });
    expect(evReplay.statusCode).toBe(200);
    expect(evReplay.json().replayed).toBe(true);

    const evStale = await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${bkId}/transition`,
      headers: { authorization: `Bearer ${tokFundiA}` },
      payload: { action: 'record_evidence', notes: 'Stale write', base_version: bkVer, request_key: `bk-stale-${crypto.randomUUID()}` },
    });
    expect(evStale.statusCode).toBe(409);
  });

  it('Workstream 4: Fundi onboarding, qualified completion, linked digital card & passport, multi-pack due rules, and governed reminder states/retries/callbacks/restart', async () => {
    // 1. Self-onboarding by independent fundi into tenantA + invited profile acceptance + affiliation list
    const selfFundiUser = crypto.randomUUID();
    await withTenant(tenantA, (trx) => sql`
      INSERT INTO users (id, tenant_id, email, name, password_hash, role)
      VALUES (${selfFundiUser}::uuid, ${tenantA}::uuid, ${`${selfFundiUser}@e2e.test`}, 'Self Onboard Fundi', 'test-hash', 'USER')
      ON CONFLICT DO NOTHING
    `.execute(trx));
    const tokSelfFundi = `test:${selfFundiUser}:${tenantA}`;

    const onboardRes = await app.inject({
      method: 'POST',
      url: '/v1/gereji/profiles/fundi-onboard',
      headers: { authorization: `Bearer ${tokSelfFundi}` },
      payload: {
        display_name: 'Hassan Master Tech',
        phone: '+255712000999',
        // 'aviation' makes the licence applicable to aviation work (profileQualifiesFor).
        trade_specialties: ['aviation', 'airframe', 'turboprop'],
        qualifications: ['TCAA-AME-B1'],
        license_number: 'TCAA-9042',
        license_expires_at: new Date(Date.now() + 86_400_000 * 180).toISOString(),
      },
    });
    expect(onboardRes.statusCode, onboardRes.body).toBe(201);
    const onboardProfId = onboardRes.json().profile.id;
    expect(onboardRes.json().profile.status).toBe('invited');

    const acceptRes = await app.inject({
      method: 'POST',
      url: '/v1/gereji/profiles/me/accept',
      headers: { authorization: `Bearer ${tokSelfFundi}` },
      payload: { profile_id: onboardProfId },
    });
    expect(acceptRes.statusCode).toBe(200);
    expect(acceptRes.json().profile.status).toBe('active');

    const affRes = await app.inject({
      method: 'GET',
      url: '/v1/gereji/profiles/me/affiliations',
      headers: { authorization: `Bearer ${tokSelfFundi}` },
    });
    expect(affRes.statusCode).toBe(200);
    expect(affRes.json().profiles.some((p: any) => p.id === onboardProfId)).toBe(true);

    // Manager verifies license on the fundi profile
    const verifyProf = await app.inject({
      method: 'PATCH',
      url: `/v1/gereji/profiles/${onboardProfId}`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { verified: true },
    });
    expect(verifyProf.statusCode).toBe(200);
    expect(verifyProf.json().profile.verified_at).toBeTruthy();

    // 2. Qualified aviation sign-off enforcement + full completion + digital card -> passport link
    const aviationAssetId = crypto.randomUUID();
    const unqualFundi = crypto.randomUUID();
    await withTenant(tenantA, async (trx) => {
      await sql`
        INSERT INTO users (id, tenant_id, email, name, password_hash, role)
        VALUES (${unqualFundi}::uuid, ${tenantA}::uuid, ${`${unqualFundi}@e2e.test`}, 'Unqualified Tech', 'test-hash', 'INDEPENDENT_FUNDI')
        ON CONFLICT DO NOTHING
      `.execute(trx);
      await sql`
        INSERT INTO gereji_profiles (tenant_id, user_id, profile_type, display_name, status)
        VALUES (${tenantA}::uuid, ${unqualFundi}::uuid, 'independent_fundi', 'Unqualified Tech', 'active')
      `.execute(trx);
      await sql`
        INSERT INTO gereji_assets (
          id, tenant_id, permanent_code, asset_class, industry_key, name,
          owner_customer_id, meter_type, acquired_meter, current_meter, status
        ) VALUES (
          ${aviationAssetId}::uuid, ${tenantA}::uuid, '5H-GULAX-AV1', 'aircraft', 'aviation',
          'Cessna 208B Caravan', ${customerIdA}::uuid, 'flight_hours', 1200, 1250, 'active'
        )
      `.execute(trx);
    });
    const tokUnqual = `test:${unqualFundi}:${tenantA}`;

    // Booking on aviation asset assigned to unqualified fundi
    const avBkRes = await app.inject({
      method: 'POST',
      url: '/v1/gereji/bookings',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        customer_id: customerIdA,
        asset_id: aviationAssetId,
        industry_key: 'aviation',
        assigned_provider_id: unqualFundi,
      },
    });
    expect(avBkRes.statusCode).toBe(201);
    const avBkId = avBkRes.json().booking.id;

    await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${avBkId}/transition`,
      headers: { authorization: `Bearer ${tokUnqual}` },
      payload: { action: 'accept' },
    });
    await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${avBkId}/transition`,
      headers: { authorization: `Bearer ${tokUnqual}` },
      payload: { action: 'start_work' },
    });

    // Unqualified fundi CANNOT complete aviation booking or issue aviation card (403)
    const deniedComplete = await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${avBkId}/transition`,
      headers: { authorization: `Bearer ${tokUnqual}` },
      payload: { action: 'complete' },
    });
    expect(deniedComplete.statusCode).toBe(403);

    const deniedCard = await app.inject({
      method: 'POST',
      url: '/v1/gereji/service-cards',
      headers: { authorization: `Bearer ${tokUnqual}` },
      payload: { asset_id: aviationAssetId, booking_id: avBkId, findings: 'Attempted unauthorized release' },
    });
    expect(deniedCard.statusCode).toBe(403);

    // A workspace owner/admin with no credential of their own is NOT exempt from regulated sign-off.
    const ownerCard = await app.inject({
      method: 'POST',
      url: '/v1/gereji/service-cards',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { asset_id: aviationAssetId, booking_id: avBkId, findings: 'Owner attempting release without a licence' },
    });
    expect(ownerCard.statusCode, ownerCard.body).toBe(403);

    // Qualified fundi WITH explicit sign_off contractor assignment succeeds — once the assignment is ACCEPTED
    const assignRes = await app.inject({
      method: 'POST',
      url: '/v1/gereji/assignments',
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: {
        contractor_user_id: selfFundiUser,
        contractor_profile_id: onboardProfId,
        booking_id: avBkId,
        asset_id: aviationAssetId,
        scope: 'sign_off',
        ends_at: new Date(Date.now() + 86_400_000).toISOString(),
      },
    });
    expect(assignRes.statusCode, assignRes.body).toBe(201);
    const assignmentId = assignRes.json().assignment.id;
    expect(assignRes.json().assignment.status).toBe('pending');
    // Transfer booking assignment to selfFundiUser
    await withTenant(tenantA, (trx) => sql`
      UPDATE gereji_service_bookings SET assigned_provider_id = ${selfFundiUser}::uuid
      WHERE tenant_id = ${tenantA}::uuid AND id = ${avBkId}::uuid
    `.execute(trx));

    // A pending (not yet accepted) sign_off assignment does not authorise completion.
    const pendingComplete = await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${avBkId}/transition`,
      headers: { authorization: `Bearer ${tokSelfFundi}` },
      payload: { action: 'complete' },
    });
    expect(pendingComplete.statusCode, pendingComplete.body).toBe(403);

    const acceptAssign = await app.inject({
      method: 'POST',
      url: `/v1/gereji/assignments/${assignmentId}/accept`,
      headers: { authorization: `Bearer ${tokSelfFundi}` },
    });
    expect(acceptAssign.statusCode, acceptAssign.body).toBe(200);

    const okComplete = await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${avBkId}/transition`,
      headers: { authorization: `Bearer ${tokSelfFundi}` },
      payload: { action: 'complete', completion_evidence: [{ check: '100h-airframe', ok: true }] },
    });
    expect(okComplete.statusCode, okComplete.body).toBe(200);
    expect(okComplete.json().booking.status).toBe('completed');

    const cardRes = await app.inject({
      method: 'POST',
      url: '/v1/gereji/service-cards',
      headers: { authorization: `Bearer ${tokSelfFundi}` },
      payload: {
        asset_id: aviationAssetId,
        booking_id: avBkId,
        meter_reading: 1250,
        meter_unit: 'flight_hours',
        findings: '100-hour airframe & PT6A borescope signed off cleanly',
      },
    });
    expect(cardRes.statusCode, cardRes.body).toBe(201);
    const issuedCard = cardRes.json().card;

    // Staff see the machine's cards on its service record; a customer is pointed to the portal instead.
    const staffCards = await app.inject({
      method: 'GET',
      url: `/v1/gereji/assets/${aviationAssetId}/service-cards`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
    });
    expect(staffCards.statusCode, staffCards.body).toBe(200);
    expect(staffCards.json().cards.map((c: any) => c.card_number)).toContain(issuedCard.card_number);
    const customerCards = await app.inject({
      method: 'GET',
      url: `/v1/gereji/assets/${aviationAssetId}/service-cards`,
      headers: { authorization: `Bearer ${tokCustomerA}` },
    });
    expect(customerCards.statusCode).toBe(403);

    // Customer sees the signed digital card via customer-portal, and asset passport history holds the permanent link
    const portalRes = await app.inject({
      method: 'GET',
      url: '/v1/gereji/customer-portal',
      headers: { authorization: `Bearer ${tokCustomerA}` },
    });
    expect(portalRes.statusCode, portalRes.body).toBe(200);
    expect(portalRes.json().service_cards.some((c: any) => c.card_number === issuedCard.card_number)).toBe(true);

    const histRows = (await withTenant(tenantA, (trx) => sql<any>`
      SELECT * FROM gereji_asset_history
      WHERE tenant_id = ${tenantA}::uuid AND asset_id = ${aviationAssetId}::uuid
    `.execute(trx))).rows;
    expect(histRows.some((h: any) => h.to_value === issuedCard.card_number && h.evidence_ref === issuedCard.id)).toBe(true);

    // 3. Distance (km), Engine Hours, Cycles & Calendar rules due computation across enabled packs
    const compCycleId = crypto.randomUUID();
    await withTenant(tenantA, async (trx) => {
      await sql`
        INSERT INTO gereji_asset_components (
          id, tenant_id, asset_id, serial_number, component_name, component_type,
          component_meter_unit, component_meter
        ) VALUES (
          ${compCycleId}::uuid, ${tenantA}::uuid, ${aviationAssetId}::uuid,
          ${'LGA-' + compCycleId.slice(0, 6)}, 'Landing Gear Actuator', 'cycles_component', 'cycles', 95
        )
      `.execute(trx);
      await sql`
        INSERT INTO gereji_asset_service_items (
          tenant_id, asset_id, component_id, task_code, title, rule_mode,
          interval_meter, interval_days, meter_unit, lead_meter, lead_days,
          last_completed_meter, last_completed_at, status
        ) VALUES
          (${tenantA}::uuid, ${aviationAssetId}::uuid, ${compCycleId}::uuid, 'GEAR_CYCLE_OH', 'Gear Cycle Overhaul', 'meter_only', 100, NULL, 'cycles', 10, 14, 0, now() - interval '5 days', 'ok'),
          (${tenantA}::uuid, ${assetGenId}::uuid, NULL, 'GEN_CAL_90D', 'Calendar Annual Load Bank', 'calendar_only', NULL, 90, 'engine_hours', 25, 14, 800, now() - interval '95 days', 'ok')
      `.execute(trx);
    });

    // Advance cycles reading to 105 (overdue >= 100) and evaluate engine-hours + calendar schedule items
    const cycleReadingRes = await app.inject({
      method: 'POST',
      url: `/v1/gereji/service-plans/assets/${aviationAssetId}/readings`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
      payload: { component_id: compCycleId, reading_value: 105, unit: 'cycles', source: 'manual', request_key: `cyc-${crypto.randomUUID()}` },
    });
    expect(cycleReadingRes.statusCode, cycleReadingRes.body).toBe(201);
    const avSchedRes = await app.inject({
      method: 'GET',
      url: `/v1/gereji/service-plans/assets/${aviationAssetId}/schedule`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
    });
    expect(avSchedRes.statusCode).toBe(200);
    const gearItem = avSchedRes.json().schedule.find((s: any) => s.title === 'Gear Cycle Overhaul');
    expect(['due', 'overdue']).toContain(gearItem?.evaluated?.status);

    const genSchedRes = await app.inject({
      method: 'GET',
      url: `/v1/gereji/service-plans/assets/${assetGenId}/schedule`,
      headers: { authorization: `Bearer ${tokOwnerA}` },
    });
    const genCalItem = genSchedRes.json().schedule.find((s: any) => s.title === 'Calendar Annual Load Bank');
    expect(['due', 'overdue']).toContain(genCalItem?.evaluated?.status);

    // 4. Governed reminders against local HTTP Hudumika stub:
    // Tests opt-out suppression, quota exhaustion, missing provider, timeout -> failed,
    // accepted -> callback (delivered + duplicate callback), retry, and process restart.
    let dispatchMode: 'accept' | 'quota' | 'no_provider' | 'timeout' | 'recover' = 'accept';
    const stubServer = http.createServer((req, res) => {
      if (req.url === '/v1/gulax/me' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          user: { id: ownerA, role: 'OWNER', email: 'owner@e2e.test', name: 'Owner A' },
          tenant: { id: tenantA },
        }));
        return;
      }
      if (req.url === '/v1/gulax/platform/reminders/dispatch' && req.method === 'POST') {
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', () => {
          if (dispatchMode === 'timeout') {
            setTimeout(() => {
              if (!res.writableEnded) {
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ delivery_state: 'accepted' }));
              }
            }, 600);
            return;
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          if (dispatchMode === 'quota') {
            res.end(JSON.stringify({
              delivery_state: 'not_sent_allowance_used',
              allowance_status: 'allowance_exhausted',
              reason: 'Monthly SMS allowance exhausted',
            }));
          } else if (dispatchMode === 'no_provider') {
            res.end(JSON.stringify({
              delivery_state: 'not_sent_no_provider',
              allowance_status: 'not_applicable',
              reason: 'No SMS provider configured',
            }));
          } else {
            const attemptId = `prov-${crypto.randomUUID().slice(0, 8)}`;
            res.end(JSON.stringify({
              delivery_state: 'accepted',
              provider_attempt_id: attemptId,
              allowance_status: 'within_allowance',
            }));
          }
        });
        return;
      }
      res.writeHead(404).end();
    });

    await new Promise<void>((resolve) => stubServer.listen(0, '127.0.0.1', resolve));
    const addr = stubServer.address() as any;
    const prevHudumikaUrl = process.env.HUDUMIKA_API_URL;
    const prevTimeout = process.env.REMINDER_DISPATCH_TIMEOUT_MS;
    process.env.HUDUMIKA_API_URL = `http://127.0.0.1:${addr.port}`;
    process.env.REMINDER_DISPATCH_TIMEOUT_MS = '150';

    let bridgeApp: Awaited<ReturnType<typeof buildGulaxApi>> | null = null;
    let restartedApp: Awaited<ReturnType<typeof buildGulaxApi>> | null = null;
    try {
      bridgeApp = await buildGulaxApi();
      const liveToken = 'live-bridge-stub-token';

      // Set SMS consent = true for accepted/quota/timeout tests
      await bridgeApp.inject({
        method: 'PUT',
        url: `/v1/gereji/reminders/preferences/${customerIdA}`,
        headers: { authorization: `Bearer ${liveToken}` },
        payload: { consent_sms: true, consent_email: true, consent_in_app: true, consent_whatsapp: false, preferred_channel: 'sms' },
      });

      // (a) Accepted -> Callback delivered -> Duplicate callback deduplicated -> Non-regression ignored
      dispatchMode = 'accept';
      const rAccept = await bridgeApp.inject({
        method: 'POST',
        url: '/v1/gereji/reminders/manual',
        headers: { authorization: `Bearer ${liveToken}` },
        payload: { asset_id: aviationAssetId, customer_id: customerIdA, reason: 'Live SMS Reminder', channel: 'sms', dedupe_key: `live-acc-${crypto.randomUUID()}` },
      });
      expect(rAccept.statusCode, rAccept.body).toBe(201);
      const remAcc = rAccept.json().reminder;
      expect(remAcc.delivery_state).toBe('accepted');
      expect(remAcc.provider_attempt_id).toBeTruthy();

      const cbKey = `cb-dlr-${crypto.randomUUID()}`;
      const cb1 = await bridgeApp.inject({
        method: 'POST',
        url: '/v1/gereji/reminders/callback',
        headers: { authorization: `Bearer ${liveToken}` },
        payload: { provider_attempt_id: remAcc.provider_attempt_id, status: 'delivered', callback_dedupe_key: cbKey },
      });
      expect(cb1.statusCode).toBe(200);
      expect(cb1.json().reminder.delivery_state).toBe('delivered');
      expect(cb1.json().deduplicated).toBe(false);

      const cbDup = await bridgeApp.inject({
        method: 'POST',
        url: '/v1/gereji/reminders/callback',
        headers: { authorization: `Bearer ${liveToken}` },
        payload: { provider_attempt_id: remAcc.provider_attempt_id, status: 'delivered', callback_dedupe_key: cbKey },
      });
      expect(cbDup.statusCode).toBe(200);
      expect(cbDup.json().deduplicated).toBe(true);

      const cbRegress = await bridgeApp.inject({
        method: 'POST',
        url: '/v1/gereji/reminders/callback',
        headers: { authorization: `Bearer ${liveToken}` },
        payload: { provider_attempt_id: remAcc.provider_attempt_id, status: 'accepted', callback_dedupe_key: `cb-reg-${crypto.randomUUID()}` },
      });
      expect(cbRegress.json().ignored).toBe(true);
      expect(cbRegress.json().reminder.delivery_state).toBe('delivered');

      // (b) Quota exhausted
      dispatchMode = 'quota';
      const rQuota = await bridgeApp.inject({
        method: 'POST',
        url: '/v1/gereji/reminders/manual',
        headers: { authorization: `Bearer ${liveToken}` },
        payload: { asset_id: aviationAssetId, customer_id: customerIdA, reason: 'Quota Check', channel: 'sms', dedupe_key: `live-quota-${crypto.randomUUID()}` },
      });
      expect(rQuota.statusCode).toBe(201);
      expect(rQuota.json().reminder.delivery_state).toBe('not_sent_allowance_used');
      expect(rQuota.json().reminder.allowance_status).toBe('allowance_exhausted');

      // (c) Missing provider (whatsapp or SMS unconfigured)
      dispatchMode = 'no_provider';
      const rNoProv = await bridgeApp.inject({
        method: 'POST',
        url: '/v1/gereji/reminders/manual',
        headers: { authorization: `Bearer ${liveToken}` },
        payload: { asset_id: aviationAssetId, customer_id: customerIdA, reason: 'No Provider', channel: 'sms', dedupe_key: `live-noprov-${crypto.randomUUID()}` },
      });
      expect(rNoProv.json().reminder.delivery_state).toBe('not_sent_no_provider');

      // (d) Provider timeout -> must persist 'failed', NOT 'captured_local', then retry succeeds
      dispatchMode = 'timeout';
      const rTimeout = await bridgeApp.inject({
        method: 'POST',
        url: '/v1/gereji/reminders/manual',
        headers: { authorization: `Bearer ${liveToken}` },
        payload: { asset_id: aviationAssetId, customer_id: customerIdA, reason: 'Timeout Test', channel: 'sms', dedupe_key: `live-timeout-${crypto.randomUUID()}` },
      });
      expect(rTimeout.statusCode).toBe(201);
      const timeoutRemId = rTimeout.json().reminder.id;
      expect(rTimeout.json().reminder.delivery_state).toBe('failed');
      expect(rTimeout.json().reminder.last_error).toContain('timed out');

      dispatchMode = 'recover';
      const rRetry = await bridgeApp.inject({
        method: 'POST',
        url: `/v1/gereji/reminders/${timeoutRemId}/retry`,
        headers: { authorization: `Bearer ${liveToken}` },
        payload: {},
      });
      expect(rRetry.statusCode, rRetry.body).toBe(200);
      expect(rRetry.json().reminder.delivery_state).toBe('accepted');
      expect(Number(rRetry.json().reminder.retry_count)).toBe(1);

      // (e) Opt-out -> suppressed (separate from sent/failed)
      await bridgeApp.inject({
        method: 'PUT',
        url: `/v1/gereji/reminders/preferences/${customerIdA}`,
        headers: { authorization: `Bearer ${liveToken}` },
        payload: { consent_sms: false, preferred_channel: 'sms' },
      });
      const rOptOut = await bridgeApp.inject({
        method: 'POST',
        url: '/v1/gereji/reminders/manual',
        headers: { authorization: `Bearer ${liveToken}` },
        payload: { asset_id: aviationAssetId, customer_id: customerIdA, reason: 'Opt-out Check', channel: 'sms', dedupe_key: `live-optout-${crypto.randomUUID()}` },
      });
      expect(rOptOut.statusCode).toBe(201);
      expect(rOptOut.json().reminder.delivery_state).toBe('suppressed');

      const summaryBeforeRestart = (await bridgeApp.inject({
        method: 'GET',
        url: '/v1/gereji/reminders',
        headers: { authorization: `Bearer ${liveToken}` },
      })).json().summary;

      // (f) Simulated process restart (fresh buildGulaxApi instance reading persisted Postgres state)
      await bridgeApp.close();
      bridgeApp = null;
      restartedApp = await buildGulaxApi();
      const summaryAfterRestart = (await restartedApp.inject({
        method: 'GET',
        url: '/v1/gereji/reminders',
        headers: { authorization: `Bearer ${liveToken}` },
      })).json().summary;

      expect(summaryAfterRestart).toEqual(summaryBeforeRestart);
      expect(summaryAfterRestart.delivered_count).toBeGreaterThanOrEqual(1);
      expect(summaryAfterRestart.accepted_count).toBeGreaterThanOrEqual(1);
      expect(summaryAfterRestart.suppressed_count).toBeGreaterThanOrEqual(1);
      expect(summaryAfterRestart.not_sent_allowance_used_count).toBeGreaterThanOrEqual(1);
      expect(summaryAfterRestart.not_sent_no_provider_count).toBeGreaterThanOrEqual(1);
    } finally {
      if (bridgeApp) await bridgeApp.close();
      if (restartedApp) await restartedApp.close();
      stubServer.close();
      if (prevHudumikaUrl === undefined) delete process.env.HUDUMIKA_API_URL;
      else process.env.HUDUMIKA_API_URL = prevHudumikaUrl;
      if (prevTimeout === undefined) delete process.env.REMINDER_DISPATCH_TIMEOUT_MS;
      else process.env.REMINDER_DISPATCH_TIMEOUT_MS = prevTimeout;
    }
  });

  it('Workstream 5: Rehearses ANGA migration in isolated tenant, reconciles IDs/qty/restrictions/commitments/money, and proves source-preserving rollback', async () => {
    const tenantAnga = crypto.randomUUID();
    const mgrAnga = crypto.randomUUID();
    await sql`INSERT INTO tenants (id, name, slug, country) VALUES (${tenantAnga}::uuid, 'ANGA Rehearsal Copy', ${'anga-reh-' + tenantAnga.slice(0, 8)}, 'TZ')`.execute(db);

    const partNormal = crypto.randomUUID();
    const partProhib = crypto.randomUUID();
    const unitNormal = crypto.randomUUID();
    const unitProhib = crypto.randomUUID();
    const rfqId = crypto.randomUUID();
    const quoteId = crypto.randomUUID();
    const resId = crypto.randomUUID();

    try {
      await withTenant(tenantAnga, async (trx) => {
        await sql`
          INSERT INTO users (id, tenant_id, email, name, password_hash, role)
          VALUES (${mgrAnga}::uuid, ${tenantAnga}::uuid, ${`${mgrAnga}@e2e.test`}, 'ANGA Manager', 'test-hash', 'OWNER')
          ON CONFLICT DO NOTHING
        `.execute(trx);
        await sql`
          INSERT INTO gereji_workspace_industries (tenant_id, industry_key, display_name, is_default, is_enabled)
          VALUES (${tenantAnga}::uuid, 'aviation', 'Aviation', true, true)
        `.execute(trx);
        await sql`
          INSERT INTO gereji_anga_parts (id, tenant_id, pn, pn_normalized, description, serialised, prohibited)
          VALUES
            (${partNormal}::uuid, ${tenantAnga}::uuid, 'MS-21044-N4', 'MS21044N4', 'Locknut Titanium ANGA', false, false),
            (${partProhib}::uuid, ${tenantAnga}::uuid, 'PROHIB-99X', 'PROHIB99X', 'Suspected Unapproved Part', true, true)
        `.execute(trx);
        await sql`
          INSERT INTO gereji_anga_stock_units (id, tenant_id, part_id, serial, lot_number, quantity, condition, ownership, availability)
          VALUES
            (${unitNormal}::uuid, ${tenantAnga}::uuid, ${partNormal}::uuid, NULL, 'LOT-A88', 5, 'NE', 'OWNED', 'RESERVED'),
            (${unitProhib}::uuid, ${tenantAnga}::uuid, ${partProhib}::uuid, 'SN-BAD-01', NULL, 1, 'US', 'OWNED', 'QUARANTINE')
        `.execute(trx);
        await sql`
          INSERT INTO gereji_anga_certificates (tenant_id, stock_unit_id, type, form_number)
          VALUES (${tenantAnga}::uuid, ${unitNormal}::uuid, 'FAA_8130_3', '8130-TZ-2026-01')
        `.execute(trx);
        await sql`
          INSERT INTO gereji_anga_hire_reservations (id, tenant_id, stock_unit_id, status, start_date, end_date, notes)
          VALUES (${resId}::uuid, ${tenantAnga}::uuid, ${unitNormal}::uuid, 'confirmed', now(), now() + interval '3 days', 'Open ANGA reservation')
        `.execute(trx);
        await sql`
          INSERT INTO gereji_anga_rfqs (id, tenant_id, number, status)
          VALUES (${rfqId}::uuid, ${tenantAnga}::uuid, 'RFQ-REH-01', 'quoted')
        `.execute(trx);
        await sql`
          INSERT INTO gereji_anga_quotes (id, tenant_id, rfq_id, number, status, total_minor)
          VALUES (${quoteId}::uuid, ${tenantAnga}::uuid, ${rfqId}::uuid, 'QT-REH-01', 'sent', 450000)
        `.execute(trx);
      });

      const tokAnga = `test:${mgrAnga}:${tenantAnga}`;

      // 1. Run ANGA migration into unified tables
      const mig1 = await app.inject({
        method: 'POST',
        url: '/v1/gereji/unified-catalog/reconcile-anga',
        headers: { authorization: `Bearer ${tokAnga}` },
      });
      expect(mig1.statusCode, mig1.body).toBe(200);
      expect(mig1.json().migrated_now).toBe(2);
      expect(mig1.json().commitments_migrated).toBe(2);
      expect(mig1.json().source_quantity).toBe(6);
      expect(mig1.json().target_quantity).toBe(6);
      expect(mig1.json().source_prohibited).toBe(1);
      expect(mig1.json().target_prohibited).toBe(1);
      expect(mig1.json().counts_match).toBe(true);

      // Idempotent second run migrates 0 duplicates
      const mig2 = await app.inject({
        method: 'POST',
        url: '/v1/gereji/unified-catalog/reconcile-anga',
        headers: { authorization: `Bearer ${tokAnga}` },
      });
      expect(mig2.statusCode).toBe(200);
      expect(mig2.json().migrated_now).toBe(0);

      // Reconcile identifiers, quantities, restrictions, commitments & money
      const recRes = await app.inject({
        method: 'GET',
        url: '/v1/gereji/unified-catalog/reconciliation',
        headers: { authorization: `Bearer ${tokAnga}` },
      });
      expect(recRes.statusCode).toBe(200);
      const rec = recRes.json().reconciliation;
      expect(rec.all_reconciled).toBe(true);
      expect(rec.anga_stock_units_count).toBe(2);
      expect(rec.migrated_anga_units_count).toBe(2);
      expect(rec.anga_open_commitments_count).toBe(1);
      expect(rec.migrated_open_commitments_count).toBe(2); // 1 reservation + 1 quarantine hold
      expect(rec.anga_quotes_total_minor).toBe('450000');

      const unitsList = await app.inject({
        method: 'GET',
        url: '/v1/gereji/unified-catalog/units?industry_key=aviation',
        headers: { authorization: `Bearer ${tokAnga}` },
      });
      const migratedProhib = unitsList.json().units.find((u: any) => u.serial_number === 'SN-BAD-01');
      expect(migratedProhib?.prohibited_flag).toBe(true);
      const migratedNormal = unitsList.json().units.find((u: any) => u.sku === 'MS-21044-N4');
      expect(migratedNormal?.certificate_ref).toBe('8130-TZ-2026-01');
      expect(Number(migratedNormal?.stock_quantity)).toBe(5);

      // 2. Rollback rehearsal removes ONLY migrated unified records and leaves legacy source tables 100% intact
      const rbRes = await app.inject({
        method: 'POST',
        url: '/v1/gereji/unified-catalog/rollback-anga',
        headers: { authorization: `Bearer ${tokAnga}` },
      });
      expect(rbRes.statusCode, rbRes.body).toBe(200);
      expect(rbRes.json().rolled_back_units).toBe(2);
      expect(rbRes.json().rolled_back_commitments).toBe(2);
      expect(rbRes.json().source_units_preserved).toBe(2);

      const postRbRec = await app.inject({
        method: 'GET',
        url: '/v1/gereji/unified-catalog/reconciliation',
        headers: { authorization: `Bearer ${tokAnga}` },
      });
      expect(postRbRec.json().reconciliation.migrated_anga_units_count).toBe(0);
      expect(postRbRec.json().reconciliation.anga_stock_units_count).toBe(2);
    } finally {
      await sql`DELETE FROM tenants WHERE id = ${tenantAnga}::uuid`.execute(db).catch(() => {});
    }
  });
});
