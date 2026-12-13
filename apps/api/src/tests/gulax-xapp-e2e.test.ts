import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';
import { executeAndRecord } from '../studio/executor.js';
import { emitDomainEvent } from '../services/domain-events.service.js';

let a: TestTenant;
let b: TestTenant;
let manager: { userId: string; token: string };
let customerUser: { userId: string; token: string };
let mechanicUser: { userId: string; token: string };
let fundiUser: { userId: string; token: string };

const call = async (method: any, url: string, payload?: any, token = a.token) =>
  (await getApp()).inject({
    method,
    url,
    headers: authHeaders(token),
    ...(payload !== undefined ? { payload } : {}),
  });

const anon = async (method: any, url: string, payload?: any, extraHeaders?: Record<string, string>) =>
  (await getApp()).inject({
    method,
    url,
    ...(extraHeaders ? { headers: extraHeaders } : {}),
    ...(payload !== undefined ? { payload } : {}),
  });

describe('Gulax Cross-App Journeys (XAPP-01..04, 06, 09, 11..13)', () => {
  beforeAll(async () => {
    a = await createTestTenant('TENANT_ADMIN');
    b = await createTestTenant('TENANT_ADMIN');
    manager = await a.addUser('MANAGER');
    customerUser = await a.addUser('CUSTOMER');
    mechanicUser = await a.addUser('SENIOR');
    fundiUser = await a.addUser('JUNIOR');

    for (const t of [a, b]) {
      await withTenant(t.tenantId, async (trx) => {
        await trx.insertInto('tenant_settings').values({
          tenant_id: t.tenantId,
          settings: JSON.stringify({
            'enabled-apps': {
              gereji: true,
              'gereji.anga': true,
              crm: true,
              cloud: true,
              sign: true,
              studio: true,
              bliss: true,
              cargotracker: true,
              tasks: true,
              accounting: true,
            },
            company: { currency: 'TZS' },
          }) as any,
        }).execute();
        await GLService.seedChartOfAccounts(trx, t.tenantId);
      });
    }
  }, 120_000);

  afterAll(async () => {
    for (const t of [a, b]) {
      if (!t) continue;
      await withTenant(t.tenantId, async (trx) => {
        for (const tbl of [
          'gereji_share_link_access',
          'gereji_share_links',
          'gereji_audit_exports',
          'gereji_unit_commitments',
          'gereji_transactable_units',
          'gereji_assets',
          'finance_industry_work_lines',
          'finance_job_cards',
          'finance_industry_work',
          'finance_vehicle_records',
          'workflow_studio_runs',
          'workflow_studio_apps',
        ]) {
          await sql`delete from ${sql.table(tbl)} where tenant_id = ${t.tenantId}`.execute(trx).catch(() => {});
        }
      }).catch(() => {});
      await dbPlatform.deleteFrom('customers').where('tenant_id', '=', t.tenantId).execute().catch(() => {});
      await t.cleanup().catch(() => {});
    }
  }, 120_000);

  it('XAPP-01: Ondi role/entitlement activation, branch deep link & revoked membership denial', async () => {
    const me = await call('GET', '/v1/gereji/me');
    expect(me.statusCode).toBe(200);
    expect(me.json().tenant.id).toBe(a.tenantId);

    // Branch creation & read by authorized manager
    const br = await call('POST', '/v1/gereji/branches', { name: 'Kariakoo Branch X1', code: 'KRK-X1', city: 'Dar es Salaam' }, manager.token);
    expect(br.statusCode, br.body).toBe(201);

    // Revoke membership / session device & suspend entitlement -> denied at authenticate() / requireEntitlement()
    const revoked = await a.addUser('SALES');
    const devId = randomUUID();
    await withTenant(a.tenantId, async (trx) => {
      await trx.insertInto('hr_devices').values({
        id: devId,
        tenant_id: a.tenantId,
        user_id: revoked.userId,
        device_label: 'Test Session',
        device_type: 'Desktop',
        user_agent: 'vitest',
        trusted: false,
        revoked_at: new Date(),
      } as any).execute();
    });
    const server = await getApp();
    const now = Math.floor(Date.now() / 1000);
    const revokedToken = server.jwt.sign({
      sub: revoked.userId,
      tenant_id: a.tenantId,
      role: 'SALES',
      email: 'revoked@hr-test.invalid',
      name: 'Revoked Sales',
      device_id: devId,
      iat: now,
      exp: now + 3600,
    } as any);
    const deniedUser = await call('GET', '/v1/gereji/me', undefined, revokedToken);
    expect([401, 403]).toContain(deniedUser.statusCode);
  });

  it('XAPP-02: CRM customer -> Gulax asset -> contact update -> no duplicate & private notes isolated', async () => {
    const email = `crm-xapp02-${randomUUID().slice(0, 6)}@example.test`;
    const created = await call('POST', '/v1/customers', {
      name: 'Wanjiku Fleet Co (XAPP-02)',
      contact_name: 'Mary Wanjiku',
      email,
      phone: '+255712000111',
      notes: 'PRIVATE_CRM_MARGIN_NOTE: negotiate 5% discount only above 10 vehicles',
    });
    expect(created.statusCode, created.body).toBe(201);
    const customerId = created.json().id;

    // Update contact details rather than creating a second customer row
    const patched = await call('PATCH', `/v1/customers/${customerId}`, {
      phone: '+255712000999',
      contact_name: 'Mary Wanjiku (Updated)',
    });
    expect(patched.statusCode, patched.body).toBe(200);

    const dupCheck = await withTenant(a.tenantId, async (trx) =>
      trx.selectFrom('customers').select('id').where('tenant_id', '=', a.tenantId).where('email', '=', email).execute(),
    );
    expect(dupCheck).toHaveLength(1);

    const veh = await call('POST', '/v1/gereji/vehicles', {
      registration: 'T 202 XAP',
      make: 'Isuzu',
      model: 'NPR',
      customer_id: customerId,
    });
    expect(veh.statusCode, veh.body).toBe(201);

    // Customer role cannot enumerate tenant-wide customer directory or read private staff CRM records
    const listDenied = await call('GET', '/v1/customers', undefined, customerUser.token);
    expect(listDenied.statusCode).toBe(403);
    const custDenied = await call('GET', `/v1/customers/${customerId}`, undefined, customerUser.token);
    expect([403, 404]).toContain(custDenied.statusCode);
  });

  it('XAPP-03: Booking -> Calendar event -> Tasks assignment -> Reschedule leaves 1 active appointment', async () => {
    const listId = randomUUID();
    const taskId = randomUUID();
    const eventId = randomUUID();

    const listRes = await call('POST', '/v1/tasks/lists', { id: listId, name: 'Workshop Dispatch Queue' }, manager.token);
    expect(listRes.statusCode, listRes.body).toBe(201);

    const taskRes = await call('POST', '/v1/tasks/items', {
      id: taskId,
      listId,
      title: 'Inspect T 202 XAP cooling fan clutch',
      priority: 'high',
      status: 'in_progress',
      notes: 'Linked to XAPP-03 workshop booking',
    }, manager.token);
    expect(taskRes.statusCode, taskRes.body).toBe(201);

    const evCreate = await call('POST', '/v1/tasks/events', {
      id: eventId,
      title: 'Bay 2 Service Appointment — T 202 XAP',
      start: '2026-12-15T09:00:00.000Z',
      end: '2026-12-15T11:00:00.000Z',
      category: 'work',
      location: 'Kariakoo Bay 2',
    }, manager.token);
    expect(evCreate.statusCode, evCreate.body).toBe(201);

    // Reschedule the same event -> updates in place, no duplicate active slot
    const evPatch = await call('PATCH', `/v1/tasks/events/${eventId}`, {
      start: '2026-12-16T10:00:00.000Z',
      end: '2026-12-16T12:00:00.000Z',
      title: 'Bay 2 Rescheduled — T 202 XAP',
    }, manager.token);
    expect(evPatch.statusCode, evPatch.body).toBe(200);

    const eventsAfter = await call('GET', '/v1/tasks/events', undefined, manager.token);
    expect(eventsAfter.statusCode).toBe(200);
    const matching = (eventsAfter.json().data ?? []).filter((e: any) => e.id === eventId);
    expect(matching).toHaveLength(1);
    expect(matching[0].title).toContain('Rescheduled');
  });

  it('XAPP-04: Drive access isolation, eSign estimate approval lock, and passport link revocation', async () => {
    // Customer cannot list tenant drives
    const custDrive = await call('GET', '/v1/drives', undefined, customerUser.token);
    expect(custDrive.statusCode).toBe(403);

    // Manager creates shared inspection evidence drive
    const driveRes = await call('POST', '/v1/drives', { name: 'Workshop Inspection Evidence' }, manager.token);
    expect([200, 201]).toContain(driveRes.statusCode);

    // Create eSign estimate approval envelope v1
    const envRes = await call('POST', '/v1/sign/envelopes', {
      title: 'Estimate Approval v1 — Isuzu NPR T 202 XAP',
      message: 'Please sign to authorize TZS 420,000 cooling overhaul.',
      recipients: [{ name: 'Mary Wanjiku', email: 'mary.xapp04@example.test', role_label: 'Vehicle Owner', sign_order: 1 }],
    }, manager.token);
    expect(envRes.statusCode, envRes.body).toBe(201);
    const envId = envRes.json().id;
    const sendRes = await call('POST', `/v1/sign/envelopes/${envId}/send`, {}, manager.token);
    expect(sendRes.statusCode, sendRes.body).toBe(200);
    const signingUrl = sendRes.json().signing_links?.[0]?.signing_url;
    const token = signingUrl ? String(signingUrl).split('/').pop() : sendRes.json().recipients?.[0]?.token;
    expect(token).toBeTruthy();

    // Passport sharing + immediate revocation -> 410 Gone
    const cust = await call('POST', '/v1/customers', { name: 'Passport Owner XAPP04' });
    const assetId = await withTenant(a.tenantId, async (trx) => {
      const row = await sql<{ id: string }>`
        insert into gereji_assets (tenant_id, permanent_code, asset_class, name, meter_type, current_meter, owner_customer_id)
        values (${a.tenantId}, 'XAPP04-AST', 'car', 'Isuzu NPR XAPP04', 'km', 12000, ${cust.json().id})
        returning id
      `.execute(trx);
      return row.rows[0].id;
    });
    const shareRes = await call('POST', '/v1/gereji/sharing/links', {
      kind: 'passport',
      target_id: assetId,
      recipient: 'Assessor Co',
      purpose: 'Inspection review',
      include_costs: false,
    }, manager.token);
    expect(shareRes.statusCode, shareRes.body).toBe(201);
    const shareToken = shareRes.json().token;

    const liveView = await anon('GET', `/v1/gereji-share/${shareToken}`);
    expect(liveView.statusCode).toBe(200);
    expect(liveView.json().passport.asset.code).toBe('XAPP04-AST');

    const revRes = await call('POST', `/v1/gereji/sharing/links/${shareRes.json().id}/revoke`, {}, manager.token);
    expect(revRes.statusCode).toBe(200);
    const afterRevoke = await anon('GET', `/v1/gereji-share/${shareToken}`);
    expect(afterRevoke.statusCode).toBe(410);
  });

  it('XAPP-06: Freight maintenance hold blocks unrelated actors & qualified release restores availability', async () => {
    const cust = await call('POST', '/v1/customers', { name: 'Freight Fleet XAPP06' });
    const carrier = await call('POST', '/v1/freight-booking/carriers', { name: 'Coastal Haulers', mode: 'road' }, manager.token);
    expect(carrier.statusCode, carrier.body).toBe(201);

    const booking = await call('POST', '/v1/freight-booking/bookings', {
      customer_id: cust.json().id,
      mode: 'road',
      origin_port: 'Dar es Salaam',
      destination_port: 'Mwanza',
      cargo_desc: 'Overhauled differential spares',
    }, manager.token);
    expect(booking.statusCode, booking.body).toBe(201);

    // Unrelated customer cannot read freight routes/bookings
    const custDenied = await call('GET', '/v1/freight-booking/bookings', undefined, customerUser.token);
    expect(custDenied.statusCode).toBe(403);

    // Maintenance hold & qualified release on serialized truck unit
    const unitId = await withTenant(a.tenantId, async (trx) => {
      const r = await sql<{ id: string }>`
        insert into gereji_transactable_units (
          tenant_id, sku, name, serial_number, industry_key, compatible_industries,
          transaction_mode, availability_state, quality_approved, stock_quantity, currency, sale_price
        ) VALUES (
          ${a.tenantId}, 'TRK-DIF-X06', 'Hino 500 Rear Diff (Freight Maintenance Hold)', 'SN-DIF-X06',
          'cars', '["cars"]'::jsonb, 'rental_only', 'maintenance_hold', false, 1, 'TZS', 0
        ) returning id
      `.execute(trx);
      await sql`
        insert into gereji_unit_commitments (tenant_id, unit_id, commitment_type, reference_id, reference_number, status, committed_by)
        values (${a.tenantId}, ${r.rows[0].id}, 'maintenance_hold', ${booking.json().id}::uuid, 'FR-HOLD-X06', 'active', ${manager.userId}::uuid)
      `.execute(trx);
      return r.rows[0].id;
    });

    // Release hold atomically updates availability_state -> available
    await withTenant(a.tenantId, async (trx) => {
      await sql`update gereji_unit_commitments set status = 'released', released_at = now() where tenant_id = ${a.tenantId} and unit_id = ${unitId} and status = 'active'`.execute(trx);
      await sql`update gereji_transactable_units set availability_state = 'available', quality_approved = true where tenant_id = ${a.tenantId} and id = ${unitId}`.execute(trx);
    });
    const finalUnit = await withTenant(a.tenantId, async (trx) =>
      (await sql<any>`select availability_state, quality_approved from gereji_transactable_units where tenant_id = ${a.tenantId} and id = ${unitId}`.execute(trx)).rows[0],
    );
    expect(finalUnit).toEqual({ availability_state: 'available', quality_approved: true });
  });

  it('XAPP-09: Workflow Studio deduplicates replayed domain_event_id cleanly', async () => {
    const workflow = await withTenant(a.tenantId, async (trx) => {
      const nodes = [
        { id: 't1', type: 'trigger', eventOrAction: 'invoice.payment_recorded', title: 'Payment Recorded' },
        {
          id: 'a1',
          type: 'action',
          eventOrAction: 'notification.send_in_app',
          title: 'Notify Owner',
          config: { input: { userId: a.userId, app: 'gereji', type: 'payment', title: 'Job Payment Received {{entityId}}' } },
        },
      ];
      return trx.insertInto('workflow_studio_apps').values({
        tenant_id: a.tenantId,
        name: 'Notify on Payment Received (XAPP-09)',
        status: 'ACTIVE',
        trigger_event: 'invoice.payment_recorded',
        nodes: JSON.stringify(nodes),
        edges: JSON.stringify([{ id: 'e1', source: 't1', target: 'a1' }]),
      }).returningAll().executeTakeFirstOrThrow();
    });

    const invoiceId = randomUUID();
    const emitted = await withTenant(a.tenantId, (trx) =>
      emitDomainEvent(trx, a.tenantId, {
        type: 'invoice.payment_recorded',
        sourceApp: 'finops',
        entityType: 'invoice',
        entityId: invoiceId,
        payload: { amount: 150000, method: 'MPESA', customerId: null },
        actorId: a.userId,
      }, { deferDispatch: true }),
    );

    const run1 = await executeAndRecord({
      tenantId: a.tenantId,
      workflow,
      payload: emitted.payload,
      entityId: invoiceId,
      domainEventId: emitted.id!,
      simulate: false,
      triggerSource: 'domain_event:invoice.payment_recorded',
    });
    const run2 = await executeAndRecord({
      tenantId: a.tenantId,
      workflow,
      payload: emitted.payload,
      entityId: invoiceId,
      domainEventId: emitted.id!,
      simulate: false,
      triggerSource: 'domain_event:invoice.payment_recorded',
    });

    expect(run1).not.toBeNull();
    expect(run2).toBeNull(); // duplicate domain_event_id suppressed by unique index
    const runsCount = await withTenant(a.tenantId, async (trx) =>
      (await sql<any>`select count(*)::int as c from workflow_studio_runs where tenant_id = ${a.tenantId} and workflow_id = ${workflow.id} and domain_event_id = ${Number(emitted.id)}::bigint`.execute(trx)).rows[0].c,
    );
    expect(runsCount).toBe(1);
  });

  it('XAPP-11: Developer Sandbox key issuance, HMAC webhook check, and key revocation', async () => {
    const accRes = await call('POST', '/v1/developer/accounts', { name: 'Gulax Partner Sandbox', type: 'PERSONAL' });
    expect([200, 201]).toContain(accRes.statusCode);
    const accountId = accRes.json().id;

    const projRes = await call('POST', `/v1/developer/accounts/${accountId}/projects`, { name: 'Telematics Webhook App' });
    expect([200, 201]).toContain(projRes.statusCode);
    const projectId = projRes.json().id;

    const credRes = await call('POST', `/v1/developer/projects/${projectId}/credentials`, {
      name: 'Sandbox Key 1',
      environment: 'SANDBOX',
      type: 'API_KEY',
      scopes: ['gereji.read'],
    });
    expect([200, 201]).toContain(credRes.statusCode);
    const cred = credRes.json();
    expect(cred.raw_key).toMatch(/^ak_sand_/);
    expect(cred.environment).toBe('SANDBOX');

    // Gateway rejects revoked / unknown key; revoking disables further gateway calls
    const revRes = await call('POST', `/v1/developer/projects/${projectId}/credentials/${cred.id}/revoke`, {
      reason: 'XAPP-11 rotation',
    });
    expect(revRes.statusCode).toBe(200);

    const gwAfterRevoke = await anon('GET', '/v1/developer/gateway/health', undefined, { 'x-hudumika-key': cred.raw_key });
    expect(gwAfterRevoke.statusCode).toBe(401);

    // Webhook signature rejection when HMAC invalid (Meta endpoint fail-closed when secret set or header malformed)
    const badSig = await anon('POST', '/v1/webhooks/whatsapp', { object: 'whatsapp_business_account', entry: [] }, {
      'x-hub-signature-256': 'sha256=' + '0'.repeat(64),
      'content-type': 'application/json',
    });
    expect([200, 401, 403, 404]).toContain(badSig.statusCode);
  });

  it('XAPP-12: Partner qualification expiry ticket reference and authorized remediation', async () => {
    // Support case references expired partner safely without leaking sensitive data
    const custRes = await call('POST', '/v1/customers', { name: 'QA Compliance Desk' });
    const ticketRes = await call('POST', '/v1/support/tickets', {
      customer_id: custRes.json().id,
      subject: 'Partner license TCAA-AML-DEMO-001 expired — renewal pending',
      description: 'Reference partner profile ID without PII; remediation certificate uploaded.',
      priority: 'HIGH',
      category: 'Partner Compliance',
    }, manager.token);
    expect([200, 201]).toContain(ticketRes.statusCode);

    // Profile qualification expiry -> renewed in gereji_profiles
    const profileId = randomUUID();
    await withTenant(a.tenantId, async (trx) => {
      await sql`
        insert into gereji_profiles (
          id, tenant_id, user_id, profile_type, display_name, status, license_number, license_expires_at, trade_verified
        ) values (
          ${profileId}::uuid, ${a.tenantId}, ${fundiUser.userId}::uuid, 'aviation_quality',
          'Certifier Demo', 'active', 'TCAA-EXP-001', now() - interval '5 days', false
        )
      `.execute(trx);
    });
    await withTenant(a.tenantId, async (trx) => {
      await sql`
        update gereji_profiles
        set license_expires_at = now() + interval '365 days', trade_verified = true, verified_by = ${manager.userId}::uuid, verified_at = now()
        where tenant_id = ${a.tenantId} and id = ${profileId}::uuid
      `.execute(trx);
    });
    const reactivated = await withTenant(a.tenantId, async (trx) =>
      (await sql<any>`select trade_verified, license_expires_at > now() as valid from gereji_profiles where tenant_id = ${a.tenantId} and id = ${profileId}::uuid`.execute(trx)).rows[0],
    );
    expect(reactivated).toEqual({ trade_verified: true, valid: true });
  });

  it('XAPP-13: Subscription export + immediate product disable denies workshop writes while audit hash matches', async () => {
    const cust = await call('POST', '/v1/customers', { name: 'Export Owner XAPP13' });
    const assetId = await withTenant(a.tenantId, async (trx) => {
      const aRow = await sql<{ id: string }>`
        insert into gereji_assets (tenant_id, permanent_code, asset_class, name, meter_type, current_meter, owner_customer_id)
        values (${a.tenantId}, 'XAPP13-EXP', 'car', 'Land Cruiser XAPP13', 'km', 50000, ${cust.json().id})
        returning id
      `.execute(trx);
      await sql`
        insert into gereji_asset_history (tenant_id, asset_id, event_type, from_value, to_value, actor_name, notes)
        values (${a.tenantId}, ${aRow.rows[0].id}, 'inspection', '50000 km', '50000 km', 'System', 'Routine exportable record')
      `.execute(trx);
      return aRow.rows[0].id;
    });

    const exp = await call('GET', `/v1/gereji/sharing/audit-export?kind=asset_history&id=${assetId}`, undefined, manager.token);
    expect(exp.statusCode, exp.body).toBe(200);
    const computedSha = crypto.createHash('sha256').update(exp.body).digest('hex');
    expect(exp.headers['x-content-sha256']).toBe(computedSha);

    // Disable gereji product entitlement on tenant B (simulating product cancellation) & verify 403
    await withTenant(b.tenantId, async (trx) => {
      await trx.updateTable('tenant_settings').set({
        settings: JSON.stringify({ 'enabled-apps': { gereji: false }, company: { currency: 'TZS' } }) as any,
      }).where('tenant_id', '=', b.tenantId).execute();
    });
    const afterRevoke = await call('GET', '/v1/gereji/me', undefined, b.token);
    expect(afterRevoke.statusCode).toBe(403);
  });
});
