import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { sql } from 'kysely';
import { buildGulaxApi } from '../index.js';
import { db, pool, withTenant } from '../db/client.js';

/**
 * Integration tests for Customer Digital Service Cards at scale and across
 * ownership transfers:
 *  1. Lifetime interval continuity (0 -> 100,000 km every 2,000 km)
 *  2. Server-side pagination, search, and odometer range filtering
 *  3. Ownership transfer privacy isolation (inherited cards with redacted
 *     prior-owner customer_id; bookings & reminders never leak across owners;
 *     prior-owner read-only archive)
 */
const DB_AVAILABLE = await pool
  .query('SELECT 1')
  .then(() => true)
  .catch(() => false);

describe.skipIf(!DB_AVAILABLE)('Customer Portal: Scale, Continuity & Ownership Transfer', () => {
  let app: Awaited<ReturnType<typeof buildGulaxApi>>;
  const tenantId = crypto.randomUUID();
  const user1Id = crypto.randomUUID();
  const user2Id = crypto.randomUUID();
  const cust1Id = crypto.randomUUID();
  const cust2Id = crypto.randomUUID();
  const assetId = crypto.randomUUID();
  let tokCust1 = '';
  let tokCust2 = '';

  beforeAll(async () => {
    app = await buildGulaxApi({
      resolveIdentity: async (token) => {
        const [tag, sub, tenant_id] = token.split(':');
        if (tag !== 'test' || !sub || !tenant_id) return { ok: false, status: 401, error: 'Invalid test token' };
        const user = await withTenant(tenant_id, async (trx) => (await sql<{ role: string; name: string; email: string }>`
          SELECT role, name, email FROM users WHERE tenant_id = ${tenant_id}::uuid AND id = ${sub}::uuid
        `.execute(trx)).rows[0]);
        if (!user) return { ok: false, status: 401, error: 'Unknown user' };
        return { ok: true, identity: { sub, tenant_id, role: user.role.toUpperCase(), email: user.email, name: user.name, scopes: null } };
      },
    });
    await app.ready();

    await sql`INSERT INTO tenants (id, name, slug, country) VALUES (${tenantId}::uuid, 'Portal Test Tenant', ${`portal-${tenantId.slice(0, 8)}`}, 'TZ')`.execute(db);
    await withTenant(tenantId, async (trx) => {
      await sql`
        INSERT INTO users (id, tenant_id, email, name, role, password_hash)
        VALUES
          (${user1Id}::uuid, ${tenantId}::uuid, ${`c1-${tenantId.slice(0, 6)}@test.local`}, 'Owner One', 'CUSTOMER', 'x'),
          (${user2Id}::uuid, ${tenantId}::uuid, ${`c2-${tenantId.slice(0, 6)}@test.local`}, 'Owner Two', 'CUSTOMER', 'x')
      `.execute(trx);
    });

    await withTenant(tenantId, async (trx) => {
      await sql`
        INSERT INTO customers (id, tenant_id, name, phone, email)
        VALUES
          (${cust1Id}::uuid, ${tenantId}::uuid, 'Owner One', '+255700111111', 'o1@test.local'),
          (${cust2Id}::uuid, ${tenantId}::uuid, 'Owner Two', '+255700222222', 'o2@test.local')
      `.execute(trx);

      await sql`
        INSERT INTO gulax_profiles (tenant_id, user_id, profile_type, display_name, status, customer_id)
        VALUES
          (${tenantId}::uuid, ${user1Id}::uuid, 'customer', 'Owner One', 'active', ${cust1Id}::uuid),
          (${tenantId}::uuid, ${user2Id}::uuid, 'customer', 'Owner Two', 'active', ${cust2Id}::uuid)
      `.execute(trx);

      // Asset currently owned by Owner Two after transfer from Owner One
      await sql`
        INSERT INTO gulax_assets (id, tenant_id, permanent_code, owner_customer_id, name, asset_class, industry_key, registration_or_hull, meter_type, current_meter, status)
        VALUES (${assetId}::uuid, ${tenantId}::uuid, ${`AST-${tenantId.slice(0, 6)}`}, ${cust2Id}::uuid, 'Toyota Land Cruiser', 'car', 'cars', 'T 999 GLX', 'km', 100000, 'active')
      `.execute(trx);

      // Accepted ownership transfer from Owner One -> Owner Two at 2025-06-01 (after 60,000 km)
      await sql`
        INSERT INTO gulax_asset_transfers (tenant_id, asset_id, from_customer_id, to_customer_id, status, encumbrance_cleared, initiated_by, accepted_by, completed_at)
        VALUES (${tenantId}::uuid, ${assetId}::uuid, ${cust1Id}::uuid, ${cust2Id}::uuid, 'accepted', true, ${user1Id}::uuid, ${user2Id}::uuid, '2025-06-01T12:00:00Z'::timestamptz)
      `.execute(trx);

      // 51 service cards from 0 km to 100,000 km in exact 2,000 km increments:
      // Cards 0..30 (0..60,000 km) under Owner One (before 2025-06-01)
      // Cards 31..50 (62,000..100,000 km) under Owner Two (after 2025-06-01)
      const baseTime = new Date('2024-01-01T09:00:00Z').getTime();
      for (let i = 0; i <= 50; i++) {
        const km = i * 2000;
        const ownerCust = i <= 30 ? cust1Id : cust2Id;
        const dt = i <= 30
          ? new Date(baseTime + i * 15 * 86_400_000).toISOString()
          : new Date(new Date('2025-06-15T09:00:00Z').getTime() + (i - 31) * 15 * 86_400_000).toISOString();
        await sql`
          INSERT INTO gulax_digital_service_cards (
            tenant_id, card_number, asset_id, customer_id, provider_name,
            service_date, meter_reading, meter_unit, signed_off_name, signed_off_at
          ) VALUES (
            ${tenantId}::uuid, ${`DSC-${String(i + 1).padStart(4, '0')}`}, ${assetId}::uuid, ${ownerCust}::uuid,
            'Kijitonyama Auto Centre', ${dt}::timestamptz, ${km}, 'km', 'Lead Tech', ${dt}::timestamptz
          )
        `.execute(trx);
      }

      // Owner One's private pre-transfer booking & reminder (must NOT leak to Owner Two)
      await sql`
        INSERT INTO gulax_service_bookings (
          tenant_id, booking_number, customer_id, asset_id, status,
          service_contact_name, service_contact_phone, customer_instructions, currency
        ) VALUES (
          ${tenantId}::uuid, 'BK-OLD-001', ${cust1Id}::uuid, ${assetId}::uuid, 'completed',
          'Owner One Private', '+255700111111', 'Secret gate code 1234', 'TZS'
        )
      `.execute(trx);

      await sql`
        INSERT INTO gulax_service_reminders (
          tenant_id, asset_id, customer_id, reminder_kind, trigger_reason, delivery_state, dedupe_key
        ) VALUES (
          ${tenantId}::uuid, ${assetId}::uuid, ${cust1Id}::uuid, 'manual', 'Old owner reminder', 'sent', ${`rem-${tenantId.slice(0, 8)}`}
        )
      `.execute(trx);
    });

    tokCust1 = `test:${user1Id}:${tenantId}`;
    tokCust2 = `test:${user2Id}:${tenantId}`;
  });

  afterAll(async () => {
    await withTenant(tenantId, async (trx) => {
      await sql`DELETE FROM gulax_service_reminders WHERE tenant_id = ${tenantId}::uuid`.execute(trx);
      await sql`DELETE FROM gulax_service_bookings WHERE tenant_id = ${tenantId}::uuid`.execute(trx);
      await sql`DELETE FROM gulax_digital_service_cards WHERE tenant_id = ${tenantId}::uuid`.execute(trx);
      await sql`DELETE FROM gulax_asset_transfers WHERE tenant_id = ${tenantId}::uuid`.execute(trx);
      await sql`DELETE FROM gulax_assets WHERE tenant_id = ${tenantId}::uuid`.execute(trx);
      await sql`DELETE FROM gulax_profiles WHERE tenant_id = ${tenantId}::uuid`.execute(trx);
      await sql`DELETE FROM customers WHERE tenant_id = ${tenantId}::uuid`.execute(trx);
      await sql`DELETE FROM users WHERE tenant_id = ${tenantId}::uuid`.execute(trx);
    });
    await sql`DELETE FROM tenants WHERE id = ${tenantId}::uuid`.execute(db);
    await app.close();
  });

  it('computes 100% lifetime 2,000 km continuity and paginates/filters server-side', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/v1/gulax/customer-portal?asset_id=${assetId}&page=1&page_size=10`,
      headers: { authorization: `Bearer ${tokCust2}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(body.service_cards).toHaveLength(10);
    expect(body.cards_pagination).toEqual({ page: 1, page_size: 10, total: 51, total_pages: 6 });

    expect(body.continuity).toBeTruthy();
    expect(body.continuity.total_cards).toBe(51);
    expect(body.continuity.first_meter).toBe(0);
    expect(body.continuity.latest_meter).toBe(100000);
    expect(body.continuity.distance_covered).toBe(100000);
    expect(body.continuity.expected_interval).toBe(2000);
    expect(body.continuity.avg_interval).toBe(2000);
    expect(body.continuity.compliance_pct).toBe(100);
    expect(body.continuity.rollback_count).toBe(0);
    expect(body.continuity.ownership_count).toBe(2);
    expect(body.continuity.ownership_transfers).toHaveLength(1);
    expect(body.continuity.ownership_transfers[0].meter_at_transfer).toBe(60000);

    // Filter by km range (0..4,000 km -> 3 cards: 0, 2000, 4000)
    const rangeRes = await app.inject({
      method: 'GET',
      url: `/v1/gulax/customer-portal?asset_id=${assetId}&min_km=0&max_km=4000&page=1&page_size=20`,
      headers: { authorization: `Bearer ${tokCust2}` },
    });
    expect(rangeRes.statusCode).toBe(200);
    expect(rangeRes.json().cards_pagination.total).toBe(3);

    // Search by exact card number
    const searchRes = await app.inject({
      method: 'GET',
      url: `/v1/gulax/customer-portal?search=DSC-0001`,
      headers: { authorization: `Bearer ${tokCust2}` },
    });
    expect(searchRes.statusCode).toBe(200);
    const found = searchRes.json().service_cards;
    expect(found).toHaveLength(1);
    expect(found[0].card_number).toBe('DSC-0001');
    // Inherited card from Owner One must have customer_id redacted for Owner Two
    expect(found[0].prior_owner_record).toBe(true);
    expect(found[0].customer_id).toBeNull();
  });

  it('isolates prior-owner bookings/reminders after transfer and supports read-only archive for prior owner', async () => {
    // Owner Two must NOT see Owner One's booking or reminder
    const res2 = await app.inject({
      method: 'GET',
      url: '/v1/gulax/customer-portal',
      headers: { authorization: `Bearer ${tokCust2}` },
    });
    expect(res2.statusCode).toBe(200);
    const b2 = res2.json();
    expect(b2.bookings).toHaveLength(0);
    expect(b2.reminders).toHaveLength(0);

    // Owner One without include_prior_owned sees 0 active assets, but prior_owned_count = 1
    const res1Default = await app.inject({
      method: 'GET',
      url: '/v1/gulax/customer-portal',
      headers: { authorization: `Bearer ${tokCust1}` },
    });
    expect(res1Default.statusCode).toBe(200);
    expect(res1Default.json().assets).toHaveLength(0);
    expect(res1Default.json().prior_owned_count).toBe(1);

    // Owner One with include_prior_owned=true sees ONLY their 31 pre-transfer cards (0..60,000 km), read-only
    const res1Archive = await app.inject({
      method: 'GET',
      url: '/v1/gulax/customer-portal?include_prior_owned=true&page=1&page_size=50',
      headers: { authorization: `Bearer ${tokCust1}` },
    });
    expect(res1Archive.statusCode).toBe(200);
    const b1 = res1Archive.json();
    expect(b1.assets).toHaveLength(1);
    expect(b1.assets[0].ownership_status).toBe('prior_owner');
    expect(b1.cards_pagination.total).toBe(31);
    expect(b1.continuity.latest_meter).toBe(60000);
    expect(b1.bookings).toHaveLength(0);
    expect(b1.reminders).toHaveLength(0);
  });
});
