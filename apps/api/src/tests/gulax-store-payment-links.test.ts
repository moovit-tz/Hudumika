import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { GLService } from '../services/gl.service.js';
import { createTestTenant, getApp, authHeaders, type TestTenant } from './helpers.js';

let a: TestTenant;
let b: TestTenant;
let manager: { userId: string; token: string };
let cashier: { userId: string; token: string };
let productId: string;
let customerId: string;

const app = () => getApp();
const call = async (method: any, url: string, payload?: any, tok = cashier.token) =>
  (await app()).inject({ method, url, headers: authHeaders(tok), ...(payload !== undefined ? { payload } : {}) });

async function heldQty(orderId: string) {
  return withTenant(a.tenantId, async trx => Number((await sql<{ q: string }>`
    SELECT coalesce(sum(quantity), 0) AS q FROM finance_stock_allocations
    WHERE tenant_id = ${a.tenantId}::uuid AND NOT released AND store_order_id = ${orderId}::uuid
  `.execute(trx)).rows[0].q));
}

async function onHandQty() {
  return withTenant(a.tenantId, async trx => Number((await sql<{ q: string }>`
    SELECT coalesce(sum(sl.qty_on_hand), 0) AS q FROM inventory_stock_levels sl
    JOIN inventory_items ii ON ii.id = sl.item_id
    WHERE sl.tenant_id = ${a.tenantId}::uuid AND ii.product_id = ${productId}
  `.execute(trx)).rows[0].q));
}

beforeAll(async () => {
  a = await createTestTenant();
  b = await createTestTenant();
  manager = await a.addUser('MANAGER');
  cashier = await a.addUser('SALES');

  await withTenant(b.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({
      tenant_id: b.tenantId,
      settings: JSON.stringify({ 'enabled-apps': { gulax: true, finops: true } }),
    } as any).onConflict(oc => oc.column('tenant_id').doUpdateSet({
      settings: JSON.stringify({ 'enabled-apps': { gulax: true, finops: true } }),
    } as any)).execute();
  });

  await withTenant(a.tenantId, async trx => {
    await trx.insertInto('tenant_settings').values({
      tenant_id: a.tenantId,
      settings: JSON.stringify({
        'enabled-apps': { gulax: true, finops: true },
        company: { currency: 'TZS', country: 'TZ' },
        'gw-selcom': { enabled: true, sandbox: true, apiKey: 'selcom-key' },
        'gw-flutterwave': { enabled: false, sandbox: true },
      }),
    } as any).onConflict(oc => oc.column('tenant_id').doUpdateSet({
      settings: JSON.stringify({
        'enabled-apps': { gulax: true, finops: true },
        company: { currency: 'TZS', country: 'TZ' },
        'gw-selcom': { enabled: true, sandbox: true, apiKey: 'selcom-key' },
        'gw-flutterwave': { enabled: false, sandbox: true },
      }),
    } as any)).execute();
    await GLService.seedChartOfAccounts(trx, a.tenantId);
    customerId = (await trx.insertInto('customers').values({
      tenant_id: a.tenantId,
      name: 'Payment Link Buyer',
      phone: '+255712345678',
      email: 'buyer@example.com',
    } as any).returning('id').executeTakeFirstOrThrow()).id;
  });

  const p = await call('POST', '/v1/gulax/store/products', {
    name: 'Payment Link Brake Pad',
    code: 'PL-BP-01',
    sale_price: 85000,
    purchase_price: 50000,
    unit: 'set',
    type: 'product',
    track_inventory: true,
    status: 'active',
  }, manager.token);
  expect(p.statusCode).toBe(201);
  productId = p.json().id;

  const stk = await call('POST', `/v1/gulax/store/products/${productId}/stock`, {
    quantity: 4,
    notes: 'Opening stock',
  }, manager.token);
  expect(stk.statusCode).toBe(201);
}, 120000);

afterAll(async () => {
  if (a?.tenantId) {
    await withTenant(a.tenantId, async trx => {
      await sql`DELETE FROM gulax_hudupay_requests WHERE tenant_id = ${a.tenantId}::uuid`.execute(trx);
      await sql`DELETE FROM gulax_store_orders WHERE tenant_id = ${a.tenantId}::uuid`.execute(trx);
    });
  }
  await a?.cleanup();
  await b?.cleanup();
});

it('lists configured Hudumika gateways alongside HuduPay', async () => {
  const res = await call('GET', '/v1/gulax/store/payment-options');
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body.hudupay).toBeTruthy();
  expect(body.hudupay.label).toContain('HuduPay');
  expect(body.gateways.map((g: any) => g.id)).toEqual(['selcom']);
  expect(body.gateways[0].name).toBe('Selcom');
});

it('generates HuduPay payment link & prompt, holds stock while pending, settles & issues stock on completion', async () => {
  const createRes = await call('POST', '/v1/gulax/store/orders', {
    request_key: `rk-${randomUUID()}`,
    customer_id: customerId,
    customer_name: 'Payment Link Buyer',
    customer_phone: '0712345678',
    payment_method: 'hudupay',
    source: 'gms_marketplace',
    items: [{ product_id: productId, quantity: 1 }],
  });
  expect(createRes.statusCode).toBe(201);
  const created = createRes.json();
  expect(created.payment_link).toContain(`/pay/invoice/${created.invoice_id}`);
  expect(await heldQty(created.id)).toBe(1);
  expect(await onHandQty()).toBe(4);

  const linkRes = await call('POST', `/v1/gulax/store/orders/${created.id}/payment-link`, {
    channel: 'hudupay',
    phone: '0712345678',
  });
  expect(linkRes.statusCode).toBe(200);
  const linkBody = linkRes.json();
  expect(linkBody.channel).toBe('hudupay');
  expect(linkBody.payment_link).toContain(`/pay/invoice/${created.invoice_id}`);
  expect(linkBody.hudupay_request).toBeTruthy();
  expect(linkBody.hudupay_request.status).toBe('PENDING');

  // Re-posting reuses pending request cleanly instead of erroring
  const replayRes = await call('POST', `/v1/gulax/store/orders/${created.id}/payment-link`, {
    channel: 'hudupay',
    phone: '0712345678',
  });
  expect(replayRes.statusCode).toBe(200);
  expect(replayRes.json().hudupay_request.id).toBe(linkBody.hudupay_request.id);

  // Cross-tenant access must be blocked
  const otherToken = (await b.addUser('MANAGER')).token;
  const crossRes = await call('POST', `/v1/gulax/store/orders/${created.id}/payment-link`, {
    channel: 'hudupay',
    phone: '0712345678',
  }, otherToken);
  expect(crossRes.statusCode).toBe(404);

  // Simulate HuduPay settlement delay elapsed (>4s in simulated mode) so reconcileHuduPay posts invoice payment
  await withTenant(a.tenantId, async trx => {
    await sql`
      UPDATE gulax_hudupay_requests
      SET requested_at = now() - interval '10 seconds'
      WHERE tenant_id = ${a.tenantId}::uuid AND invoice_id = ${created.invoice_id}::uuid
    `.execute(trx);
  });

  const statusRes = await call('GET', `/v1/gulax/store/orders/${created.id}/payment-status`);
  expect(statusRes.statusCode).toBe(200);
  const statusBody = statusRes.json();
  expect(statusBody.paid).toBe(true);
  expect(statusBody.status).toBe('confirmed');
  expect(statusBody.payment_verification_status).toBe('verified');
  expect(statusBody.invoice_status).toBe('Paid');
  expect(await heldQty(created.id)).toBe(0);
  expect(await onHandQty()).toBe(3);
}, 120000);

it('generates a payment link for any configured Hudumika gateway (e.g. Selcom)', async () => {
  const createRes = await call('POST', '/v1/gulax/store/orders', {
    request_key: `rk-${randomUUID()}`,
    customer_id: customerId,
    payment_method: 'gateway:selcom',
    source: 'gms_marketplace',
    items: [{ product_id: productId, quantity: 1 }],
  });
  expect(createRes.statusCode).toBe(201);
  const orderId = createRes.json().id;
  const invoiceId = createRes.json().invoice_id;

  const linkRes = await call('POST', `/v1/gulax/store/orders/${orderId}/payment-link`, {
    channel: 'gateway',
    gateway_id: 'selcom',
  });
  expect(linkRes.statusCode).toBe(200);
  const body = linkRes.json();
  expect(body.channel).toBe('gateway');
  expect(body.gateway).toBe('selcom');
  expect(body.gateway_name).toBe('Selcom');
  expect(body.payment_link).toContain(`/pay/invoice/${invoiceId}?gateway=selcom`);
}, 120000);
