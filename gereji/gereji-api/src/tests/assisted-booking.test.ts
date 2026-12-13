import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { buildGulaxApi } from '../index.js';
import { db, pool, withTenant } from '../db/client.js';

const DB_AVAILABLE = await pool
  .query('SELECT 1')
  .then(() => true)
  .catch(() => false);

describe.skipIf(!DB_AVAILABLE)('Assisted Booking Acceptance Tests (Workspace Admin, Fleet & Concurrency)', () => {
  let app: Awaited<ReturnType<typeof buildGulaxApi>>;

  const tenantA = crypto.randomUUID();
  const tenantB = crypto.randomUUID();
  const adminA = crypto.randomUUID();
  const fundiA = crypto.randomUUID();
  const custUserA = crypto.randomUUID();
  const fleetRepUserA = crypto.randomUUID();
  const ownerB = crypto.randomUUID();

  const customerA = crypto.randomUUID();
  const customerB = crypto.randomUUID();
  const motoAssetA = crypto.randomUUID();
  const fleetCarAssetA = crypto.randomUUID();
  const otherTenantAssetB = crypto.randomUUID();
  const overdueMotoTaskId = crypto.randomUUID();
  const overdueRaceTaskId = crypto.randomUUID();
  const branchA = crypto.randomUUID();
  const partUnitId = crypto.randomUUID();
  const rentalUnitId = crypto.randomUUID();

  beforeAll(async () => {
    app = await buildGulaxApi({
      resolveIdentity: async (token) => {
        const [, sub, tid] = token.split(':');
        if (!sub || !tid) return { ok: false, status: 401, error: 'Bad token' };
        const user = await withTenant(tid, async (trx) =>
          (await sql<{ role: string; name: string; email: string }>`
            SELECT role, name, email FROM users WHERE tenant_id = ${tid}::uuid AND id = ${sub}::uuid
          `.execute(trx)).rows[0],
        );
        if (!user) return { ok: false, status: 401, error: 'Unknown user' };
        return {
          ok: true,
          identity: {
            sub,
            tenant_id: tid,
            role: user.role.toUpperCase(),
            email: user.email,
            name: user.name,
            scopes: null,
          },
        };
      },
    });
    await app.ready();

    await sql`
      INSERT INTO tenants (id, name, slug, country) VALUES
        (${tenantA}::uuid, 'Assisted Booking Garage A', ${'ab-a-' + tenantA.slice(0, 8)}, 'TZ'),
        (${tenantB}::uuid, 'Assisted Booking Garage B', ${'ab-b-' + tenantB.slice(0, 8)}, 'TZ')
    `.execute(db);

    for (const [uid, tid, name, role] of [
      [adminA, tenantA, 'Grace Workshop Admin', 'OWNER'],
      [fundiA, tenantA, 'Juma Fundi', 'INDEPENDENT_FUNDI'],
      [custUserA, tenantA, 'Amina Customer', 'CUSTOMER'],
      [fleetRepUserA, tenantA, 'Azam Fleet Approver', 'FLEET_REP'],
      [ownerB, tenantB, 'Tenant B Owner', 'OWNER'],
    ] as const) {
      await withTenant(tid, async (trx) => {
        await sql`
          INSERT INTO users (id, tenant_id, email, name, password_hash, role)
          VALUES (${uid}::uuid, ${tid}::uuid, ${`${uid}@ab.test`}, ${name}, 'hash', ${role})
        `.execute(trx);
      });
    }

    await withTenant(tenantA, async (trx) => {
      await sql`
        INSERT INTO gereji_workspace_industries (tenant_id, industry_key, display_name, is_default, is_enabled)
        VALUES
          (${tenantA}::uuid, 'cars', 'Cars & Light Vehicles', true, true),
          (${tenantA}::uuid, 'motorcycles', 'Motorcycles', false, true)
      `.execute(trx);

      await sql`
        INSERT INTO locations (id, tenant_id, code, name, type, city, country)
        VALUES (${branchA}::uuid, ${tenantA}::uuid, 'MAIN', 'Kariakoo Main Bay', 'branch', 'Dar es Salaam', 'TZ')
      `.execute(trx);

      await sql`
        INSERT INTO customers (id, tenant_id, name, phone, email)
        VALUES (${customerA}::uuid, ${tenantA}::uuid, 'Amina Motors Customer', '+255712000101', 'amina@ab.test')
      `.execute(trx);

      await sql`
        INSERT INTO gereji_profiles (tenant_id, user_id, profile_type, display_name, phone, email, customer_id, status)
        VALUES
          (${tenantA}::uuid, ${custUserA}::uuid, 'customer', 'Amina Motors Customer', '+255712000101', 'amina@ab.test', ${customerA}::uuid, 'active'),
          (${tenantA}::uuid, ${fundiA}::uuid, 'independent_fundi', 'Juma Fundi', '+255712000202', 'juma@ab.test', null, 'active'),
          (${tenantA}::uuid, ${fleetRepUserA}::uuid, 'fleet_rep', 'Azam Fleet Approver', '+255712000303', 'fleet@ab.test', null, 'active')
      `.execute(trx);

      await sql`
        INSERT INTO gereji_assets (id, tenant_id, permanent_code, asset_class, industry_key, name, registration_or_hull, owner_customer_id, meter_type, current_meter, status)
        VALUES
          (${motoAssetA}::uuid, ${tenantA}::uuid, 'AB-MOTO-01', 'motorcycle', 'motorcycles', 'Honda Boxer BM150', 'MC 101 TZ', ${customerA}::uuid, 'km', 12400, 'active'),
          (${fleetCarAssetA}::uuid, ${tenantA}::uuid, 'AB-FLEET-01', 'car', 'cars', 'Toyota Hilux Fleet 4x4', 'T 800 FLX', ${customerA}::uuid, 'km', 58000, 'active')
      `.execute(trx);

      await sql`
        INSERT INTO gereji_fleet_authorizations (tenant_id, fleet_rep_user_id, customer_id, asset_id, can_view_history, can_approve_estimates, can_book_service, status)
        VALUES (${tenantA}::uuid, ${fleetRepUserA}::uuid, ${customerA}::uuid, ${fleetCarAssetA}::uuid, true, true, true, 'active')
      `.execute(trx);

      await sql`
        INSERT INTO gereji_asset_service_items (id, tenant_id, asset_id, task_code, title, meter_unit, interval_days, interval_meter, status, due_reason)
        VALUES
          (${overdueMotoTaskId}::uuid, ${tenantA}::uuid, ${motoAssetA}::uuid, 'MOTO-OIL-5K', 'Overdue 5,000 km Oil & Chain Service', 'km', 90, 5000, 'overdue', 'Overdue by 1,200 km'),
          (${overdueRaceTaskId}::uuid, ${tenantA}::uuid, ${motoAssetA}::uuid, 'MOTO-BRK-RACE', 'Overdue Front Brake Shoe Replacement', 'km', 180, 10000, 'overdue', 'Overdue brake check')
      `.execute(trx);

      await sql`
        INSERT INTO gereji_transactable_units (id, tenant_id, sku, name, serial_number, industry_key, compatible_industries, transaction_mode, availability_state, stock_quantity, sale_price, rental_daily_rate, deposit_amount)
        VALUES
          (${partUnitId}::uuid, ${tenantA}::uuid, 'PRT-OIL-KIT', 'Motorcycle Service Kit', 'KIT-SN-001', 'motorcycles', '["motorcycles"]'::jsonb, 'sale_only', 'available', 1, 35000, 0, 0),
          (${rentalUnitId}::uuid, ${tenantA}::uuid, 'RNT-LOANER-01', 'Loaner Compression Tester & Stand', 'RNT-SN-001', 'motorcycles', '["motorcycles","cars"]'::jsonb, 'rental_only', 'available', 1, 0, 25000, 50000)
      `.execute(trx);
    });

    await withTenant(tenantB, async (trx) => {
      await sql`INSERT INTO customers (id, tenant_id, name) VALUES (${customerB}::uuid, ${tenantB}::uuid, 'Tenant B Confidential Customer')`.execute(trx);
      await sql`INSERT INTO gereji_assets (id, tenant_id, permanent_code, asset_class, industry_key, name, owner_customer_id) VALUES (${otherTenantAssetB}::uuid, ${tenantB}::uuid, 'TB-CAR-01', 'car', 'cars', 'Tenant B Private Sedan', ${customerB}::uuid)`.execute(trx);
    });
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await withTenant(tenantA, async (trx) => {
      await sql`DELETE FROM gereji_unit_commitments WHERE tenant_id = ${tenantA}::uuid`.execute(trx);
      await sql`DELETE FROM gereji_booking_audit_log WHERE tenant_id = ${tenantA}::uuid`.execute(trx);
      await sql`DELETE FROM gereji_service_bookings WHERE tenant_id = ${tenantA}::uuid`.execute(trx);
    });
    await sql`DELETE FROM tenants WHERE id IN (${tenantA}::uuid, ${tenantB}::uuid)`.execute(db);
  }, 60000);

  it('1. Workspace admin books an overdue motorcycle service by phone; visible to customer & provider while task remains due', async () => {
    const slotStart = new Date(Date.now() + 26 * 3600_000).toISOString();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/gereji/bookings',
      headers: { authorization: `Bearer test:${adminA}:${tenantA}` },
      payload: {
        customer_id: customerA,
        asset_id: motoAssetA,
        industry_key: 'motorcycles',
        primary_service_item_id: overdueMotoTaskId,
        requested_tasks: [{ service_item_id: overdueMotoTaskId, title: 'Overdue 5,000 km Oil & Chain Service' }],
        booking_channel: 'phone',
        service_location_type: 'branch',
        branch_id: branchA,
        preferred_date: slotStart,
        assigned_provider_id: fundiA,
        service_contact_name: 'Amina Rider',
        service_contact_phone: '+255712000101',
        customer_instructions: 'Customer hears chain rattle on deceleration.',
        staff_only_notes: 'VIP discount check needed internally — do not show customer.',
        verbal_approval: { scope: 'Routine oil + chain service', amount: 45000, channel: 'phone' },
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    const created = res.json().booking;
    expect(created.booking_channel).toBe('phone');
    expect(created.acting_staff_user_id).toBe(adminA);
    expect(created.acting_staff_role).toBe('OWNER');
    expect(created.primary_service_item_id).toBe(overdueMotoTaskId);
    expect(created.approval_state).toBe('verbal_recorded');
    expect(created.invoice_id).toBeNull();

    // Customer portal sees the booking and customer instructions, NEVER staff_only_notes
    const custView = await app.inject({
      method: 'GET',
      url: '/v1/gereji/bookings',
      headers: { authorization: `Bearer test:${custUserA}:${tenantA}` },
    });
    expect(custView.statusCode).toBe(200);
    const custBk = custView.json().bookings.find((b: any) => b.id === created.id);
    expect(custBk).toBeTruthy();
    expect(custBk.customer_instructions).toContain('chain rattle');
    expect(custBk.staff_only_notes).toBeUndefined();
    expect(custBk.internal_notes).toBeUndefined();

    // Provider work queue sees who requested it and whom to contact
    const provView = await app.inject({
      method: 'GET',
      url: '/v1/gereji/bookings',
      headers: { authorization: `Bearer test:${fundiA}:${tenantA}` },
    });
    expect(provView.statusCode).toBe(200);
    const provBk = provView.json().bookings.find((b: any) => b.id === created.id);
    expect(provBk.acting_staff_name).toBe('Grace Workshop Admin');
    expect(provBk.service_contact_name).toBe('Amina Rider');

    // Maintenance item remains overdue until actual service completion
    const itemStatus = await withTenant(tenantA, async (trx) =>
      (await sql<{ status: string }>`SELECT status FROM gereji_asset_service_items WHERE tenant_id = ${tenantA}::uuid AND id = ${overdueMotoTaskId}::uuid`.execute(trx)).rows[0]?.status,
    );
    expect(itemStatus).toBe('overdue');
  });

  it('3. Admin books for a fleet driver whose company pays, routing financial approval to authorized fleet approver', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/gereji/bookings',
      headers: { authorization: `Bearer test:${adminA}:${tenantA}` },
      payload: {
        customer_id: customerA,
        asset_id: fleetCarAssetA,
        industry_key: 'cars',
        requested_tasks: [{ title: 'Fleet suspension knock check' }],
        booking_channel: 'walk_in',
        service_location_type: 'branch',
        branch_id: branchA,
        preferred_date: new Date(Date.now() + 40 * 3600_000).toISOString(),
        assigned_provider_id: fundiA,
        service_contact_name: 'Hassan Driver',
        service_contact_phone: '+255755999111',
        financial_approver_user_id: fleetRepUserA,
        requires_customer_confirmation: true,
        customer_estimate_total: 185000,
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    const bk = res.json().booking;
    expect(bk.service_contact_name).toBe('Hassan Driver');
    expect(bk.financial_approver_user_id).toBe(fleetRepUserA);
    expect(bk.approval_state).toBe('pending_fleet_approver');
    expect(res.json().notifications.some((n: any) => n.recipient_kind === 'fleet_approver')).toBe(true);

    // Fleet approver sees the booking and can approve an estimate sent by the provider
    await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${bk.id}/transition`,
      headers: { authorization: `Bearer test:${fundiA}:${tenantA}` },
      payload: { action: 'accept' },
    });
    await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${bk.id}/transition`,
      headers: { authorization: `Bearer test:${fundiA}:${tenantA}` },
      payload: { action: 'send_estimate', customer_estimate_total: 185000 },
    });
    const approved = await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${bk.id}/transition`,
      headers: { authorization: `Bearer test:${fleetRepUserA}:${tenantA}` },
      payload: { action: 'approve_estimate' },
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().booking.estimate_status).toBe('approved');
    expect(approved.json().booking.approval_state).toBe('approved');
  });

  it('4. Concurrent admin + customer booking for the same due task yields one success and a clear conflict reference', async () => {
    const slot = new Date(Date.now() + 72 * 3600_000).toISOString();
    const [rAdmin, rCust] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/v1/gereji/bookings',
        headers: { authorization: `Bearer test:${adminA}:${tenantA}` },
        payload: {
          customer_id: customerA,
          asset_id: motoAssetA,
          industry_key: 'motorcycles',
          primary_service_item_id: overdueRaceTaskId,
          requested_tasks: [{ service_item_id: overdueRaceTaskId, title: 'Overdue Front Brake Shoe Replacement' }],
          preferred_date: slot,
        },
      }),
      app.inject({
        method: 'POST',
        url: '/v1/gereji/bookings',
        headers: { authorization: `Bearer test:${custUserA}:${tenantA}` },
        payload: {
          customer_id: customerA,
          asset_id: motoAssetA,
          industry_key: 'motorcycles',
          primary_service_item_id: overdueRaceTaskId,
          requested_tasks: [{ service_item_id: overdueRaceTaskId, title: 'Overdue Front Brake Shoe Replacement' }],
          preferred_date: slot,
        },
      }),
    ]);

    const statuses = [rAdmin.statusCode, rCust.statusCode].sort();
    expect(statuses).toEqual([201, 409]);
    const conflictRes = rAdmin.statusCode === 409 ? rAdmin : rCust;
    const winnerRes = rAdmin.statusCode === 201 ? rAdmin : rCust;
    expect(conflictRes.json().existing_booking?.booking_number).toBe(winnerRes.json().booking.booking_number);
  });

  it('5. Cross-tenant asset reference is rejected without exposing tenant B customer data', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/gereji/bookings',
      headers: { authorization: `Bearer test:${adminA}:${tenantA}` },
      payload: {
        customer_id: customerA,
        asset_id: otherTenantAssetB,
        industry_key: 'cars',
        requested_tasks: [{ title: 'Attempt cross-tenant booking' }],
      },
    });
    expect(res.statusCode).toBe(404);
    expect(JSON.stringify(res.json())).not.toContain('Tenant B');
  });

  it('6. Cancelling an assisted booking with reserved part & rental releases stock, retains audit, and leaves task due', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/gereji/bookings',
      headers: { authorization: `Bearer test:${adminA}:${tenantA}` },
      payload: {
        customer_id: customerA,
        asset_id: motoAssetA,
        industry_key: 'motorcycles',
        requested_tasks: [{ title: 'Full motorcycle kit + loaner booking' }],
        preferred_date: new Date(Date.now() + 96 * 3600_000).toISOString(),
        reserved_parts: [{ unit_id: partUnitId, quantity: 1 }],
        reserved_rentals: [{ unit_id: rentalUnitId }],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const booking = createRes.json().booking;

    // Verify units became reserved
    const statesDuring = await withTenant(tenantA, async (trx) =>
      (await sql<{ id: string; availability_state: string }>`
        SELECT id, availability_state FROM gereji_transactable_units WHERE tenant_id = ${tenantA}::uuid AND id IN (${partUnitId}::uuid, ${rentalUnitId}::uuid)
      `.execute(trx)).rows,
    );
    expect(statesDuring.every((u) => u.availability_state === 'reserved')).toBe(true);

    // Cancel booking
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/v1/gereji/bookings/${booking.id}/transition`,
      headers: { authorization: `Bearer test:${adminA}:${tenantA}` },
      payload: { action: 'cancel', reason: 'Customer postponed by phone' },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().booking.status).toBe('cancelled');

    // Units restored to available & commitments released
    const statesAfter = await withTenant(tenantA, async (trx) =>
      (await sql<{ availability_state: string }>`
        SELECT availability_state FROM gereji_transactable_units WHERE tenant_id = ${tenantA}::uuid AND id IN (${partUnitId}::uuid, ${rentalUnitId}::uuid)
      `.execute(trx)).rows,
    );
    expect(statesAfter.every((u) => u.availability_state === 'available')).toBe(true);

    // Audit history retains both created and cancel events
    const auditRes = await app.inject({
      method: 'GET',
      url: `/v1/gereji/bookings/${booking.id}/audit`,
      headers: { authorization: `Bearer test:${adminA}:${tenantA}` },
    });
    expect(auditRes.statusCode).toBe(200);
    const actions = auditRes.json().audit.map((a: any) => a.action);
    expect(actions).toContain('created');
    expect(actions).toContain('cancel');

    // Overdue task remains overdue
    const dueStatus = await withTenant(tenantA, async (trx) =>
      (await sql<{ status: string }>`SELECT status FROM gereji_asset_service_items WHERE tenant_id = ${tenantA}::uuid AND id = ${overdueRaceTaskId}::uuid`.execute(trx)).rows[0]?.status,
    );
    expect(dueStatus).toBe('overdue');
  });
});
