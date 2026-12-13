import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { ensureStaffRoleTemplates } from '../services/staff-access.service.js';
import { authHeaders, createTestTenant, getApp, type TestTenant } from './helpers.js';

type App = Awaited<ReturnType<typeof getApp>>;

describe('Platform SuperAdmin Assisted Bookings (/v1/staff/bookings)', () => {
  let app: App;
  let P: TestTenant;
  let T1: TestTenant;
  let T2: TestTenant;
  let sa: { userId: string; token: string };
  let custId1: string;
  let genAssetId1: string;
  let techId1: string;
  let svcId1: string;
  let rentalUnit1: string;
  let otherAsset2: string;

  beforeAll(async () => {
    app = await getApp();
    await ensureStaffRoleTemplates();
    [P, T1, T2] = await Promise.all([
      createTestTenant('TENANT_ADMIN'),
      createTestTenant('ADMIN'),
      createTestTenant('ADMIN'),
    ]);

    sa = await P.addUser('SUPER_ADMIN');
    await dbPlatform.insertInto('staff_members').values({ user_id: sa.userId }).execute();
    const saRole = await dbPlatform.selectFrom('staff_roles').select('id').where('key', '=', 'superadmin').executeTakeFirstOrThrow();
    await dbPlatform.insertInto('staff_role_grants').values({ user_id: sa.userId, role_id: saRole.id, reason: 'assisted booking QA' }).execute();

    const tech = await T1.addUser('MECHANIC');
    techId1 = tech.userId;

    await withTenant(T1.tenantId, async (trx) => {
      custId1 = crypto.randomUUID();
      genAssetId1 = crypto.randomUUID();
      svcId1 = crypto.randomUUID();
      rentalUnit1 = crypto.randomUUID();

      await sql`
        INSERT INTO gereji_workspace_industries (tenant_id, industry_key, display_name, is_default, is_enabled)
        VALUES (${T1.tenantId}::uuid, 'generators', 'Power Generators', true, true)
      `.execute(trx);

      await sql`
        INSERT INTO customers (id, tenant_id, name, phone, email)
        VALUES (${custId1}::uuid, ${T1.tenantId}::uuid, 'Kilimanjaro Hospital Facility', '+255765111222', 'facility@kcmc.test')
      `.execute(trx);

      await sql`
        INSERT INTO gereji_assets (id, tenant_id, permanent_code, asset_class, industry_key, name, registration_or_hull, owner_customer_id, meter_type, current_meter, status)
        VALUES (${genAssetId1}::uuid, ${T1.tenantId}::uuid, 'GEN-SA-01', 'generator', 'generators', 'Perkins 250kVA Standby GenSet', 'GEN-MOSHI-01', ${custId1}::uuid, 'engine_hours', 1500, 'active')
      `.execute(trx);

      await sql`
        INSERT INTO gereji_service_catalog (id, tenant_id, industry_key, service_code, category, name, line_type, unit_label, currency, default_price, is_active)
        VALUES (${svcId1}::uuid, ${T1.tenantId}::uuid, 'generators', 'GEN-MOB-250', 'Preventive PM Servicing', 'Mobile 250-Hour GenSet Service', 'labour', 'visit', 'TZS', 295000, true)
      `.execute(trx);

      await sql`
        INSERT INTO gereji_transactable_units (id, tenant_id, sku, name, serial_number, industry_key, transaction_mode, availability_state, rental_daily_rate, deposit_amount)
        VALUES (${rentalUnit1}::uuid, ${T1.tenantId}::uuid, 'RNT-GEN-BAK', 'Backup 30kVA Mobile Generator', 'BKP-SN-99', 'generators', 'rental_only', 'available', 180000, 300000)
      `.execute(trx);
    });

    await withTenant(T2.tenantId, async (trx) => {
      const c2 = crypto.randomUUID();
      otherAsset2 = crypto.randomUUID();
      await sql`INSERT INTO customers (id, tenant_id, name) VALUES (${c2}::uuid, ${T2.tenantId}::uuid, 'Tenant 2 Hospital')`.execute(trx);
      await sql`INSERT INTO gereji_assets (id, tenant_id, permanent_code, asset_class, industry_key, name, owner_customer_id) VALUES (${otherAsset2}::uuid, ${T2.tenantId}::uuid, 'GEN-T2-99', 'generator', 'generators', 'Tenant 2 Private GenSet', ${c2}::uuid)`.execute(trx);
    });
  }, 300_000);

  afterAll(async () => {
    for (const t of [T1, T2]) {
      if (!t) continue;
      await withTenant(t.tenantId, async (trx) => {
        await sql`DELETE FROM gereji_unit_commitments WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM gereji_booking_audit_log WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM gereji_service_bookings WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM gereji_service_catalog WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
      });
    }
    await Promise.all([P, T1, T2].map((t) => t?.cleanup()));
  }, 300_000);

  it('2 & 5 & 6. Superadmin explicitly selects a tenant, books mobile generator service with audit actor, rejects cross-tenant asset, and releases rental on cancel', async () => {
    const ctxRes = await app.inject({
      method: 'GET',
      url: `/v1/staff/bookings/tenant/${T1.tenantId}/context?customer_id=${custId1}&asset_id=${genAssetId1}`,
      headers: authHeaders(sa.token),
    });
    expect(ctxRes.statusCode, ctxRes.body).toBe(200);
    const ctxData = ctxRes.json();
    expect(ctxData.tenant.id).toBe(T1.tenantId);
    expect(ctxData.services.some((s: any) => s.id === svcId1)).toBe(true);

    // Cross-tenant asset reference inside Tenant 1 request must be rejected cleanly
    const crossRes = await app.inject({
      method: 'POST',
      url: '/v1/staff/bookings',
      headers: authHeaders(sa.token),
      payload: {
        tenant_id: T1.tenantId,
        customer_id: custId1,
        asset_id: otherAsset2,
        industry_key: 'generators',
        requested_tasks: [{ title: 'Should fail cross-tenant' }],
      },
    });
    expect(crossRes.statusCode).toBe(404);
    expect(JSON.stringify(crossRes.json())).not.toContain('Tenant 2');

    // Superadmin creates mobile generator booking using Tenant 1's pricing, provider & backup rental unit
    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/staff/bookings',
      headers: authHeaders(sa.token),
      payload: {
        tenant_id: T1.tenantId,
        customer_id: custId1,
        asset_id: genAssetId1,
        industry_key: 'generators',
        selected_service_ids: [svcId1],
        booking_channel: 'platform_support',
        service_location_type: 'mobile_site',
        mobile_site_address: 'KCMC East Wing Substation, Moshi',
        preferred_date: new Date(Date.now() + 48 * 3600_000).toISOString(),
        assigned_provider_id: techId1,
        service_contact_name: 'Eng. Mwangi (Facility)',
        service_contact_phone: '+255765111222',
        customer_instructions: 'Bring heavy-duty fuel filter and load-bank clamp.',
        staff_only_notes: 'Escalated by platform support case.',
        reserved_rentals: [{ unit_id: rentalUnit1 }],
      },
    });
    expect(createRes.statusCode, createRes.body).toBe(201);
    const bk = createRes.json().booking;
    expect(bk.acting_staff_user_id).toBe(sa.userId);
    expect(bk.acting_staff_scope).toBe('platform_superadmin');
    expect(bk.service_location_type).toBe('mobile_site');
    expect(bk.mobile_site_address).toContain('KCMC East Wing');
    expect(Number(bk.customer_estimate_total)).toBe(295000);

    // Audit trail inside booking identifies platform SuperAdmin actor
    const auditRes = await app.inject({
      method: 'GET',
      url: `/v1/staff/bookings/${bk.id}/audit?tenant_id=${T1.tenantId}`,
      headers: authHeaders(sa.token),
    });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json().audit[0].actor_scope).toBe('platform_superadmin');
    expect(auditRes.json().audit[0].actor_user_id).toBe(sa.userId);

    // Superadmin cancels booking and releases the backup rental generator
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/v1/staff/bookings/${bk.id}/transition`,
      headers: authHeaders(sa.token),
      payload: { tenant_id: T1.tenantId, action: 'cancel', reason: 'Generator back online' },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().booking.status).toBe('cancelled');

    const unitState = await withTenant(T1.tenantId, async (trx) =>
      (await sql<{ availability_state: string }>`SELECT availability_state FROM gereji_transactable_units WHERE tenant_id = ${T1.tenantId}::uuid AND id = ${rentalUnit1}::uuid`.execute(trx)).rows[0]?.availability_state,
    );
    expect(unitState).toBe('available');
  });
});
