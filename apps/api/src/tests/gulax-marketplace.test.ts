import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { withTenant, dbPlatform } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { ensureJurisdictionCodes } from '../services/tax-code.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

/**
 * Two workspaces trade through /v1/gulax/marketplace. Every step goes through the API, and the
 * checks read the real records each side keeps: stock, invoice, payment, parcel, job line, ledger.
 */
describe('Gulax marketplace: one workspace buys from another', () => {
  let garage: TestTenant; let merchant: TestTenant; let outsider: TestTenant;
  let owner: { userId: string; token: string }; let seller: { userId: string; token: string };
  let listing: any; let productId = ''; let jobId = ''; let originOffice = ''; let destOffice = '';
  const M = '/v1/gulax/marketplace';

  const call = async (method: any, url: string, token: string, payload?: any) => {
    const r = await (await getApp()).inject({ method, url, headers: authHeaders(token), ...(payload !== undefined ? { payload } : {}) });
    return { status: r.statusCode, body: r.body ? r.json() : null };
  };
  const stockOf = (tenantId: string, product: string) => withTenant(tenantId, async trx => Number((await sql<any>`select coalesce(sum(s.qty_on_hand), 0) as q from inventory_stock_levels s
    join inventory_items i on i.id = s.item_id where i.tenant_id = ${tenantId} and i.product_id = ${product}`.execute(trx)).rows[0].q));
  const heldOf = (tenantId: string) => withTenant(tenantId, async trx => Number((await sql<any>`select coalesce(sum(quantity - dispatched_quantity), 0) as q from finance_stock_allocations where tenant_id = ${tenantId} and not released`.execute(trx)).rows[0].q));
  const balanced = async (tenantId: string) => {
    const r = await withTenant(tenantId, async trx => (await sql<any>`select coalesce(sum(l.debit), 0) as d, coalesce(sum(l.credit), 0) as c from journal_lines l join journal_entries e on e.id = l.journal_entry_id where e.tenant_id = ${tenantId}`.execute(trx)).rows[0]);
    expect(Number(r.d)).toBeGreaterThan(0);
    expect(Number(r.d)).toBeCloseTo(Number(r.c), 2);
  };
  /** What one account holds: debits less credits. */
  const account = (tenantId: string, code: string) => withTenant(tenantId, async trx => Number((await sql<any>`select coalesce(sum(l.debit - l.credit), 0) as n from journal_lines l
    join journal_entries e on e.id = l.journal_entry_id join chart_of_accounts a on a.id = l.account_id where e.tenant_id = ${tenantId} and a.code = ${code}`.execute(trx)).rows[0].n));
  const billOf = (tenantId: string, orderNumber: string) => withTenant(tenantId, async trx => (await sql<any>`select * from supplier_bills where tenant_id = ${tenantId} and notes like ${`%${orderNumber}%`}`.execute(trx)).rows);
  const creditsOf = (invoiceId: string) => withTenant(merchant.tenantId, async trx => (await sql<any>`select n.credit_note_number, n.status, round(sum(l.rate * l.qty * (1 + l.tax_pct / 100)), 2) as total
    from credit_notes n join credit_note_lines l on l.credit_note_id = n.id where n.tenant_id = ${merchant.tenantId} and n.original_invoice_id = ${invoiceId} group by n.id order by n.created_at`.execute(trx)).rows);
  const order = (over: Record<string, unknown> = {}, quantity = 2, price = 50000) => ({
    request_key: randomUUID(), items: [{ listing_id: listing.id, quantity, expected_unit_price: price }],
    fulfilments: [{ seller_tenant_id: merchant.tenantId, mode: 'collection' }], recipient_name: 'Fixture Garage Stores', recipient_phone: '+255700000001', payment_method: 'bank', payment_reference: 'BANK-REF-1', ...over,
  });
  const verify = (o: any, amount?: number) => call('POST', `/v1/gulax/store/orders/${o.seller_order_id}/verify-payment`, merchant.token, {
    action: 'verify', ...(amount ? { record_payment_amount: amount, request_key: `pay-${o.id}` } : {}) });

  beforeAll(async () => {
    [garage, merchant, outsider] = [await createTestTenant(), await createTestTenant(), await createTestTenant()];
    for (const t of [garage, merchant, outsider]) {
      await withTenant(t.tenantId, async trx => {
        await trx.insertInto('tenant_settings').values({ tenant_id: t.tenantId, settings: JSON.stringify({ 'enabled-apps': { gulax: true, finops: true, tuma: t === merchant }, company: { currency: 'TZS' } }) } as any)
          .onConflict(oc => oc.column('tenant_id').doUpdateSet({ settings: JSON.stringify({ 'enabled-apps': { gulax: true, finops: true, tuma: t === merchant }, company: { currency: 'TZS' } }) })).execute();
        await GLService.seedChartOfAccounts(trx, t.tenantId);
      });
    }
    owner = await garage.addUser('OWNER');
    seller = await merchant.addUser('SELLER');
    [originOffice, destOffice] = await withTenant(merchant.tenantId, async trx => (await trx.insertInto('tuma_booking_offices')
      .values([{ tenant_id: merchant.tenantId, name: 'ZZ Origin' }, { tenant_id: merchant.tenantId, name: 'ZZ Destination' }] as any).returning('id').execute()).map(o => o.id));
    const p = await call('POST', '/v1/gulax/store/products', seller.token, { name: 'ZZ Clutch kit', code: 'ZZ-CLUTCH-1', sale_price: 50000, trade_price: 42000, purchase_price: 30000, unit: 'each', type: 'product', track_inventory: true, opening_stock: 10, status: 'active' });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    productId = p.body.id;
    const customer = await withTenant(garage.tenantId, async trx => (await trx.insertInto('customers').values({ tenant_id: garage.tenantId, name: 'ZZ Vehicle Owner', phone: '+255700000002' } as any).returning('id').executeTakeFirstOrThrow()).id);
    const v = await call('POST', '/v1/gulax/vehicles', owner.token, { customer_id: customer, registration: 'T 123 ZZZ', make: 'Hino', model: '500', year: 2022 });
    const j = await call('POST', '/v1/gulax/job-cards', owner.token, { vehicle_id: v.body.vehicle?.id ?? v.body.id, customer_id: customer, reported_fault: 'Slipping clutch' });
    jobId = j.body.jobCard?.id ?? j.body.job_card?.id ?? j.body.id;
    expect(jobId, JSON.stringify(j.body)).toBeTruthy();
  });

  afterAll(async () => {
    for (const t of [garage, merchant, outsider]) {
      if (!t) continue;
      await dbPlatform.deleteFrom('gulax_marketplace_orders' as any).where('buyer_tenant_id' as any, '=', t.tenantId).execute().catch(() => {});
      await t.cleanup();
    }
  });

  it('only a workspace that sells can publish, and only its own priced product', async () => {
    const pub = { product_id: productId, delivery_modes: ['collection', 'tuma_parcel'] };
    expect((await call('POST', `${M}/listings`, seller.token, pub)).status).toBe(403);
    expect((await call('PUT', '/v1/gulax/ecosystem/capabilities', merchant.token, { can_sell_marketplace: true })).status).toBe(200);
    expect((await call('POST', `${M}/listings`, garage.token, pub)).status).toBe(403);
    const r = await call('POST', `${M}/listings`, seller.token, pub);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    listing = r.body.listing;
  });

  it('nobody can call themselves a lender or an insurer', async () => {
    for (const k of ['can_underwrite_finance', 'can_underwrite_insurance']) expect((await call('PUT', '/v1/gulax/ecosystem/capabilities', merchant.token, { [k]: true })).status).toBe(403);
  });

  it('shows the buyer the retail price, no trade price and no stock count until the seller agrees', async () => {
    const before = (await call('GET', `${M}/listings/${listing.id}`, owner.token)).body.listing;
    expect(before).toMatchObject({ price: 50000, trade_price: null, availability_status: 'in_stock' });
    expect(JSON.stringify(before)).not.toMatch(/30000|stock_quantity|purchase_price/);
    expect((await call('POST', `${M}/sellers/${merchant.tenantId}/trade-request`, owner.token, { note: 'Fixture garage' })).body.trade_status).toBe('requested');
    expect((await call('GET', `${M}/listings/${listing.id}`, owner.token)).body.listing.price).toBe(50000);
    // The buyer can't approve itself.
    expect((await call('POST', `${M}/buyers/${garage.tenantId}/trade`, owner.token, { decision: 'approved' })).status).toBe(404);
    expect((await call('POST', `${M}/buyers/${garage.tenantId}/trade`, merchant.token, { decision: 'approved' })).status).toBe(200);
    expect((await call('GET', `${M}/listings/${listing.id}`, owner.token)).body.listing).toMatchObject({ price: 42000, price_tier: 'trade' });
    expect((await call('GET', `${M}/listings/${listing.id}`, outsider.token)).body.listing).toMatchObject({ price: 50000, trade_price: null });
    expect((await call('POST', `${M}/buyers/${garage.tenantId}/trade`, merchant.token, { decision: 'declined' })).status).toBe(200);
  });

  it('a listing follows its product', async () => {
    await call('PATCH', `/v1/gulax/store/products/${productId}`, seller.token, { sale_price: 51000 });
    expect((await call('GET', `${M}/listings/${listing.id}`, owner.token)).body.listing.price).toBe(51000);
    const stale = await call('POST', `${M}/orders`, owner.token, order());
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatch(/price is now 51000/);
    await call('PATCH', `/v1/gulax/store/products/${productId}`, seller.token, { sale_price: 50000 });
  });

  it('refuses bad orders and leaves nothing behind', async () => {
    const customerRole = await garage.addUser('CUSTOMER');
    expect((await call('POST', `${M}/orders`, customerRole.token, order())).status).toBe(403);
    expect((await call('POST', `${M}/orders`, merchant.token, order())).body.error).toMatch(/your own workspace/);
    expect((await call('POST', `${M}/orders`, owner.token, order({}, 11))).body.error).toMatch(/not enough in stock/);
    expect((await call('POST', `${M}/orders`, owner.token, order({ payment_method: 'pay_on_delivery' }))).body.error).toMatch(/needs payment before sending/);
    expect((await call('POST', `${M}/orders`, owner.token, order({ fulfilments: [{ seller_tenant_id: merchant.tenantId, mode: 'tuma_parcel', dest_office_id: destOffice }] }))).body.error).toMatch(/does not send parcels/);
    expect(await heldOf(merchant.tenantId)).toBe(0);
  });

  it('buys, pays, ships by Tuma, receives, fits and bills once', async () => {
    const set = await call('PUT', `${M}/settings`, merchant.token, { tuma_enabled: true, tuma_delivery_fee: 5000, tuma_origin_office_id: originOffice, contact_phone: '+255700000003' });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const fulfilments = [{ seller_tenant_id: merchant.tenantId, mode: 'tuma_parcel', dest_office_id: destOffice }];
    const cart = await call('POST', `${M}/cart`, owner.token, { items: [{ listing_id: listing.id, quantity: 3 }], fulfilments });
    expect(cart.body, JSON.stringify(cart.body)).toMatchObject({ ready: true });

    // The same click twice, at the same moment: one order.
    const body = order({ fulfilments, job_card_id: jobId }, 3);
    const both = await Promise.all([call('POST', `${M}/orders`, owner.token, body), call('POST', `${M}/orders`, owner.token, body)]);
    expect(both.map(r => r.status).sort(), JSON.stringify(both[0].body)).toEqual([200, 201]);
    const o = both[0].body.orders[0];
    expect(both[1].body.orders[0].id).toBe(o.id);
    expect(Number(o.total_amount)).toBe(cart.body.groups[0].total);
    expect(await heldOf(merchant.tenantId)).toBe(3);
    expect(await stockOf(merchant.tenantId, productId)).toBe(10);

    // The seller has a real invoice for the same total; the outsider sees nothing.
    const sale = (await call('GET', `/v1/gulax/store/orders/${o.seller_order_id}`, merchant.token)).body;
    expect(sale.order, JSON.stringify(sale)).toBeTruthy();
    expect(sale.order.total).toBe(Number(o.total_amount));
    expect(sale.order.invoice_number).toBe(o.seller_invoice_number);
    expect((await call('GET', `${M}/orders/${o.id}`, outsider.token)).status).toBe(404);

    expect((await call('POST', `${M}/orders/${o.id}/receive`, owner.token, { request_key: randomUUID(), lines: [{ item_id: o.items[0].id, accepted: 3 }] })).status).toBe(409);
    expect((await call('POST', `${M}/orders/${o.id}/dispatch`, seller.token, {})).body.error).toMatch(/Confirm the payment/);

    // Rejected, the stock is let go; a new reference holds it again.
    await call('POST', `/v1/gulax/store/orders/${o.seller_order_id}/verify-payment`, merchant.token, { action: 'reject', reason: 'Not on the statement' });
    expect(await heldOf(merchant.tenantId)).toBe(0);
    expect((await call('GET', `${M}/orders/${o.id}`, owner.token)).body.order).toMatchObject({ payment_status: 'rejected', payment_note: 'Not on the statement' });
    expect((await call('POST', `${M}/orders/${o.id}/payment-reference`, owner.token, { payment_reference: 'BANK-REF-2' })).body.order).toMatchObject({ payment_status: 'unverified', payment_reference: 'BANK-REF-2' });
    expect(await heldOf(merchant.tenantId)).toBe(3);
    const paid = await verify(o, Number(o.total_amount));
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect((await call('GET', `${M}/orders/${o.id}`, owner.token)).body.order.payment_status).toBe('verified');
    expect(await stockOf(merchant.tenantId, productId)).toBe(7);

    // The store screen can't finish a marketplace order behind the buyer's back.
    expect((await call('PATCH', `/v1/gulax/store/orders/${o.seller_order_id}`, merchant.token, { status: 'delivered' })).status).toBe(409);

    const sent = await Promise.all([call('POST', `${M}/orders/${o.id}/dispatch`, seller.token, {}), call('POST', `${M}/orders/${o.id}/dispatch`, seller.token, {})]);
    expect(sent.map(s => s.status), JSON.stringify(sent[0].body)).toEqual([200, 200]);
    const parcels = await withTenant(merchant.tenantId, trx => trx.selectFrom('tuma_parcels').selectAll().where('tenant_id', '=', merchant.tenantId).execute());
    expect(parcels).toHaveLength(1);
    expect(sent[0].body.order).toMatchObject({ tuma_parcel_id: parcels[0].id, tuma_tracking_code: parcels[0].parcel_number, tuma_delivery_status: 'RECEIVED' });
    expect(await stockOf(merchant.tenantId, productId)).toBe(7);

    // Tuma's own screens move the parcel; the buyer follows it.
    const vehicle = await withTenant(merchant.tenantId, async trx => (await sql<any>`select column_name from information_schema.columns where table_name = 'tuma_vehicles' and is_nullable = 'NO' and column_default is null`.execute(trx)).rows.map(r => r.column_name));
    const vehicleId = await withTenant(merchant.tenantId, async trx => (await trx.insertInto('tuma_vehicles').values(Object.fromEntries(vehicle.map(c => [c, c === 'tenant_id' ? merchant.tenantId : 'ZZ 1'])) as any).returning('id').executeTakeFirstOrThrow()).id);
    expect((await call('PATCH', `/v1/tuma/parcels/${parcels[0].id}/dispatch`, merchant.token, { vehicle_id: vehicleId })).status).toBe(200);
    await call('PATCH', `/v1/tuma/parcels/${parcels[0].id}/offload`, merchant.token, {});
    const seen = (await call('GET', `${M}/orders/${o.id}`, owner.token)).body;
    expect(seen.order.tuma_delivery_status).toBe('OFFLOADED');
    expect(seen.tracking.map((t: any) => t.status)).toEqual(['RECEIVED', 'DISPATCHED', 'OFFLOADED']);

    // Receipt in two parts, never more than ordered, and a repeat changes nothing.
    const item = o.items[0].id;
    const over = await call('POST', `${M}/orders/${o.id}/receive`, owner.token, { request_key: randomUUID(), lines: [{ item_id: item, accepted: 4 }] });
    expect(over.status).toBe(409);
    const first = { request_key: randomUUID(), lines: [{ item_id: item, accepted: 2 }] };
    const r1 = await call('POST', `${M}/orders/${o.id}/receive`, owner.token, first);
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    expect(r1.body.order.status).toBe('partially_received');
    expect((await call('POST', `${M}/orders/${o.id}/receive`, owner.token, first)).body.replayed).toBe(true);
    expect((await call('POST', `${M}/orders/${o.id}/receive`, owner.token, { request_key: randomUUID(), lines: [{ item_id: item, accepted: 2 }] })).body.error).toMatch(/only 1 left/);
    expect((await call('POST', `${M}/orders/${o.id}/receive`, owner.token, { request_key: randomUUID(), lines: [{ item_id: item, accepted: 1 }] })).body.order.status).toBe('received');
    const mine = r1.body.order.items[0].buyer_product_id;
    expect(await stockOf(garage.tenantId, mine)).toBe(3);

    // One supplier bill for the whole order, for the invoice's total, already paid. Goods, payable and bank each move once.
    const bills = await billOf(garage.tenantId, o.order_number);
    expect(bills).toHaveLength(1);
    expect(bills[0]).toMatchObject({ status: 'PAID', supplier_name: o.seller_tenant_name });
    expect([Number(bills[0].total), Number(bills[0].paid_amount)]).toEqual([Number(o.total_amount), Number(o.total_amount)]);
    expect(r1.body.order.buyer_bill_number).toBe(bills[0].bill_number);
    expect((await call('GET', `${M}/orders?side=buyer`, owner.token)).body.orders[0]).toMatchObject({ buyer_bill_number: bills[0].bill_number, items: [{ id: item }] });
    for (const r of [await call('GET', `${M}/orders/${o.id}`, merchant.token), await call('GET', `${M}/orders?side=seller`, merchant.token)]) expect(JSON.stringify(r.body)).not.toContain('buyer_bill');
    expect(await account(garage.tenantId, '2050')).toBeCloseTo(0, 2);
    expect(await account(garage.tenantId, '2000')).toBeCloseTo(0, 2);
    expect(await account(garage.tenantId, '1010')).toBeCloseTo(-Number(o.total_amount), 2);

    const fitted = await Promise.all([call('POST', `${M}/orders/${o.id}/issue-to-job`, owner.token, {}), call('POST', `${M}/orders/${o.id}/issue-to-job`, owner.token, {})]);
    expect(fitted.map(f => f.status), JSON.stringify(fitted.map(f => f.body))).toEqual([200, 200]);
    expect(fitted.map(f => f.body.replayed).sort()).toEqual([false, true]);
    expect(await stockOf(garage.tenantId, mine)).toBe(0);
    const lines = await withTenant(garage.tenantId, async trx => (await sql<any>`select l.quantity, l.cost_rate from finance_industry_work_lines l join finance_job_cards j on j.work_id = l.work_id where j.id = ${jobId} and l.kind = 'material'`.execute(trx)).rows);
    expect(lines.map(l => [Number(l.quantity), Number(l.cost_rate)])).toEqual([[3, 50000]]);
    expect((await call('POST', `${M}/orders/${o.id}/return`, owner.token, { reason: 'Changed our minds' })).status).toBe(409);

    const invoices = await withTenant(merchant.tenantId, trx => trx.selectFrom('sales_invoices').select(['id', 'status', 'received']).where('tenant_id', '=', merchant.tenantId).execute());
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({ status: 'Paid' });
    await balanced(merchant.tenantId); await balanced(garage.tenantId);
  });

  it('two buyers racing for the last units: one order', async () => {
    const rest = await stockOf(merchant.tenantId, productId);
    const bodies = [order({}, rest), order({}, rest)];
    const r = await Promise.all([call('POST', `${M}/orders`, owner.token, bodies[0]), call('POST', `${M}/orders`, outsider.token, bodies[1])]);
    expect(r.map(x => x.status).sort(), JSON.stringify(r.map(x => x.body))).toEqual([201, 409]);
    expect(await heldOf(merchant.tenantId)).toBe(rest);
    const winner = r[0].status === 201 ? { o: r[0].body.orders[0], t: owner.token } : { o: r[1].body.orders[0], t: outsider.token };
    // Cancelled before it is sent: the hold, the invoice and the journal are undone.
    expect((await call('POST', `${M}/orders/${winner.o.id}/cancel`, winner.t, { reason: 'Bought elsewhere' })).body.order.status).toBe('cancelled');
    expect(await heldOf(merchant.tenantId)).toBe(0);
    expect((await call('GET', `/v1/gulax/store/orders/${winner.o.seller_order_id}`, merchant.token)).body.order).toMatchObject({ status: 'cancelled', invoice_status: 'Void' });
  });

  it('pay on delivery, refused units, and a return that moves the stock back', async () => {
    await call('PUT', `${M}/settings`, merchant.token, { allow_pay_on_delivery: true });
    const before = await stockOf(merchant.tenantId, productId);
    const o = (await call('POST', `${M}/orders`, outsider.token, order({ payment_method: 'pay_on_delivery', payment_reference: undefined }))).body.orders[0];
    expect((await call('POST', `${M}/orders/${o.id}/dispatch`, seller.token, {})).body.order.status).toBe('dispatched');
    expect(await stockOf(merchant.tenantId, productId)).toBe(before - 2);
    expect((await call('POST', `${M}/orders/${o.id}/cancel`, outsider.token, { reason: 'Too late' })).status).toBe(409);
    const lines = [{ item_id: o.items[0].id, accepted: 1, rejected: 1 }];
    expect((await call('POST', `${M}/orders/${o.id}/receive`, outsider.token, { request_key: randomUUID(), lines })).status).toBe(400);
    const got = await call('POST', `${M}/orders/${o.id}/receive`, outsider.token, { request_key: randomUUID(), lines, note: 'One box crushed' });
    expect(got.body.order).toMatchObject({ status: 'discrepancy', discrepancy_notes: 'One box crushed' });
    const mine = got.body.order.items[0].buyer_product_id;
    expect((await call('POST', `${M}/orders/${o.id}/accept-return`, merchant.token, {})).status).toBe(409);
    expect((await call('POST', `${M}/orders/${o.id}/return`, outsider.token, { reason: 'Sending both back' })).status).toBe(200);
    const back = await call('POST', `${M}/orders/${o.id}/accept-return`, merchant.token, {});
    expect(back.body, JSON.stringify(back.body)).toMatchObject({ refund_due: 0, order: { status: 'returned' } });
    expect(await stockOf(outsider.tenantId, mine)).toBe(0);
    // The credit note clears the whole invoice, and the buyer owes nothing. A second click changes nothing.
    expect((await call('POST', `${M}/orders/${o.id}/accept-return`, merchant.token, {})).body.replayed).toBe(true);
    const notes = await creditsOf(o.seller_invoice_id);
    expect(notes.map(n => [n.credit_note_number, Number(n.total)])).toEqual([[back.body.order.return_credit_note_number, Number(o.total_amount)]]);
    const inv = await withTenant(merchant.tenantId, trx => trx.selectFrom('sales_invoices').select('status').where('tenant_id', '=', merchant.tenantId).where('id', '=', o.seller_invoice_id).executeTakeFirstOrThrow());
    expect(inv.status).toBe('Credited');
    const [bill] = await billOf(outsider.tenantId, o.order_number);
    expect([Number(bill.total), Number(bill.credited_amount), Number(bill.paid_amount)]).toEqual([Number(o.total_amount), Number(o.total_amount), 0]);
    for (const code of ['2050', '2000', '1300']) expect(await account(outsider.tenantId, code)).toBeCloseTo(0, 2);
    expect(await stockOf(merchant.tenantId, productId)).toBe(before);
    await balanced(merchant.tenantId); await balanced(outsider.tenantId);
  });

  it('credits refused units on both sides, pays the rest, and refunds a paid return', async () => {
    const shelf = await stockOf(merchant.tenantId, productId);
    const seller1100 = await account(merchant.tenantId, '1100');
    const bank = await account(outsider.tenantId, '1010');
    const o = (await call('POST', `${M}/orders`, outsider.token, order({ payment_method: 'pay_on_delivery', payment_reference: undefined }))).body.orders[0];
    const half = Number(o.total_amount) / 2;
    expect((await call('POST', `${M}/orders/${o.id}/accept-refused`, merchant.token, {})).status).toBe(409);
    await call('POST', `${M}/orders/${o.id}/dispatch`, seller.token, {});
    await call('POST', `${M}/orders/${o.id}/receive`, outsider.token, { request_key: randomUUID(), lines: [{ item_id: o.items[0].id, accepted: 1, rejected: 1 }], note: 'Wrong size' });
    expect((await call('POST', `${M}/orders/${o.id}/accept-refused`, outsider.token, {})).status).toBe(404);
    const both = await Promise.all([call('POST', `${M}/orders/${o.id}/accept-refused`, merchant.token, {}), call('POST', `${M}/orders/${o.id}/accept-refused`, merchant.token, {})]);
    expect(both.map(r => r.body.replayed).sort(), JSON.stringify(both.map(r => r.body))).toEqual([false, true]);
    expect((await creditsOf(o.seller_invoice_id)).map(n => Number(n.total))).toEqual([half]);
    expect(await stockOf(merchant.tenantId, productId)).toBe(shelf - 1);
    let [bill] = await billOf(outsider.tenantId, o.order_number);
    expect([bill.status, Number(bill.credited_amount)]).toEqual(['PARTIAL', half]);
    expect(await account(outsider.tenantId, '2050')).toBeCloseTo(0, 2);

    // The seller records the cash on delivery: the buyer's bill is paid by the same amount, once.
    const paid = await call('POST', `/v1/gulax/store/orders/${o.seller_order_id}/payments`, merchant.token, { amount: half, method: 'cash', request_key: `cod-${o.id}` });
    expect(paid.status, JSON.stringify(paid.body)).toBeLessThan(300);
    await call('POST', `/v1/gulax/store/orders/${o.seller_order_id}/payments`, merchant.token, { amount: half, method: 'cash', request_key: `cod-${o.id}` });
    [bill] = await billOf(outsider.tenantId, o.order_number);
    expect([bill.status, Number(bill.paid_amount)]).toEqual(['PAID', half]);
    expect(await account(outsider.tenantId, '2000')).toBeCloseTo(0, 2);
    expect(await account(outsider.tenantId, '1010')).toBeCloseTo(bank - half, 2);

    // Then the good one goes back too: the second note covers only what was left, and the seller owes the money back.
    await call('POST', `${M}/orders/${o.id}/return`, outsider.token, { reason: 'Not needed now' });
    const back = await call('POST', `${M}/orders/${o.id}/accept-return`, merchant.token, {});
    expect(back.body, JSON.stringify(back.body)).toMatchObject({ refund_due: half, order: { status: 'returned' } });
    expect((await creditsOf(o.seller_invoice_id)).map(n => Number(n.total))).toEqual([half, half]);
    expect(await stockOf(merchant.tenantId, productId)).toBe(shelf);
    expect(await account(merchant.tenantId, '1100')).toBeCloseTo(seller1100 - half, 2);
    expect(await account(outsider.tenantId, '2000')).toBeCloseTo(half, 2);
    for (const code of ['2050', '1300']) expect(await account(outsider.tenantId, code)).toBeCloseTo(0, 2);

    // The seller pays it back. Only managers may, a reference is needed, and two clicks pay once.
    const sellerBank = await account(merchant.tenantId, '1010');
    const refund = { method: 'mpesa', reference: 'MPESA-BACK-1', request_key: `refund-${o.id}` };
    expect((await call('POST', `${M}/orders/${o.id}/refund`, seller.token, refund)).status).toBe(403);
    expect((await call('POST', `${M}/orders/${o.id}/refund`, outsider.token, refund)).status).toBe(404);
    expect((await call('POST', `${M}/orders/${o.id}/refund`, merchant.token, { ...refund, reference: undefined })).status).toBe(400);
    const sent = await Promise.all([1, 2].map(() => call('POST', `${M}/orders/${o.id}/refund`, merchant.token, refund)));
    expect(sent.map(r => r.status).sort(), JSON.stringify(sent.map(r => r.body))).toEqual([200, 201]);
    expect((await call('POST', `${M}/orders/${o.id}/refund`, merchant.token, { ...refund, request_key: randomUUID() })).status).toBe(409);
    expect(sent[0].body.order).toMatchObject({ refund_due: '0.00', refunds: [{ status: 'sent', reference: 'MPESA-BACK-1' }] });
    expect(sent[0].body.order.refunds).toHaveLength(1);
    expect(Number(sent[0].body.order.refunds[0].amount)).toBe(half);
    expect(await account(merchant.tenantId, '1100')).toBeCloseTo(seller1100, 2);
    expect(await account(merchant.tenantId, '1010')).toBeCloseTo(sellerBank - half, 2);
    const inv = await withTenant(merchant.tenantId, trx => trx.selectFrom('sales_invoices').select(['status', 'received']).where('tenant_id', '=', merchant.tenantId).where('id', '=', o.seller_invoice_id).executeTakeFirstOrThrow());
    expect([inv.status, Number(inv.received)]).toEqual(['Credited', 0]);

    // The buyer can't find it, the seller corrects the reference, and the buyer's books change only once it has arrived.
    const at = `${M}/orders/${o.id}/refunds/${sent[0].body.order.refunds[0].id}`;
    expect((await call('POST', `${at}/confirm`, merchant.token, { received: true })).status).toBe(404);
    expect((await call('POST', `${at}/confirm`, outsider.token, { received: false, note: 'Not in the statement' })).body.order.refunds[0]).toMatchObject({ status: 'not_found', buyer_note: 'Not in the statement' });
    expect((await call('POST', `${at}/reference`, outsider.token, { reference: 'X' })).status).toBe(404);
    expect((await call('POST', `${at}/reference`, merchant.token, { reference: 'MPESA-BACK-2' })).body.order.refunds[0]).toMatchObject({ status: 'sent', reference: 'MPESA-BACK-2', buyer_note: null });
    expect(await account(outsider.tenantId, '1010')).toBeCloseTo(bank - half, 2);
    const got = await Promise.all([1, 2].map(() => call('POST', `${at}/confirm`, outsider.token, { received: true })));
    expect(got.map(r => r.body.replayed).sort(), JSON.stringify(got.map(r => r.body))).toEqual([false, true]);
    expect(await account(outsider.tenantId, '1010')).toBeCloseTo(bank, 2);
    expect(await account(outsider.tenantId, '2000')).toBeCloseTo(0, 2);
    [bill] = await billOf(outsider.tenantId, o.order_number);
    expect([bill.status, Number(bill.paid_amount)]).toEqual(['PAID', 0]);
    expect((await call('POST', `${at}/confirm`, outsider.token, { received: false })).status).toBe(409);
    expect((await call('POST', `${at}/reference`, merchant.token, { reference: 'LATE' })).status).toBe(409);
    expect((await call('GET', `${M}/orders/${o.id}`, owner.token)).status).toBe(404);
    await balanced(merchant.tenantId); await balanced(outsider.tenantId);
  });

  it('lets only the seller cancel a paid order, and owes the money back', async () => {
    const [shelf, held, ar] = [await stockOf(merchant.tenantId, productId), await heldOf(merchant.tenantId), await account(merchant.tenantId, '1100')];
    const buyerBank = await account(outsider.tenantId, '1010');
    const o = (await call('POST', `${M}/orders`, outsider.token, order({}, 1))).body.orders[0];
    expect((await verify(o, Number(o.total_amount))).status).toBe(200);
    expect((await call('POST', `${M}/orders/${o.id}/cancel`, outsider.token, { reason: 'Changed my mind' })).status).toBe(409);
    const gone = await call('POST', `${M}/orders/${o.id}/cancel`, merchant.token, { reason: 'Out of stock' });
    expect(gone.body.order, JSON.stringify(gone.body)).toMatchObject({ status: 'cancelled', return_credit_note_number: expect.any(String) });
    expect(Number(gone.body.order.refund_due)).toBe(Number(o.total_amount));
    expect([await stockOf(merchant.tenantId, productId), await heldOf(merchant.tenantId)]).toEqual([shelf, held]);
    const paid = await call('POST', `${M}/orders/${o.id}/refund`, merchant.token, { method: 'cash', request_key: randomUUID() });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect(await account(merchant.tenantId, '1100')).toBeCloseTo(ar, 2);
    // Nothing was delivered, so the buyer never had a bill and there is nothing to undo.
    expect((await call('POST', `${M}/orders/${o.id}/refunds/${paid.body.order.refunds[0].id}/confirm`, outsider.token, { received: true })).body.order.refunds[0].status).toBe('received');
    expect(await account(outsider.tenantId, '1010')).toBeCloseTo(buyerBank, 2);
    await balanced(merchant.tenantId); await balanced(outsider.tenantId);
  });

  it('holds the bill when the buyer approves bills, and pays it once approved', async () => {
    const approver = await outsider.addUser('MANAGER');
    const settings = { 'enabled-apps': { gulax: true, finops: true }, company: { currency: 'TZS' } };
    const save = (extra: object) => withTenant(outsider.tenantId, trx => trx.updateTable('tenant_settings').set({ settings: JSON.stringify({ ...settings, ...extra }) } as any).where('tenant_id', '=', outsider.tenantId).execute());
    await save({ ap_approval_required: true });
    await withTenant(outsider.tenantId, trx => trx.insertInto('ap_approval_workflows').values({ tenant_id: outsider.tenantId, name: 'ZZ Bills', min_amount: '0', approver_user_id: approver.userId, active: true } as any).execute());
    const o = (await call('POST', `${M}/orders`, outsider.token, order({}, 1))).body.orders[0];
    expect((await verify(o, Number(o.total_amount))).status).toBe(200);
    await call('POST', `${M}/orders/${o.id}/dispatch`, seller.token, {});
    await call('POST', `${M}/orders/${o.id}/receive`, outsider.token, { request_key: randomUUID(), lines: [{ item_id: o.items[0].id, accepted: 1 }] });
    let [bill] = await billOf(outsider.tenantId, o.order_number);
    expect([bill.status, Number(bill.paid_amount)]).toEqual(['PENDING_APPROVAL', 0]);
    expect(await account(outsider.tenantId, '2050')).toBeCloseTo(-50000, 2);
    const ok = await call('POST', `/v1/bills/${bill.id}/approve`, approver.token, {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    [bill] = await billOf(outsider.tenantId, o.order_number);
    expect([bill.status, Number(bill.paid_amount)]).toEqual(['PAID', Number(o.total_amount)]);
    expect(await account(outsider.tenantId, '2050')).toBeCloseTo(0, 2);
    await save({});
  });

  it('a quote becomes one order at the agreed price', async () => {
    const ask = await call('POST', `${M}/rfqs`, owner.token, { items: [{ listing_id: listing.id, quantity: 2 }], recipient_name: 'Stores', recipient_phone: '+255700000001', notes: 'Best price?' });
    expect(ask.status, JSON.stringify(ask.body)).toBe(201);
    const id = ask.body.rfq.id;
    const price = (unit_price: number, valid_days = 7) => call('POST', `${M}/rfqs/${id}/quote`, seller.token, { prices: [{ listing_id: listing.id, unit_price }], valid_days });
    expect((await call('GET', `${M}/rfqs/${id}`, outsider.token)).status).toBe(404);
    const q1 = (await price(46000)).body.rfq;
    expect((await call('POST', `${M}/rfqs/${id}/answer`, owner.token, { action: 'counter', notes: '44,000 each?' })).body.rfq.status).toBe('countered');
    const q2 = (await price(45000)).body.rfq;
    expect((await call('GET', `${M}/rfqs?side=seller`, seller.token)).body.rfqs[0]).toMatchObject({ id, status: 'quoted' });
    expect((await call('POST', `${M}/rfqs/${id}/accept`, owner.token, { revision: q1.revision, payment_method: 'bank' })).body.error).toMatch(/changed this quote/);
    await dbPlatform.updateTable('gulax_marketplace_rfqs' as any).set({ expires_at: new Date(Date.now() - 1000) } as any).where('id' as any, '=', id).execute();
    expect((await call('POST', `${M}/rfqs/${id}/accept`, owner.token, { revision: q2.revision, payment_method: 'bank' })).body.error).toMatch(/expired/);
    const q3 = (await price(45000)).body.rfq;
    const yes = { revision: q3.revision, payment_method: 'bank', payment_reference: 'BANK-REF-9' };
    const [a, b] = await Promise.all([call('POST', `${M}/rfqs/${id}/accept`, owner.token, yes), call('POST', `${M}/rfqs/${id}/accept`, owner.token, yes)]);
    expect([a.status, b.status].sort(), JSON.stringify(a.body)).toEqual([200, 201]);
    expect(a.body.order.id).toBe(b.body.order.id);
    expect(Number(a.body.order.items[0].unit_price)).toBe(45000);
    expect(Number(a.body.order.total_amount)).toBe(Number(q3.quoted_total));
    expect((await call('GET', `${M}/rfqs/${id}`, owner.token)).body.rfq).toMatchObject({ status: 'converted', converted_order_id: a.body.order.id });
  });

  it('carries VAT: claimed back by a buyer who can, a cost for one who can\'t', async () => {
    for (const t of [merchant, garage, outsider]) {
      await withTenant(t.tenantId, async trx => {
        await ensureJurisdictionCodes(trx, t.tenantId, 'TZ');
        await trx.updateTable('tax_codes').set({ is_default: false }).where('tenant_id', '=', t.tenantId).execute();
        // The outsider has no default treatment, so nothing may be claimed for it.
        if (t !== outsider) await sql`update tax_codes set is_default = true, input_tax_recoverable = true where id = (select id from tax_codes where tenant_id = ${t.tenantId} and rate = 18 and applies_to in ('BOTH', ${t === merchant ? 'SALES' : 'PURCHASE'}) order by applies_to limit 1)`.execute(trx);
      });
    }
    for (const t of [{ who: garage, token: owner.token, claim: 9000 }, { who: outsider, token: outsider.token, claim: 0 }]) {
      const at = async () => Object.fromEntries(await Promise.all(['1150', '2050', '2000', '5010'].map(async k => [k, await account(t.who.tenantId, k)])));
      const before = await at();
      const o = (await call('POST', `${M}/orders`, t.token, order({ payment_method: 'pay_on_delivery', payment_reference: undefined }, 1))).body.orders[0];
      expect(Number(o.total_amount), JSON.stringify(o)).toBe(59000);
      await call('POST', `${M}/orders/${o.id}/dispatch`, seller.token, {});
      await call('POST', `${M}/orders/${o.id}/receive`, t.token, { request_key: randomUUID(), lines: [{ item_id: o.items[0].id, accepted: 1 }] });
      const [bill] = await billOf(t.who.tenantId, o.order_number);
      expect([Number(bill.subtotal), Number(bill.tax_amount), Number(bill.total)]).toEqual([50000, 9000, 59000]);
      const billed = await at();
      expect([billed['1150'] - before['1150'], billed['2050'] - before['2050'], billed['2000'] - before['2000'], billed['5010'] - before['5010']]).toEqual([t.claim, 0, -59000, 9000 - t.claim]);
      await call('POST', `${M}/orders/${o.id}/return`, t.token, { reason: 'Wrong part' });
      expect((await call('POST', `${M}/orders/${o.id}/accept-return`, merchant.token, {})).body.order.status).toBe('returned');
      expect(await at()).toEqual(before);
      await balanced(t.who.tenantId);
    }
    await balanced(merchant.tenantId);
  });

  it('a paused or withdrawn listing can\'t be bought', async () => {
    await call('POST', `${M}/listings/${listing.id}/pause`, seller.token, {});
    expect((await call('GET', `${M}/listings/${listing.id}`, owner.token)).status).toBe(404);
    expect((await call('POST', `${M}/orders`, owner.token, order({}, 1))).body.error).toMatch(/no longer on the marketplace/);
  });

  it('never names a buyer\'s user in the seller\'s books', async () => {
    const foreign = await withTenant(merchant.tenantId, async trx => (await sql<any>`select x.created_by from (
        select created_by from finance_stock_allocations where tenant_id = ${merchant.tenantId} union all select created_by from gulax_store_orders where tenant_id = ${merchant.tenantId}
        union all select created_by from sales_invoices where tenant_id = ${merchant.tenantId} union all select created_by from journal_entries where tenant_id = ${merchant.tenantId}
        union all select actor_id from inventory_movements where tenant_id = ${merchant.tenantId}) x
      where x.created_by is not null and x.created_by not in (select id from users where tenant_id = ${merchant.tenantId})`.execute(trx)).rows);
    expect(foreign).toEqual([]);
  });
});
