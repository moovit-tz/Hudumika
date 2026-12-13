import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { renderInvoicePaymentPdf } from '../services/finance-document-pdf.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

describe('Gulax P0 Store Verification + Asset Passport Trust & Transfers', () => {
  let a: TestTenant;
  let b: TestTenant;
  let managerA: { userId: string; token: string };
  let juniorA: { userId: string; token: string };
  let cust1: string;
  let cust2: string;
  let destA: string;
  let destB: string;
  let prodA: string;

  const call = async (method: any, url: string, payload?: any, token = a.token) =>
    (await getApp()).inject({ method, url, headers: authHeaders(token), ...(payload !== undefined ? { payload } : {}) });

  beforeAll(async () => {
    a = await createTestTenant();
    b = await createTestTenant();
    managerA = await a.addUser('MANAGER');
    juniorA = await a.addUser('JUNIOR');

    for (const t of [a, b]) {
      await withTenant(t.tenantId, async (trx) => {
        await trx.insertInto('tenant_settings').values({
          tenant_id: t.tenantId,
          settings: JSON.stringify({ 'enabled-apps': { gereji: true }, company: { currency: 'TZS' } }) as any,
        }).execute();
        await GLService.seedChartOfAccounts(trx, t.tenantId);
      });
    }

    await withTenant(a.tenantId, async (trx) => {
      cust1 = (await trx.insertInto('customers').values({
        tenant_id: a.tenantId, name: 'FIXTURE Owner One', phone: '+255711111111',
      } as any).returning('id').executeTakeFirstOrThrow()).id;
      cust2 = (await trx.insertInto('customers').values({
        tenant_id: a.tenantId, name: 'FIXTURE Owner Two', phone: '+255722222222',
      } as any).returning('id').executeTakeFirstOrThrow()).id;

      destA = (await sql<{ id: string }>`
        INSERT INTO gereji_payment_destinations (tenant_id, method, provider_name, account_number, account_name, is_verified, is_active)
        VALUES (${a.tenantId}::uuid, 'mpesa', 'Vodacom M-Pesa', '555111', 'Gulax Shop A', true, true)
        RETURNING id
      `.execute(trx)).rows[0].id;
    });

    await withTenant(b.tenantId, async (trx) => {
      destB = (await sql<{ id: string }>`
        INSERT INTO gereji_payment_destinations (tenant_id, method, provider_name, account_number, account_name, is_verified, is_active)
        VALUES (${b.tenantId}::uuid, 'mpesa', 'Vodacom M-Pesa', '555222', 'Gulax Shop B', true, true)
        RETURNING id
      `.execute(trx)).rows[0].id;
    });

    const pRes = await call('POST', '/v1/gereji/store/products', {
      name: 'FIXTURE Spark Plug',
      code: 'SP-FIX-01',
      sale_price: 25000,
      purchase_price: 15000,
      track_inventory: false,
      status: 'active',
      channel: 'gereji_store',
    }, managerA.token);
    expect(pRes.statusCode, pRes.body).toBe(201);
    prodA = pRes.json().id;
  }, 120_000);

  afterAll(async () => {
    for (const t of [a, b]) {
      if (!t) continue;
      await withTenant(t.tenantId, async (trx) => {
        await sql`DELETE FROM gereji_hire_contracts WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM finance_industry_work_lines WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM finance_job_cards WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM finance_vehicle_records WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM finance_industry_work WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM gereji_store_orders WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM gereji_payment_destinations WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM gereji_assets WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM gereji_profiles WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM notifications WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
        await sql`DELETE FROM sms_messages WHERE tenant_id = ${t.tenantId}::uuid`.execute(trx);
      }).catch(() => {});
    }
    await a?.cleanup();
    await b?.cleanup();
  });

  it('rejects cross-tenant payment_destination_id and verifies unverified mobile-money order into FinOps payment', async () => {
    // Cross-tenant destination ID smuggling must fail (404)
    const smuggle = await call('POST', '/v1/gereji/store/orders', {
      request_key: `rk-${randomUUID()}`,
      customer_id: cust1,
      payment_method: 'mpesa',
      submitted_payment_ref: 'MPESA999',
      payment_destination_id: destB,
      items: [{ product_id: prodA, quantity: 2 }],
    }, managerA.token);
    expect(smuggle.statusCode).toBe(404);

    // Unverified same-tenant destination must be rejected at checkout (409)
    let unverifiedDestA = '';
    await withTenant(a.tenantId, async (trx) => {
      unverifiedDestA = (await sql<{ id: string }>`
        INSERT INTO gereji_payment_destinations (tenant_id, method, provider_name, account_number, account_name, is_verified, is_active)
        VALUES (${a.tenantId}::uuid, 'mpesa', 'Pending M-Pesa', '555999', 'Unverified Till', false, true)
        RETURNING id
      `.execute(trx)).rows[0].id;
    });
    const unverifiedCheckout = await call('POST', '/v1/gereji/store/orders', {
      request_key: `rk-${randomUUID()}`,
      customer_id: cust1,
      payment_method: 'mpesa',
      submitted_payment_ref: 'MPESA888',
      payment_destination_id: unverifiedDestA,
      items: [{ product_id: prodA, quantity: 1 }],
    }, managerA.token);
    expect(unverifiedCheckout.statusCode).toBe(409);

    // Valid tenant destination creates pending + unverified order
    const rkOrder = `rk-${randomUUID()}`;
    const created = await call('POST', '/v1/gereji/store/orders', {
      request_key: rkOrder,
      customer_id: cust1,
      payment_method: 'mpesa',
      submitted_payment_ref: 'MPESA-TX-001',
      payment_destination_id: destA,
      items: [{ product_id: prodA, quantity: 2 }],
    }, managerA.token);
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().payment_verification_status).toBe('unverified');
    const orderId = created.json().id;
    const total = Number(created.json().total);

    // Replay returns same order
    const replayed = await call('POST', '/v1/gereji/store/orders', {
      request_key: rkOrder,
      customer_id: cust1,
      payment_method: 'mpesa',
      submitted_payment_ref: 'MPESA-TX-001',
      payment_destination_id: destA,
      items: [{ product_id: prodA, quantity: 2 }],
    }, managerA.token);
    expect(replayed.json().replayed).toBe(true);
    expect(replayed.json().id).toBe(orderId);

    // Junior role cannot verify payment (403)
    const juniorVerify = await call('POST', `/v1/gereji/store/orders/${orderId}/verify-payment`, {
      action: 'verify',
    }, juniorA.token);
    expect(juniorVerify.statusCode).toBe(403);

    // Manager verifies and settles in FinOps
    const verified = await call('POST', `/v1/gereji/store/orders/${orderId}/verify-payment`, {
      action: 'verify',
      verified_ref: 'MPESA-TX-001-CONFIRMED',
      record_payment_amount: total,
      request_key: `pay-${randomUUID()}`,
    }, managerA.token);
    expect(verified.statusCode, verified.body).toBe(200);
    expect(verified.json().order.payment_verification_status).toBe('verified');
    expect(verified.json().order.status).toBe('confirmed');
    expect(verified.json().payment?.status).toBe('Paid');
  });

  it('enforces claim trust tiers (V0..V4), transfer dispute/encumbrance blocks, and privacy-filtered passport view', async () => {
    const aRes = await call('POST', '/v1/gereji/assets', {
      asset_class: 'car',
      name: 'FIXTURE Hilux Passport',
      owner_customer_id: cust1,
      registration_or_hull: 'T 777 GUL',
      meter_type: 'km',
      acquired_meter: 12000,
    }, managerA.token);
    expect(aRes.statusCode, aRes.body).toBe(201);
    const assetId = aRes.json().asset.id;

    // Junior cannot assert V3/V4 trust claims (403), but can assert V0/V1
    const v4Denied = await call('POST', `/v1/gereji/assets/${assetId}/identifiers`, {
      kind: 'vin',
      value: 'jtmhv05j-001234',
      jurisdiction: 'TZ',
      trust_level: 'V4',
    }, juniorA.token);
    expect(v4Denied.statusCode).toBe(403);

    const v3Ok = await call('POST', `/v1/gereji/assets/${assetId}/identifiers`, {
      kind: 'vin',
      value: 'jtmhv05j-001234',
      jurisdiction: 'TZ',
      issuer: 'TBS Inspector',
      trust_level: 'V3',
      is_primary: true,
    }, managerA.token);
    expect(v3Ok.statusCode, v3Ok.body).toBe(201);
    expect(v3Ok.json().identifier.normalized_value).toBe('JTMHV05J001234');
    expect(v3Ok.json().identifier.trust_level).toBe('V3');

    // Open dispute blocks ownership transfer initiation (409)
    const disp = await call('POST', `/v1/gereji/assets/${assetId}/disputes`, {
      reason: 'Mileage discrepancy reported during intake',
    }, juniorA.token);
    expect(disp.statusCode).toBe(201);

    const blockedTransfer = await call('POST', `/v1/gereji/assets/${assetId}/transfers`, {
      to_customer_id: cust2,
    }, managerA.token);
    expect(blockedTransfer.statusCode).toBe(409);

    // Resolve dispute, then transfer succeeds
    await withTenant(a.tenantId, (trx) =>
      sql`UPDATE gereji_asset_disputes SET status = 'resolved', resolved_at = now() WHERE tenant_id = ${a.tenantId}::uuid AND asset_id = ${assetId}::uuid`.execute(trx),
    );

    const txInit = await call('POST', `/v1/gereji/assets/${assetId}/transfers`, {
      to_customer_id: cust2,
      notes: 'Sold via dealer showroom',
    }, managerA.token);
    expect(txInit.statusCode, txInit.body).toBe(201);
    const txId = txInit.json().transfer.id;

    const txAccept = await call('POST', `/v1/gereji/assets/${assetId}/transfers/${txId}/accept`, {}, managerA.token);
    expect(txAccept.statusCode, txAccept.body).toBe(200);
    expect(txAccept.json().owner_customer_id).toBe(cust2);

    // Public/transferable view omits private owner ID & sensitive notes while preserving eligible service history
    const view = await call('GET', `/v1/gereji/assets/${assetId}/passport-view`, undefined, juniorA.token);
    expect(view.statusCode).toBe(200);
    expect(view.json().passport.owner_customer_id).toBeNull();
    expect(view.json().identifiers[0].normalized_value).toBe('JTMHV05J001234');
    expect(view.json().events.some((e: any) => e.event_type === 'owner_change' && e.trust_level === 'V2')).toBe(true);

    // Tenant B cannot see Tenant A's asset passport
    const crossTenant = await call('GET', `/v1/gereji/assets/${assetId}/passport-view`, undefined, b.token);
    expect(crossTenant.statusCode).toBe(404);
  });

  it('enforces server-side trade vs retail marketplace pricing and honest SMS allowance fallback', async () => {
    // 1. Create product with distinct retail (50,000) and trade (38,000) prices
    const pRes = await call('POST', '/v1/gereji/store/products', {
      name: 'FIXTURE Brake Pad Set',
      code: 'BP-TRADE-01',
      sale_price: 50000,
      trade_price: 38000,
      purchase_price: 28000,
      track_inventory: false,
      status: 'active',
      channel: 'gereji_store',
    }, managerA.token);
    expect(pRes.statusCode, pRes.body).toBe(201);
    const prodTradeId = pRes.json().id;

    // 2. Junior buyer WITHOUT trade_verified profile cannot request 'trade' tier (403) and cannot pass tampered unit_price (403)
    const deniedTrade = await call('POST', '/v1/gereji/store/orders', {
      request_key: `rk-${randomUUID()}`,
      customer_id: cust1,
      requested_price_tier: 'trade',
      items: [{ product_id: prodTradeId, quantity: 1 }],
    }, juniorA.token);
    expect(deniedTrade.statusCode).toBe(403);

    const tamperedPrice = await call('POST', '/v1/gereji/store/orders', {
      request_key: `rk-${randomUUID()}`,
      customer_id: cust1,
      items: [{ product_id: prodTradeId, quantity: 1, unit_price: 100 }],
    }, juniorA.token);
    expect(tamperedPrice.statusCode).toBe(403);

    // 3. Verified fundi/garage gets server-resolved trade_price automatically (38,000, ignoring retail 50,000)
    await withTenant(a.tenantId, (trx) => sql`
      INSERT INTO gereji_profiles (tenant_id, user_id, profile_type, display_name, status, trade_verified, trade_verified_at)
      VALUES (${a.tenantId}::uuid, ${juniorA.userId}::uuid, 'independent_fundi', 'Verified Trade Fundi', 'active', true, now())
    `.execute(trx));

    const tradeOrder = await call('POST', '/v1/gereji/store/orders', {
      request_key: `rk-${randomUUID()}`,
      customer_id: cust1,
      requested_price_tier: 'trade',
      items: [{ product_id: prodTradeId, quantity: 2 }],
    }, juniorA.token);
    expect(tradeOrder.statusCode, tradeOrder.body).toBe(201);
    expect(Number(tradeOrder.json().total)).toBeGreaterThanOrEqual(76000);
    expect(Number(tradeOrder.json().total)).toBeLessThan(100000);

    // 4. SMS reminder dispatch returns honest 'not_sent_no_provider' (never 'sent') when no SMS gateway exists
    const smsRes = await call('POST', '/v1/gereji/platform/reminders/dispatch', {
      channel: 'sms',
      recipient_user_id: juniorA.userId,
      recipient_phone: '+255700000888',
      recipient_name: 'Verified Trade Fundi',
      subject: 'Service due',
      message: 'Oil change due in 500 km',
    }, managerA.token);
    expect(smsRes.statusCode, smsRes.body).toBe(200);
    expect(smsRes.json().delivery_state).toBe('not_sent_no_provider');
    expect(smsRes.json().allowance_status).toBe('within_allowance');
    expect(smsRes.json().notification_id).toBeTruthy();

    // 5. SMS reminder dispatch returns 'not_sent_allowance_used' when monthly SMS allowance is exhausted
    const now = new Date();
    const period = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const origTenant = await withTenant(a.tenantId, (trx) =>
      trx.selectFrom('tenants').select('plan').where('id', '=', a.tenantId).executeTakeFirstOrThrow(),
    );
    const existingQuota = await withTenant(a.tenantId, (trx) =>
      trx.selectFrom('package_app_quotas')
        .select('monthly_limit')
        .where('package_code', '=', origTenant.plan)
        .where('app_id', '=', 'sms')
        .executeTakeFirst(),
    );

    let tempQuotaCreated = false;
    try {
      if (!existingQuota) {
        await withTenant(a.tenantId, (trx) =>
          trx.insertInto('package_app_quotas').values({
            package_code: origTenant.plan,
            app_id: 'sms',
            monthly_limit: 0,
          }).execute(),
        );
        tempQuotaCreated = true;
      } else {
        await withTenant(a.tenantId, (trx) =>
          trx.insertInto('tenant_app_usage_counters')
            .values({
              tenant_id: a.tenantId,
              app_id: 'sms',
              period,
              count: existingQuota.monthly_limit + 1,
            })
            .onConflict((oc) =>
              oc.columns(['tenant_id', 'app_id', 'period']).doUpdateSet({
                count: existingQuota.monthly_limit + 1,
              }),
            )
            .execute(),
        );
      }

      const exhaustedRes = await call('POST', '/v1/gereji/platform/reminders/dispatch', {
        channel: 'sms',
        recipient_user_id: juniorA.userId,
        recipient_phone: '+255700000888',
        recipient_name: 'Verified Trade Fundi',
        subject: 'Service overdue',
        message: 'Inspection overdue — monthly quota test',
      }, managerA.token);
      expect(exhaustedRes.statusCode, exhaustedRes.body).toBe(200);
      expect(exhaustedRes.json().delivery_state).toBe('not_sent_allowance_used');
      expect(exhaustedRes.json().allowance_status).toBe('allowance_exhausted');
      expect(exhaustedRes.json().notification_id).toBeTruthy();
    } finally {
      await withTenant(a.tenantId, async (trx) => {
        if (tempQuotaCreated) {
          await trx.deleteFrom('package_app_quotas')
            .where('package_code', '=', origTenant.plan)
            .where('app_id', '=', 'sms')
            .execute();
        }
        await trx.deleteFrom('tenant_app_usage_counters')
          .where('tenant_id', '=', a.tenantId)
          .where('app_id', '=', 'sms')
          .execute();
      });
    }
  });

  it('prevents verify->reject, serializes concurrent decisions, reconciles partial payments & FinOps GL/receipt reversals with idempotency', async () => {
    const salesA = await a.addUser('SALES');

    // Helper: create unverified mpesa order
    const mkOrder = async (ref: string) => {
      const r = await call('POST', '/v1/gereji/store/orders', {
        request_key: `rk-${randomUUID()}`,
        customer_id: cust1,
        payment_method: 'mpesa',
        submitted_payment_ref: ref,
        payment_destination_id: destA,
        items: [{ product_id: prodA, quantity: 2 }],
      }, salesA.token);
      expect(r.statusCode, r.body).toBe(201);
      return r.json() as { id: string; invoice_id: string; total: number; order_number: string };
    };

    // 1. Verify + lost-response replay + verify->reject guard (409)
    const ord1 = await mkOrder('MPESA-REV-001');
    const rkVerify1 = `ver-${randomUUID()}`;
    const v1 = await call('POST', `/v1/gereji/store/orders/${ord1.id}/verify-payment`, {
      action: 'verify',
      verified_ref: 'MPESA-REV-001-OK',
      record_payment_amount: Number(ord1.total),
      request_key: rkVerify1,
    }, managerA.token);
    expect(v1.statusCode, v1.body).toBe(200);
    const origPaymentId = v1.json().payment.payment_id;
    expect(origPaymentId).toBeTruthy();

    // Exact replay (lost response recovery): must NOT double post
    const v1Replay = await call('POST', `/v1/gereji/store/orders/${ord1.id}/verify-payment`, {
      action: 'verify',
      verified_ref: 'MPESA-REV-001-OK',
      record_payment_amount: Number(ord1.total),
      request_key: rkVerify1,
    }, managerA.token);
    expect(v1Replay.statusCode, v1Replay.body).toBe(200);
    expect(v1Replay.json().replayed).toBe(true);

    // Different request_key trying to re-post payment via verify-payment -> 409
    const v1DupKey = await call('POST', `/v1/gereji/store/orders/${ord1.id}/verify-payment`, {
      action: 'verify',
      verified_ref: 'MPESA-REV-001-OK',
      record_payment_amount: Number(ord1.total),
      request_key: `ver-${randomUUID()}`,
    }, managerA.token);
    expect(v1DupKey.statusCode).toBe(409);

    // Verify -> reject MUST fail (409), preserving verified status & payment
    const rejectAfterVerify = await call('POST', `/v1/gereji/store/orders/${ord1.id}/verify-payment`, {
      action: 'reject',
      reason: 'Late rejection attempt must fail',
    }, managerA.token);
    expect(rejectAfterVerify.statusCode).toBe(409);

    // Cashier (SALES) cannot reverse FinOps payment (403); cross-tenant cannot reverse (404)
    const cashierReverse = await call('POST', `/v1/gereji/store/orders/${ord1.id}/reverse-payment`, {
      reason: 'Cashier attempt',
      request_key: `rev-${randomUUID()}`,
    }, salesA.token);
    expect(cashierReverse.statusCode).toBe(403);

    const crossReverse = await call('POST', `/v1/gereji/store/orders/${ord1.id}/reverse-payment`, {
      reason: 'Cross tenant attempt',
      request_key: `rev-${randomUUID()}`,
    }, b.token);
    expect(crossReverse.statusCode).toBe(404);

    // Authorized FinOps reversal via store/FinOps endpoint + idempotent replay
    const rkRev1 = `rev-${randomUUID()}`;
    const rev1 = await call('POST', `/v1/gereji/store/orders/${ord1.id}/reverse-payment`, {
      payment_id: origPaymentId,
      reason: 'Bank settlement returned unpaid',
      request_key: rkRev1,
    }, managerA.token);
    expect(rev1.statusCode, rev1.body).toBe(200);
    expect(rev1.json().reversal.replayed).toBe(false);
    expect(rev1.json().reversal.invoice_received).toBe(0);
    expect(rev1.json().reversal.invoice_status).toBe('Unpaid');
    expect(rev1.json().order.payment_verification_status).toBe('reversed');

    const rev1Replay = await call('POST', `/v1/invoices/${ord1.invoice_id}/payments/${origPaymentId}/reverse`, {
      reason: 'Bank settlement returned unpaid',
      request_key: rkRev1,
    }, managerA.token);
    expect(rev1Replay.statusCode, rev1Replay.body).toBe(200);
    expect(rev1Replay.json().replayed).toBe(true);

    // Verify balanced GL journal entries & receipt PDF markers on ord1
    await withTenant(a.tenantId, async (trx) => {
      const jes = await trx.selectFrom('journal_entries')
        .selectAll()
        .where('tenant_id', '=', a.tenantId)
        .where('source_module', '=', 'AR')
        .where('source_id', '=', ord1.invoice_id)
        .execute();
      // Invoice entry + original payment entry + mirror reversal entry = 3
      expect(jes.length).toBe(3);
      const origPayJe = jes.find((j) => j.posting_key === `ar.payment:${origPaymentId}`);
      const revJe = jes.find((j) => j.reverses_entry_id === origPayJe?.id);
      expect(origPayJe?.voided_at).toBeTruthy();
      expect(revJe).toBeTruthy();

      for (const je of jes) {
        const lines = await trx.selectFrom('journal_lines')
          .select(['debit', 'credit'])
          .where('journal_entry_id', '=', je.id)
          .execute();
        const dr = lines.reduce((s, l) => s + Number(l.debit), 0);
        const cr = lines.reduce((s, l) => s + Number(l.credit), 0);
        expect(Math.abs(dr - cr)).toBeLessThan(0.01);
      }
    });

    const extractPdfText = async (buf: Buffer) => {
      const pdf = await getDocument({ data: new Uint8Array(buf), useSystemFonts: true }).promise;
      let text = '';
      for (let p = 1; p <= pdf.numPages; p++) {
        const content = await (await pdf.getPage(p)).getTextContent();
        text += content.items.map((it: any) => it.str).join(' ') + ' ';
      }
      return text.replace(/\s+/g, ' ').trim();
    };
    const origReceiptText = await extractPdfText(await renderInvoicePaymentPdf(a.tenantId, origPaymentId));
    expect(origReceiptText).toContain('REVERSED');
    const revReceiptText = await extractPdfText(await renderInvoicePaymentPdf(a.tenantId, rev1.json().reversal.reversal_payment_id));
    expect(revReceiptText).toContain('PAYMENT REVERSAL RECEIPT');

    // 2. Partial payments + single-tranche reversal + concurrent verify/reject race
    const ord2 = await mkOrder('MPESA-PART-002');
    const half1 = Math.round((Number(ord2.total) / 2) * 100) / 100;
    const half2 = Math.round((Number(ord2.total) - half1) * 100) / 100;

    // Concurrent verify vs reject serialized by row lock: verify+payment and reject cannot both corrupt state
    const [raceA, raceB] = await Promise.all([
      call('POST', `/v1/gereji/store/orders/${ord2.id}/verify-payment`, {
        action: 'verify',
        verified_ref: 'MPESA-PART-OK',
        record_payment_amount: half1,
        request_key: `race-v-${randomUUID()}`,
      }, managerA.token),
      call('POST', `/v1/gereji/store/orders/${ord2.id}/verify-payment`, {
        action: 'reject',
        reason: 'Concurrent reject race test',
      }, managerA.token),
    ]);
    // Exactly one won first or if reject ran before verify, reject is 200 then verify can override unrejected? No: verify sets 'verified', so either raceB got 409 (after verify) OR raceB rejected first then raceA verified! Check exact financial invariant:
    expect([200, 409]).toContain(raceA.statusCode);
    expect([200, 409]).toContain(raceB.statusCode);
    if (raceA.statusCode === 200 && raceB.statusCode === 200) {
      // Only possible if reject ran BEFORE verify; final state must still be 'verified' and immune to any post-verify reject!
      const afterRaceReject = await call('POST', `/v1/gereji/store/orders/${ord2.id}/verify-payment`, {
        action: 'reject',
        reason: 'Post-race reject blocked',
      }, managerA.token);
      expect(afterRaceReject.statusCode).toBe(409);
    }

    // Second partial payment brings total to full
    const pay2 = await call('POST', `/v1/gereji/store/orders/${ord2.id}/payments`, {
      amount: half2,
      method: 'mpesa',
      request_key: `part2-${randomUUID()}`,
      note: 'Balance installment',
    }, salesA.token);
    expect(pay2.statusCode, pay2.body).toBe(200);
    expect(pay2.json().status).toBe('Paid');

    // Read order payments and reverse ONLY the first partial installment via direct FinOps route
    const ord2Detail = await call('GET', `/v1/gereji/store/orders/${ord2.id}`, undefined, managerA.token);
    const firstPayRow = ord2Detail.json().payments.find((p: any) => Number(p.amount) === half1);
    expect(firstPayRow).toBeTruthy();

    const partRev = await call('POST', `/v1/invoices/${ord2.invoice_id}/payments/${firstPayRow.id}/reverse`, {
      reason: 'First partial cheque bounced',
      request_key: `prev-${randomUUID()}`,
    }, managerA.token);
    expect(partRev.statusCode, partRev.body).toBe(200);
    expect(Number(partRev.json().received)).toBeCloseTo(half2, 2);
    expect(partRev.json().status).toBe('Partial');
  });

  it('Workstream 5: enforces single authoritative serialized unit commitment across Store POS, Hire & Workshop with deposit/damage/refund reconciliation and response-loss idempotency', async () => {
    const assetUnitId = randomUUID();
    const hireAssetId = randomUUID();
    const hireAsset2Id = randomUUID();
    const vehicleId = randomUUID();

    // 1. Seed a serialized transactable unit (sale_or_rental), an aviation quarantined unit, a hire asset, and a workshop vehicle/job card
    await withTenant(a.tenantId, async (trx) => {
      await sql`
        INSERT INTO gereji_assets (id, tenant_id, permanent_code, asset_class, industry_key, name, owner_customer_id, meter_type, status)
        VALUES
          (${hireAssetId}::uuid, ${a.tenantId}::uuid, 'WS5-GEN-UNIT', 'generator', 'generators', 'Caterpillar 50kVA Spare', ${cust1}::uuid, 'engine_hours', 'active'),
          (${hireAsset2Id}::uuid, ${a.tenantId}::uuid, 'WS5-GEN-HIRE', 'generator', 'generators', 'Perkins 30kVA Hire Set', ${cust1}::uuid, 'engine_hours', 'active')
      `.execute(trx);

      await sql`
        INSERT INTO gereji_transactable_units (
          id, tenant_id, sku, name, asset_id, product_id, serial_number,
          industry_key, compatible_industries, transaction_mode, availability_state,
          quality_approved, certificate_ref, prohibited_flag, sale_price, rental_daily_rate, deposit_amount, stock_quantity
        ) VALUES (
          ${assetUnitId}::uuid, ${a.tenantId}::uuid, 'GEN-CAT50-SER1', 'CAT 50kVA Serialized Unit', ${hireAssetId}::uuid, NULL, 'SN-CAT-50001',
          'generators', '["generators","cars"]'::jsonb, 'sale_or_rental', 'available',
          true, 'CERT-GEN-001', false, 1500000, 120000, 300000, 1
        )
      `.execute(trx);

      await trx.insertInto('finance_vehicle_records').values({
        id: vehicleId,
        tenant_id: a.tenantId,
        customer_id: cust1,
        registration: 'T900WS5',
        make: 'Toyota',
        model: 'Land Cruiser',
        year: 2022,
      } as any).execute();
    });

    // Rate card on hireAssetId & hireAsset2Id
    const rateRes = await call('POST', '/v1/gereji/hire/rates', {
      asset_id: hireAssetId, basis: 'day', rate: 120000, currency: 'TZS', deposit_amount: 300000,
    }, managerA.token);
    expect(rateRes.statusCode, rateRes.body).toBe(201);
    const rate2Res = await call('POST', '/v1/gereji/hire/rates', {
      asset_id: hireAsset2Id, basis: 'day', rate: 80000, currency: 'TZS', deposit_amount: 200000,
    }, managerA.token);
    expect(rate2Res.statusCode, rate2Res.body).toBe(201);

    // Job card in Workshop
    const jcRes = await call('POST', '/v1/gereji/job-cards', {
      vehicle_id: vehicleId,
      customer_id: cust1,
      reported_fault: 'Backup alternator replacement',
    }, managerA.token);
    expect(jcRes.statusCode, jcRes.body).toBe(201);
    const jcId = jcRes.json().id;

    // 2. Concurrent competing claims across Store POS, Hire, and Workshop for the SAME serialized unit_id
    const start1 = new Date(Date.now() + 60_000).toISOString();
    const end1 = new Date(Date.now() + 86_400_000 * 2).toISOString();
    const rkStoreRace = `ws5-store-${randomUUID()}`;
    const rkHireRace = randomUUID();

    const [claimStore, claimHire, claimWorkshop] = await Promise.all([
      call('POST', '/v1/gereji/store/orders', {
        request_key: rkStoreRace,
        customer_id: cust1,
        items: [{ product_id: prodA, quantity: 1, unit_id: assetUnitId }],
      }, managerA.token),
      call('POST', '/v1/gereji/hire/contracts', {
        asset_id: hireAssetId,
        unit_id: assetUnitId,
        customer_id: cust2,
        basis: 'day',
        agreed_start: start1,
        agreed_end: end1,
        request_key: rkHireRace,
      }, managerA.token),
      call('POST', `/v1/gereji/job-cards/${jcId}/lines`, {
        type: 'part',
        description: 'CAT 50kVA Serialized Unit',
        quantity: 1,
        unit_price: 1500000,
        unit_id: assetUnitId,
      }, managerA.token),
    ]);

    const codes = [claimStore.statusCode, claimHire.statusCode, claimWorkshop.statusCode];
    const winners = codes.filter((c) => c === 201).length;
    const conflicts = codes.filter((c) => c === 409).length;
    expect(winners, `codes=${codes.join(',')}`).toBe(1);
    expect(conflicts, `codes=${codes.join(',')}`).toBe(2);

    // Release whichever won so availability reconciles back to 'available'
    if (claimStore.statusCode === 201) {
      const cancelOrd = await call('PATCH', `/v1/gereji/store/orders/${claimStore.json().id}`, {
        status: 'cancelled',
        reason: 'Race winner cleanup',
      }, managerA.token);
      expect(cancelOrd.statusCode).toBe(200);
    } else if (claimHire.statusCode === 201) {
      const cancelHire = await call('POST', `/v1/gereji/hire/contracts/${claimHire.json().id}/cancel`, {
        reason: 'Race winner cleanup',
      }, managerA.token);
      expect(cancelHire.statusCode).toBe(200);
    } else if (claimWorkshop.statusCode === 201) {
      const delLine = await call('DELETE', `/v1/gereji/job-cards/${jcId}/lines/${claimWorkshop.json().id}`, undefined, managerA.token);
      expect(delLine.statusCode).toBe(204);
    }

    // Verify unit is cleanly available again, then run Store response-loss retry between create, payment, and delivery
    const rkLost = `ws5-lost-${randomUUID()}`;
    const ordCreate1 = await call('POST', '/v1/gereji/store/orders', {
      request_key: rkLost,
      customer_id: cust1,
      items: [{ product_id: prodA, quantity: 1, unit_id: assetUnitId }],
    }, managerA.token);
    expect(ordCreate1.statusCode, ordCreate1.body).toBe(201);
    const lostOrderId = ordCreate1.json().id;
    const lostTotal = Number(ordCreate1.json().total);

    // Lost response retry on order create must replay cleanly with no double-commit error
    const ordCreateRetry = await call('POST', '/v1/gereji/store/orders', {
      request_key: rkLost,
      customer_id: cust1,
      items: [{ product_id: prodA, quantity: 1, unit_id: assetUnitId }],
    }, managerA.token);
    expect(ordCreateRetry.statusCode).toBe(200);
    expect(ordCreateRetry.json().replayed).toBe(true);
    expect(ordCreateRetry.json().id).toBe(lostOrderId);

    // Payment retry with lost response
    const rkPayLost = `ws5-pay-${randomUUID()}`;
    const p1 = await call('POST', `/v1/gereji/store/orders/${lostOrderId}/payments`, {
      amount: lostTotal,
      method: 'cash',
      request_key: rkPayLost,
    }, managerA.token);
    expect(p1.statusCode).toBe(200);
    const pRetry = await call('POST', `/v1/gereji/store/orders/${lostOrderId}/payments`, {
      amount: lostTotal,
      method: 'cash',
      request_key: rkPayLost,
    }, managerA.token);
    expect(pRetry.statusCode).toBe(200);
    expect(pRetry.json().replayed).toBe(true);

    // Delivery retry with lost response transitions unit to 'sold' idempotently
    const d1 = await call('PATCH', `/v1/gereji/store/orders/${lostOrderId}`, { status: 'delivered' }, managerA.token);
    expect(d1.statusCode).toBe(200);
    const dRetry = await call('PATCH', `/v1/gereji/store/orders/${lostOrderId}`, { status: 'delivered' }, managerA.token);
    expect(dRetry.statusCode).toBe(200);
    expect(dRetry.json().replayed).toBe(true);

    const unitSoldRow = (await withTenant(a.tenantId, (trx) => sql<any>`
      SELECT availability_state FROM gereji_transactable_units WHERE tenant_id = ${a.tenantId}::uuid AND id = ${assetUnitId}::uuid
    `.execute(trx))).rows[0];
    expect(unitSoldRow.availability_state).toBe('sold');

    // 3. Hire full lifecycle: reserve -> deposit -> out -> return -> damage charge -> settle -> partial deposit refund -> GL reconciliation
    const nowMs = Date.now();
    const outAt = new Date(nowMs - 86_400_000 * 2).toISOString();
    const retAt = new Date(nowMs - 86_400_000).toISOString(); // 1 day -> 80,000 hire + 25,000 damage = 105,000 vs 200,000 deposit => 95,000 refund
    const hCreate = await call('POST', '/v1/gereji/hire/contracts', {
      asset_id: hireAsset2Id,
      customer_id: cust1,
      basis: 'day',
      agreed_start: outAt,
      agreed_end: retAt,
      request_key: randomUUID(),
    }, managerA.token);
    expect(hCreate.statusCode, hCreate.body).toBe(201);
    const contractId = hCreate.json().id;

    const depRes = await call('POST', `/v1/gereji/hire/contracts/${contractId}/deposit`, {
      amount: 200000,
      request_key: randomUUID(),
    }, managerA.token);
    expect(depRes.statusCode, depRes.body).toBe(201);

    const outRes = await call('POST', `/v1/gereji/hire/contracts/${contractId}/out`, {
      out_at: outAt,
    }, managerA.token);
    expect(outRes.statusCode, outRes.body).toBe(200);

    const retRes = await call('POST', `/v1/gereji/hire/contracts/${contractId}/return`, {
      returned_at: retAt,
      condition: 'Scuffed cover panel',
    }, managerA.token);
    expect(retRes.statusCode, retRes.body).toBe(200);

    const dmgRes = await call('POST', `/v1/gereji/hire/contracts/${contractId}/damage`, {
      description: 'Side latch replacement',
      amount: 25000,
      decision: 'charge',
    }, managerA.token);
    expect(dmgRes.statusCode, dmgRes.body).toBe(201);

    const settleRes = await call('POST', `/v1/gereji/hire/contracts/${contractId}/settle`, {}, managerA.token);
    expect(settleRes.statusCode, settleRes.body).toBe(200);
    const sJson = settleRes.json();
    expect(Number(sJson.invoice_total)).toBeCloseTo(105000, 2);
    expect(Number(sJson.deposit_applied)).toBeCloseTo(105000, 2);
    expect(Number(sJson.deposit_refunded)).toBeCloseTo(95000, 2);
    expect(Number(sJson.balance_due)).toBeCloseTo(0, 2);
    expect(sJson.invoice_status).toBe('Paid');

    // Verify all journal entries on this contract & invoice balance cleanly (sum(debit) === sum(credit))
    const depBalance = (await withTenant(a.tenantId, (trx) => sql<any>`
      SELECT coalesce(sum(jl.debit), 0)::float8 AS dr, coalesce(sum(jl.credit), 0)::float8 AS cr
      FROM journal_lines jl
      JOIN journal_entries je ON je.id = jl.journal_entry_id
      WHERE je.tenant_id = ${a.tenantId}::uuid
        AND (je.source_id = ${contractId}::uuid OR je.source_id = ${sJson.invoice_id}::uuid)
    `.execute(trx))).rows[0];
    expect(depBalance.dr).toBeCloseTo(depBalance.cr, 2);
  });

  it('registers non-vehicle equipment with its industry, own meter unit and specs (aircon), merges spec edits, and refuses an unmetered "other"', async () => {
    const created = await call('POST', '/v1/gereji/assets', {
      asset_class: 'other', industry_key: 'ac', name: 'Server room split 1', make: 'Daikin', model: 'FTKF50', model_year: 2022,
      meter_type: 'engine_hours', registration_or_hull: 'IDU-7781', serial_or_vin: 'ODU-9902', station_name: 'Mlimani City, 3rd floor',
      specs: { unit_type: 'Split', capacity_btu: 18000, refrigerant: 'R32' },
    }, managerA.token);
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json().asset.id;
    expect(created.json().asset.industry_key).toBe('ac');
    expect(created.json().asset.meter_type).toBe('engine_hours');

    const detail = await call('GET', `/v1/gereji/assets/${id}`, undefined, managerA.token);
    expect(detail.statusCode, detail.body).toBe(200);
    // The asset's own make/model/year are returned (a linked vehicle used to overwrite them with nulls).
    expect(detail.json().asset.make).toBe('Daikin');
    expect(detail.json().asset.model).toBe('FTKF50');
    expect(detail.json().asset.year).toBe(2022);
    expect(detail.json().asset.specialist_meta.specs).toEqual({ unit_type: 'Split', capacity_btu: 18000, refrigerant: 'R32' });

    // Edit: change one, remove one (null), add one; untouched specs stay.
    const patched = await call('PATCH', `/v1/gereji/assets/${id}`, { specs: { refrigerant: 'R410A', unit_type: null, inverter: 'Yes' } }, managerA.token);
    expect(patched.statusCode, patched.body).toBe(200);
    expect(patched.json().asset.specialist_meta.specs).toEqual({ capacity_btu: 18000, refrigerant: 'R410A', inverter: 'Yes' });

    // No meter and no class default: refused rather than silently km.
    const unmetered = await call('POST', '/v1/gereji/assets', { asset_class: 'other', name: 'Pressure washer' }, managerA.token);
    expect(unmetered.statusCode).toBe(400);
    // A generator without a stated meter gets engine hours from its class, and an industry from its class.
    const gen = await call('POST', '/v1/gereji/assets', { asset_class: 'generator', name: 'Standby genset B' }, managerA.token);
    expect(gen.statusCode, gen.body).toBe(201);
    expect(gen.json().asset.meter_type).toBe('engine_hours');
    expect(gen.json().asset.industry_key).toBe('generators');
  });
});
