import { z } from 'zod';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { InventoryService } from './inventory.service.js';
import { defaultTaxCode } from './tax-code.service.js';
import { invoiceGrandTotal, invoiceNetAndTax } from './invoice-totals.js';
import { hudumikaAppBaseUrl } from './invoice-payment-link.service.js';
import { assertPeriodOpenForJurisdictions, invoiceJurisdictions, isPeriodError, reverseDocumentJournals } from './vat-period.service.js';
import { getNextCustomerDocNumber, getNextDocNumber } from '../lib/doc-numbering.js';
import { GLService } from './gl.service.js';
import { invoiceJournalLines } from '../routes/invoices.routes.js';
import { commitUnitInTrx, transitionUnitByReferenceInTrx, UnitCommitmentError } from './gulax-unit-commitment.service.js';

/**
 * A Gulax store sale: one invoice, its stock and its journal, in the caller's transaction.
 * Used by the till and online store (gulax-store.routes.ts) and by the shared marketplace
 * (gulax-marketplace.service.ts), so every sale is made and cancelled the same way.
 */

export class HttpError extends Error {
  constructor(public statusCode: number, message: string, public detail?: Record<string, unknown>) { super(message); }
}
type Trx = Transaction<Database>;
export const MARKETPLACE_SOURCE = 'marketplace';
const uuid = z.string().uuid();
const productId = z.string().trim().min(1).max(64);

/**
 * Stock for an order whose payment isn't verified yet is reserved, not issued (migration 1016).
 * Picks the earliest-expiring batch that still has enough *unreserved* stock (never expired, never on hold).
 */
export async function reserveForOrder(trx: Trx, tenantId: string, p: { itemId: string; locationId: string; quantity: number; orderId: string; actorId: string; name: string }) {
  // Two orders for the last unit: the second waits here, then sees the first one's hold.
  await trx.selectFrom('inventory_items').select('id').where('tenant_id', '=', tenantId).where('id', '=', p.itemId).forUpdate().executeTakeFirst();
  const today = new Date().toISOString().slice(0, 10);
  const row = await sql<{ batch_no: string }>`
    select s.batch_no from inventory_stock_levels s
    where s.tenant_id = ${tenantId}::uuid and s.item_id = ${p.itemId}::uuid and s.location_id = ${p.locationId}::uuid
      and (s.expiry_date is null or s.expiry_date >= ${today}::date)
      and not exists (select 1 from inventory_batch_holds h where h.tenant_id = s.tenant_id and h.item_id = s.item_id and h.batch_no = s.batch_no and h.status = 'active')
      and s.qty_on_hand - coalesce((select sum(a.quantity - a.dispatched_quantity) from finance_stock_allocations a
            where a.tenant_id = s.tenant_id and a.item_id = s.item_id and a.location_id = s.location_id and a.batch = s.batch_no and not a.released), 0) >= ${p.quantity}
    order by s.expiry_date asc nulls last, s.batch_no asc limit 1`.execute(trx);
  const batch = row.rows[0]?.batch_no;
  if (batch === undefined) throw new HttpError(409, `Not enough ${p.name} free to hold for this order (some may be held for other orders, expired or on hold)`);
  const a = await trx.insertInto('finance_stock_allocations').values({
    tenant_id: tenantId, work_id: null, store_order_id: p.orderId, item_id: p.itemId, location_id: p.locationId, batch, quantity: p.quantity, created_by: p.actorId,
  } as any).returning('id').executeTakeFirstOrThrow();
  return a.id;
}

/** Takes an order's reserved (or not yet issued) stock off the shelf: on verified payment, or on delivery. Idempotent per line. */
export async function issueOrderStock(trx: Trx, tenantId: string, order: { id: string; order_number: string }, actorId: string) {
  const lines = await trx.selectFrom('gulax_store_order_items').selectAll().where('tenant_id', '=', tenantId).where('order_id', '=', order.id)
    .where('product_id', 'is not', null).where('inventory_item_id', 'is not', null).where('issue_movement_id', 'is', null).execute();
  for (const it of lines) {
    const item = await trx.selectFrom('inventory_items').select(['id', 'base_uom']).where('tenant_id', '=', tenantId).where('id', '=', it.inventory_item_id!).executeTakeFirstOrThrow();
    let locationId: string; let batchNo: string | null = null;
    const held = it.reservation_id
      ? await trx.selectFrom('finance_stock_allocations').selectAll().where('tenant_id', '=', tenantId).where('id', '=', it.reservation_id).forUpdate().executeTakeFirst()
      : undefined;
    if (held && !held.released) {
      // Release first: the issue below must not be blocked by this order's own hold.
      await trx.updateTable('finance_stock_allocations').set({ released: true }).where('tenant_id', '=', tenantId).where('id', '=', held.id).execute();
      locationId = held.location_id; batchNo = held.batch;
    } else {
      locationId = await defaultLocation(trx, tenantId);
      batchNo = await InventoryService.pickIssueBatch(trx, tenantId, item.id, locationId, Number(it.quantity));
      if (batchNo === null) throw new HttpError(409, `${it.name} is no longer in stock to release for ${order.order_number}`);
    }
    const m = await InventoryService.recordMovement(trx, tenantId, {
      actorId, movementType: 'issue', itemId: item.id, fromLocationId: locationId,
      enteredQty: Number(it.quantity), enteredUom: item.base_uom, reference: `Store order ${order.order_number}`, batchNo,
    });
    await trx.updateTable('gulax_store_order_items').set({ issue_movement_id: String(m.id) as any }).where('tenant_id', '=', tenantId).where('id', '=', it.id).execute();
  }
}

/** Gives an order's held stock back to the shelf (payment rejected, or the order cancelled). */
export async function releaseOrderReservations(trx: Trx, tenantId: string, orderId: string) {
  await trx.updateTable('finance_stock_allocations').set({ released: true })
    .where('tenant_id', '=', tenantId).where('store_order_id', '=', orderId).where('released', '=', false).execute();
}

/** The location counter sales and receipts use when none is chosen: the workspace's first pickable one. */
export async function defaultLocation(trx: Trx, tenantId: string): Promise<string> {
  const existing = await trx.selectFrom('inventory_locations as l')
    .innerJoin('inventory_warehouses as w', 'w.id', 'l.warehouse_id')
    .select('l.id').where('l.tenant_id', '=', tenantId).where('w.tenant_id', '=', tenantId)
    .where('l.is_pickable', '=', true).where('w.active', '=', true)
    .orderBy('l.created_at').executeTakeFirst();
  if (existing) return existing.id;
  // A workspace that has never set up inventory gets one clearly named counter.
  // 'GULAX' is the code before migration 1013; still matched so an unmigrated database works.
  let wh = await trx.selectFrom('inventory_warehouses').select('id').where('tenant_id', '=', tenantId).where('code', 'in', ['GULAX', 'GEREJI']).executeTakeFirst();
  if (!wh) wh = await trx.insertInto('inventory_warehouses').values({ tenant_id: tenantId, code: 'GULAX', name: 'Gulax store' }).returning('id').executeTakeFirstOrThrow();
  const loc = await trx.insertInto('inventory_locations').values({ tenant_id: tenantId, warehouse_id: wh.id, code: 'COUNTER', name: 'Gulax counter', location_type: 'shelf', is_pickable: true })
    .returning('id').executeTakeFirstOrThrow();
  return loc.id;
}

export async function assertLocation(trx: Trx, tenantId: string, locationId: string) {
  const loc = await trx.selectFrom('inventory_locations').select('id').where('tenant_id', '=', tenantId).where('id', '=', locationId).executeTakeFirst();
  if (!loc) throw new HttpError(404, 'Location not found in this workspace');
}

/** The stock-tracked inventory item behind a product, created on first need. */
export async function inventoryItemFor(trx: Trx, tenantId: string, product: { id: string; code: string; name: string; unit: string }) {
  const found = await trx.selectFrom('inventory_items').select(['id', 'base_uom']).where('tenant_id', '=', tenantId).where('product_id', '=', product.id).executeTakeFirst();
  if (found) return found;
  const sku = (product.code || product.id).slice(0, 64);
  const clash = await trx.selectFrom('inventory_items').select('id').where('tenant_id', '=', tenantId).where('sku', '=', sku).executeTakeFirst();
  return trx.insertInto('inventory_items').values({
    tenant_id: tenantId, sku: clash ? `${sku}-${product.id}`.slice(0, 64) : sku, name: product.name, product_id: product.id,
    base_uom: product.unit || 'each', item_type: 'retail',
  }).returning(['id', 'base_uom']).executeTakeFirstOrThrow();
}

export async function orderTotals(trx: Trx, tenantId: string, invoiceIds: string[]) {
  if (invoiceIds.length === 0) return new Map<string, { net: number; tax: number; total: number; received: number; balance: number; invoice_status: string; invoice_number: string; currency: string }>();
  const invs = await trx.selectFrom('sales_invoices').select(['id', 'currency', 'exchange_rate', 'received', 'status', 'invoice_number'])
    .where('tenant_id', '=', tenantId).where('id', 'in', invoiceIds).execute();
  const lines = await trx.selectFrom('sales_invoice_lines').select(['invoice_id', 'qty', 'rate', 'tax_pct', 'currency']).where('invoice_id', 'in', invoiceIds).execute();
  return new Map(invs.map(i => {
    const ls = lines.filter(l => l.invoice_id === i.id);
    const fx = Number(i.exchange_rate) || 1;
    const nt = invoiceNetAndTax(ls, i.currency, fx);
    const total = invoiceGrandTotal(ls, i.currency, fx);
    const received = Number(i.received);
    const balance = Math.max(0, Math.round((total - received) * 100) / 100);
    return [i.id, { ...nt, total, received, balance, invoice_status: i.status, invoice_number: i.invoice_number, currency: i.currency }];
  }));
}

export const storeOrderBody = z.object({
  request_key: z.string().trim().min(8).max(128),
  customer_id: uuid.optional(),
  customer_name: z.string().trim().max(300).optional(),
  customer_email: z.string().email().max(300).optional(),
  customer_phone: z.string().trim().max(50).optional(),
  payment_method: z.string().trim().max(50).optional(),
  submitted_payment_ref: z.string().trim().max(120).optional().nullable(),
  payment_destination_id: uuid.optional().nullable(),
  requested_price_tier: z.enum(['retail', 'trade']).optional(),
  shipping_address: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().max(5000).optional(),
  source: z.string().trim().max(50).default('counter'),
  location_id: uuid.optional(),
  items: z.array(z.object({
    product_id: productId.optional(),
    service_id: uuid.optional(),
    quantity: z.number().finite().positive().max(1e6),
    // Only users who may set prices can override the catalogue price.
    unit_price: z.number().finite().min(0).max(1e12).optional(),
    unit_id: uuid.optional().nullable(),
  }).refine(i => Boolean(i.product_id || i.service_id), 'Each line needs a product_id or service_id')).min(1).max(200),
});

export interface StoreOrderOptions {
  /** Hold the stock and leave the order pending, whatever the payment method. */
  holdStock?: boolean;
  /** Nothing to verify before dispatch. */
  payOnDelivery?: boolean;
  deliveryFee?: number;
  deliveryLabel?: string;
}

export async function createStoreOrder(trx: Trx, tenantId: string, actor: { sub: string; role?: unknown }, body: z.infer<typeof storeOrderBody>, opts: StoreOrderOptions = {}) {
  const canOverridePrice = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE'].includes(String(actor.role));
  // One sale at a time per workspace: order numbers are max + 1, and a double submit must find the first.
  await sql`select pg_advisory_xact_lock(hashtext(${`gulax_store_orders:${tenantId}`}))`.execute(trx);
  const prior = await trx.selectFrom('gulax_store_orders').selectAll().where('tenant_id', '=', tenantId).where('request_key', '=', body.request_key).executeTakeFirst();
  if (prior) {
    const priorTotals = (await orderTotals(trx, tenantId, [prior.invoice_id])).get(prior.invoice_id);
    return {
      id: prior.id,
      order_number: prior.order_number,
      invoice_id: prior.invoice_id,
      invoice_number: priorTotals?.invoice_number ?? null,
      total: priorTotals?.total ?? 0,
      submitted_payment_ref: prior.submitted_payment_ref ?? null,
      payment_verification_status: prior.payment_verification_status ?? 'unverified',
      replayed: true,
    };
  }

  if (body.payment_destination_id) {
    const dest = await sql<{ id: string; is_active: boolean; is_verified: boolean }>`
      SELECT id, is_active, is_verified FROM gulax_payment_destinations
      WHERE tenant_id = ${tenantId}::uuid AND id = ${body.payment_destination_id}::uuid
    `.execute(trx);
    if (!dest.rows[0] || !dest.rows[0].is_active) {
      throw new HttpError(404, 'Payment destination not found or inactive in this workspace');
    }
    if (!dest.rows[0].is_verified) {
      throw new HttpError(409, 'Payment destination is unverified and cannot be used for checkout');
    }
  }

  let customerId = body.customer_id ?? null;
  let customerName = body.customer_name ?? '';
  if (customerId) {
    const c = await trx.selectFrom('customers').select(['id', 'name']).where('tenant_id', '=', tenantId).where('id', '=', customerId).executeTakeFirst();
    if (!c) throw new HttpError(404, 'Customer not found');
    customerName = customerName || c.name;
  }
  if (!customerName) customerName = 'Walk-in customer';

  const tradeProfile = await sql<{ trade_verified: boolean }>`
    SELECT trade_verified FROM gulax_profiles
    WHERE tenant_id = ${tenantId}::uuid AND user_id = ${actor.sub}::uuid
      AND profile_type IN ('owner', 'staff', 'seller', 'independent_fundi', 'company_technician')
      AND status = 'active' AND trade_verified = true
    LIMIT 1
  `.execute(trx);
  const isTradeVerified = tradeProfile.rows.length > 0;
  if (body.requested_price_tier === 'trade' && !isTradeVerified) {
    throw new HttpError(403, 'Trade pricing requires a verified garage or fundi profile');
  }
  const effectiveTier: 'trade' | 'retail' =
    body.requested_price_tier === 'trade' || (body.requested_price_tier === undefined && isTradeVerified)
      ? 'trade'
      : 'retail';

  const ids = [...new Set(body.items.map(i => i.product_id).filter((v): v is string => Boolean(v)))];
  const products = ids.length > 0
    ? await trx.selectFrom('products').selectAll().where('tenant_id', '=', tenantId).where('id', 'in', ids).execute()
    : [];
  const byId = new Map(products.map(p => [p.id, p]));

  const serviceIds = [...new Set(body.items.map(i => i.service_id).filter((v): v is string => Boolean(v)))];
  const services = serviceIds.length > 0
    ? await trx.selectFrom('gulax_service_catalog').selectAll().where('tenant_id', '=', tenantId).where('id', 'in', serviceIds).execute()
    : [];
  const svcById = new Map(services.map(s => [s.id, s]));

  const catalogueUnitPrice = (p: any) =>
    effectiveTier === 'trade' && p.trade_price !== null && p.trade_price !== undefined
      ? Number(p.trade_price)
      : Number(p.sale_price);
  for (const i of body.items) {
    if (i.product_id) {
      const p = byId.get(i.product_id);
      if (!p) throw new HttpError(404, `Product ${i.product_id} not found`);
      if (p.status !== 'active') throw new HttpError(409, `${p.name} is not on sale (${p.status})`);
      if (i.unit_price !== undefined && i.unit_price !== catalogueUnitPrice(p) && !canOverridePrice) throw new HttpError(403, 'Only a manager can change a catalogue price');
    } else if (i.service_id) {
      const s = svcById.get(i.service_id);
      if (!s) throw new HttpError(404, `Service ${i.service_id} not found`);
      if (!s.is_active) throw new HttpError(409, `${s.name} is inactive and cannot be billed`);
      if (i.unit_price !== undefined && i.unit_price !== Number(s.default_price) && !canOverridePrice) throw new HttpError(403, 'Only a manager can change a catalogue service price');
    }
  }

  const currency = products[0]?.currency || services[0]?.currency || 'TZS';
  const taxCode = await defaultTaxCode(trx, tenantId, 'SALES');
  const invoiceNumber = (customerId ? await getNextCustomerDocNumber(trx, tenantId, customerId) : null) || await getNextDocNumber(trx, tenantId, 'invoice');
  const inv = await trx.insertInto('sales_invoices').values({
    tenant_id: tenantId, invoice_number: invoiceNumber, customer_id: customerId, client_name: customerName,
    client_address: JSON.stringify([]), currency, exchange_rate: 1, status: 'Unpaid', received: 0, version: 1,
    bill_date: new Date().toISOString().slice(0, 10) as any, mode: null,
    notes: `Gulax store sale (${body.source}).`, created_by: actor.sub,
  } as any).returningAll().executeTakeFirstOrThrow();

  const [{ last }] = await trx.selectFrom('gulax_store_orders').where('tenant_id', '=', tenantId).where('order_number', '~', '^ORD-[0-9]+$')
    .select(sql<number>`coalesce(max(substring(order_number from 5)::int), 0)`.as('last')).execute();
  const payMethodNorm = String(body.payment_method ?? '').toLowerCase();
  const hasUnverifiedRef = opts.holdStock ||
    Boolean(body.submitted_payment_ref?.trim()) ||
    ['mpesa', 'tigopesa', 'airtel', 'bank', 'hudupay', 'petti', 'payment_link', 'stripe', 'flutterwave', 'paystack', 'selcom', 'azampay', 'vodacom', 'halotel', 'card'].includes(payMethodNorm) ||
    payMethodNorm.startsWith('gateway:');
  const initialStatus = hasUnverifiedRef ? 'pending' : 'confirmed';
  const verificationStatus: 'unverified' | 'not_required' = opts.payOnDelivery ? 'not_required' : hasUnverifiedRef ? 'unverified' : 'not_required';
  const order = await trx.insertInto('gulax_store_orders').values({
    tenant_id: tenantId, order_number: `ORD-${String(Number(last) + 1).padStart(5, '0')}`, invoice_id: inv.id,
    customer_id: customerId, customer_name: customerName, customer_email: body.customer_email ?? null, customer_phone: body.customer_phone ?? null,
    status: initialStatus, payment_method: body.payment_method ?? null,
    submitted_payment_ref: body.submitted_payment_ref?.trim() || null,
    payment_verification_status: verificationStatus,
    payment_destination_id: body.payment_destination_id ?? null,
    shipping_address: body.shipping_address ? JSON.stringify(body.shipping_address) : null,
    notes: body.notes ?? null, source: body.source, request_key: body.request_key, created_by: actor.sub,
  }).returningAll().executeTakeFirstOrThrow();

  const locationId = body.location_id ?? await defaultLocation(trx, tenantId);
  if (body.location_id) await assertLocation(trx, tenantId, body.location_id);
  const lineRows: { qty: number; rate: number; tax_pct: number; currency: string }[] = [];
  for (const [idx, i] of body.items.entries()) {
    if (i.service_id && !i.product_id) {
      const svc = svcById.get(i.service_id)!;
      const rate = canOverridePrice && i.unit_price !== undefined ? i.unit_price : Number(svc.default_price);
      const taxPct = svc.is_taxable && taxCode ? Number(taxCode.rate) : 0;
      const line = await trx.insertInto('sales_invoice_lines').values({
        invoice_id: inv.id, name: svc.name.slice(0, 300),
        description: `${svc.category} (${svc.service_code})`,
        unit: svc.unit_label || 'service',
        rate, qty: i.quantity, tax_pct: taxPct, tax_code_id: svc.is_taxable ? (taxCode?.id ?? null) : null,
        line_group: order.order_number, currency, sort_order: idx,
      }).returning('id').executeTakeFirstOrThrow();
      lineRows.push({ qty: i.quantity, rate, tax_pct: taxPct, currency });
      await trx.insertInto('gulax_store_order_items').values({
        tenant_id: tenantId, order_id: order.id, product_id: null, service_catalog_id: svc.id,
        inventory_item_id: null, name: svc.name, quantity: i.quantity, unit_price: rate,
        invoice_line_id: line.id, issue_movement_id: null,
      }).execute();
      continue;
    }
    const p = byId.get(i.product_id!)!;
    const rate = canOverridePrice && i.unit_price !== undefined ? i.unit_price : catalogueUnitPrice(p);
    const taxPct = taxCode ? Number(taxCode.rate) : 0;
    const line = await trx.insertInto('sales_invoice_lines').values({
      invoice_id: inv.id, name: p.name.slice(0, 300), description: p.code ? `Part no. ${p.code}` : null, unit: p.unit || 'each',
      rate, qty: i.quantity, tax_pct: taxPct, tax_code_id: taxCode?.id ?? null, line_group: order.order_number, currency, sort_order: idx,
    }).returning('id').executeTakeFirstOrThrow();
    lineRows.push({ qty: i.quantity, rate, tax_pct: taxPct, currency });
    let itemId: string | null = null; let movementId: string | null = null;
    let reservationId: string | null = null;
    if (p.track_inventory && p.type === 'product' && hasUnverifiedRef) {
      // Payment not verified yet: hold the stock; it leaves the shelf when the payment is verified.
      const item = await inventoryItemFor(trx, tenantId, p);
      itemId = item.id;
      reservationId = await reserveForOrder(trx, tenantId, { itemId: item.id, locationId, quantity: i.quantity, orderId: order.id, actorId: actor.sub, name: p.name });
    } else if (p.track_inventory && p.type === 'product') {
      const item = await inventoryItemFor(trx, tenantId, p);
      itemId = item.id;
      // Earliest-expiring eligible batch; never an expired one or one on hold (a recall).
      const batchNo = await InventoryService.pickIssueBatch(trx, tenantId, item.id, locationId, i.quantity);
      if (batchNo === null) throw new HttpError(409, `Insufficient stock of ${p.name} that can be sold (some may be expired or on hold)`);
      const m = await InventoryService.recordMovement(trx, tenantId, {
        actorId: actor.sub, movementType: 'issue', itemId: item.id, fromLocationId: locationId,
        enteredQty: i.quantity, enteredUom: item.base_uom, reference: `Store order ${order.order_number}`, batchNo,
      });
      movementId = String(m.id);
    }
    if (i.unit_id) {
      try {
        await commitUnitInTrx(trx, tenantId, i.unit_id, {
          commitmentType: 'sale',
          referenceId: order.id,
          referenceNumber: order.order_number,
          actorId: actor.sub,
          quantity: i.quantity,
          notes: `Store order ${order.order_number}`,
          initialState: 'reserved',
        });
      } catch (err) {
        if (err instanceof UnitCommitmentError) throw new HttpError(err.statusCode, err.message);
        throw err;
      }
    }
    await trx.insertInto('gulax_store_order_items').values({
      tenant_id: tenantId, order_id: order.id, product_id: p.id, service_catalog_id: null, inventory_item_id: itemId, name: p.name,
      quantity: i.quantity, unit_price: rate, invoice_line_id: line.id, issue_movement_id: movementId, reservation_id: reservationId,
    }).execute();
  }

  if (opts.deliveryFee) {
    const taxPct = taxCode ? Number(taxCode.rate) : 0;
    await trx.insertInto('sales_invoice_lines').values({
      invoice_id: inv.id, name: opts.deliveryLabel ?? 'Delivery', unit: 'service', rate: opts.deliveryFee, qty: 1,
      tax_pct: taxPct, tax_code_id: taxCode?.id ?? null, line_group: order.order_number, currency, sort_order: body.items.length,
    }).execute();
    lineRows.push({ qty: 1, rate: opts.deliveryFee, tax_pct: taxPct, currency });
  }

  const grandTotal = invoiceGrandTotal(lineRows, currency, 1);
  if (grandTotal > 0) {
    await GLService.post(tenantId, {
      entryDate: new Date().toISOString(), description: `Store sale ${order.order_number}`,
      reference: invoiceNumber, sourceModule: 'AR', sourceId: inv.id, createdBy: actor.sub,
      postingKey: `ar.invoice:${inv.id}`,
      lines: invoiceJournalLines(grandTotal, invoiceNetAndTax(lineRows, currency, 1), null, null, currency, 1),
    }, trx);
  }
  return {
    id: order.id,
    order_number: order.order_number,
    invoice_id: inv.id,
    invoice_number: invoiceNumber,
    total: grandTotal,
    submitted_payment_ref: order.submitted_payment_ref ?? null,
    payment_verification_status: order.payment_verification_status ?? verificationStatus,
    payment_link: `${hudumikaAppBaseUrl()}/pay/invoice/${inv.id}`,
  };
}

/**
 * Puts every line of an order that has left the shelf back on it, once.
 * `only` returns part of it (quantity per product) and leaves the rest out; `less` is what came back earlier.
 */
export async function returnOrderStock(trx: Trx, tenantId: string, order: { id: string }, actorId: string, reference: string, part: { only?: Map<string, number>; less?: Map<string, number> } = {}) {
  const items = await trx.selectFrom('gulax_store_order_items').selectAll().where('tenant_id', '=', tenantId).where('order_id', '=', order.id)
    .where('issue_movement_id', 'is not', null).where('return_movement_id', 'is', null).execute();
  const locationId = await defaultLocation(trx, tenantId);
  for (const it of items) {
    const quantity = part.only ? part.only.get(it.product_id!) ?? 0 : Number(it.quantity) - (part.less?.get(it.product_id!) ?? 0);
    if (quantity <= 0) continue;
    const issue = await trx.selectFrom('inventory_movements').select(['from_location_id', 'entered_uom', 'batch_no', 'expiry_date']).where('tenant_id', '=', tenantId).where('id', '=', it.issue_movement_id as any).executeTakeFirst();
    const m = await InventoryService.recordMovement(trx, tenantId, {
      actorId: actorId, movementType: 'return', itemId: it.inventory_item_id!, toLocationId: issue?.from_location_id ?? locationId,
      enteredQty: quantity, enteredUom: issue?.entered_uom ?? 'each', reference: reference,
      batchNo: issue?.batch_no || undefined, expiryDate: (issue?.expiry_date as any) ?? undefined,
    });
    if (!part.only) await trx.updateTable('gulax_store_order_items').set({ return_movement_id: String(m.id) as any }).where('tenant_id', '=', tenantId).where('id', '=', it.id).execute();
  }
}

/** Takes everything an order holds off it: sent goods back on the shelf, reserved stock and units let go. */
export async function releaseOrderStock(trx: Trx, tenantId: string, order: { id: string; order_number: string }, actorId: string, reason?: string) {
  await returnOrderStock(trx, tenantId, order, actorId, `Cancelled ${order.order_number}`);
  await releaseOrderReservations(trx, tenantId, order.id);
  await transitionUnitByReferenceInTrx(trx, tenantId, order.id, 'available', { notes: reason || `Cancelled ${order.order_number}` });
}

/** Voids an unpaid sale: invoice, journal and stock all undone. Refused once money has been received. */
export async function cancelStoreOrder(trx: Trx, tenantId: string, order: { id: string; order_number: string; invoice_id: string }, actorId: string, reason?: string) {
  const inv = await trx.selectFrom('sales_invoices').select(['id', 'received', 'status', 'bill_date']).where('tenant_id', '=', tenantId).where('id', '=', order.invoice_id).forUpdate().executeTakeFirstOrThrow();
  if (Number(inv.received) > 0) throw new HttpError(409, 'Money has been received on this sale: refund it with a credit note in FinOps');
  try {
    await assertPeriodOpenForJurisdictions(trx, tenantId, inv.bill_date, await invoiceJurisdictions(trx, tenantId, inv.id));
  } catch (e) {
    if (isPeriodError(e)) throw new HttpError(409, e.message);
    throw e;
  }
  await reverseDocumentJournals(trx, tenantId, 'AR', inv.id, actorId, reason || `Store order ${order.order_number} cancelled`);
  await trx.updateTable('sales_invoices').set({ status: 'Void', updated_at: new Date() } as any).where('tenant_id', '=', tenantId).where('id', '=', inv.id).execute();
  await releaseOrderStock(trx, tenantId, order, actorId, reason);
}
