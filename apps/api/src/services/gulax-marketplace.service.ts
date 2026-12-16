import { randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../db/client.js';
import { InventoryService } from './inventory.service.js';
import { NotificationService } from './notification.service.js';
import { defaultTaxCode } from './tax-code.service.js';
import { invoiceGrandTotal, invoiceNetAndTax } from './invoice-totals.js';
import { assertCapability, workspaceCapabilities } from './gulax-capability.service.js';
import { createParcel } from './tuma-parcel.service.js';
import {
  HttpError, MARKETPLACE_SOURCE, createStoreOrder, cancelStoreOrder, releaseOrderStock, returnOrderStock, issueOrderStock, reserveForOrder,
  defaultLocation, assertLocation, inventoryItemFor,
} from './gulax-store-orders.service.js';
import { asTenant } from './gulax-tenant-scope.js';
import { acceptedLines, billBuyer, creditOrder, orderPaperwork, orderedLines, paySellerRefund, receiveBuyerRefund, refusedLines } from './gulax-marketplace-books.service.js';
import { issuePartToJob } from '../routes/gulax-crud.routes.js';

/**
 * The shared marketplace: one workspace buys from another.
 * Nothing here is a second set of books. The seller's side of an order is a store order in the
 * seller's workspace (stock hold, invoice, journal, payment check); the buyer's side is a stock
 * receipt, a supplier bill and, for a job, a normal part issue. gulax_marketplace_orders links the two.
 * Both sides change in one transaction, through asTenant().
 */

export type Trx = Transaction<Database>;
export interface Actor { sub: string; role?: unknown; name?: string; email?: string }
export const DELIVERY_MODES = ['collection', 'tuma_parcel', 'seller_delivery'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];
export const PAY_ON_DELIVERY = 'pay_on_delivery';
export const PAYMENT_METHODS = ['bank', 'mpesa', 'tigopesa', 'airtel', 'halotel', PAY_ON_DELIVERY] as const;
const LIVE = sql`l.visibility in ('internal_marketplace', 'public_external') and l.moderation_status = 'approved' and l.product_active and l.allow_sale`;
const r2 = (n: number) => Math.round(n * 100) / 100;
const lockKey = (s: string) => sql`select pg_advisory_xact_lock(hashtext(${s}))`;

async function tenantName(trx: Trx, id: string) {
  return (await sql<{ name: string }>`select name from tenants where id = ${id}::uuid`.execute(trx)).rows[0]?.name ?? 'Workspace';
}

async function tellManagers(trx: Trx, tenantId: string, title: string, message: string, orderId: string) {
  const people = await trx.selectFrom('users').select('id').where('tenant_id', '=', tenantId).where('active', '=', true)
    .where('role', 'in', ['ADMIN', 'TENANT_ADMIN', 'MANAGER', 'OWNER', 'SELLER'] as any).limit(20).execute();
  for (const p of people) {
    await NotificationService.createNotificationInTrx(trx, {
      tenantId, userId: p.id, app: 'gulax', type: 'info', title, message, link: '/dashboard/marketplace', entityType: 'marketplace_order', entityId: orderId,
    });
  }
}

/**
 * Who the seller's own records name when the buyer is the one acting. A buyer's user never appears in
 * the seller's books: the marketplace order keeps who bought or cancelled. Call inside asTenant(seller).
 */
async function sellerActor(trx: Trx, sellerId: string): Promise<string> {
  const u = await trx.selectFrom('users').select('id').where('tenant_id', '=', sellerId).where('active', '=', true)
    .where('role', 'in', ['OWNER', 'TENANT_ADMIN', 'ADMIN', 'MANAGER', 'SELLER'] as any).orderBy('created_at').orderBy('id').executeTakeFirst();
  if (!u) throw new HttpError(409, 'This seller has nobody to handle orders right now');
  return u.id;
}

// ── Seller: settings, listings, stock ─────────────────────────────────────────

export async function sellerSettings(trx: Trx, sellerId: string) {
  const s = (await sql<any>`select * from gulax_marketplace_seller_settings where seller_tenant_id = ${sellerId}::uuid`.execute(trx)).rows[0];
  return {
    collection_enabled: (s?.collection_enabled ?? true) as boolean, collection_address: (s?.collection_address ?? null) as string | null,
    seller_delivery_enabled: (s?.seller_delivery_enabled ?? false) as boolean, seller_delivery_fee: Number(s?.seller_delivery_fee ?? 0),
    tuma_enabled: (s?.tuma_enabled ?? false) as boolean, tuma_delivery_fee: Number(s?.tuma_delivery_fee ?? 0),
    tuma_origin_office_id: (s?.tuma_origin_office_id ?? null) as string | null,
    allow_pay_on_delivery: (s?.allow_pay_on_delivery ?? false) as boolean, payment_instructions: (s?.payment_instructions ?? null) as string | null,
    contact_name: (s?.contact_name ?? null) as string | null, contact_phone: (s?.contact_phone ?? null) as string | null,
  };
}

interface Free { tracked: boolean; free: number; low: number }

/** Units one order can hold of each product, counted the way reserveForOrder holds them: one batch, in the
 *  location sales leave from, in date, not on hold and not held for another order. */
async function freeStock(trx: Trx, sellerId: string, productIds: string[]): Promise<Map<string, Free>> {
  if (!productIds.length) return new Map();
  const rows = (await sql<any>`
    with shelf as (
      select l.id from inventory_locations l join inventory_warehouses w on w.id = l.warehouse_id and w.tenant_id = l.tenant_id
      where l.tenant_id = ${sellerId}::uuid and l.is_pickable and w.active order by l.created_at limit 1)
    select p.id, p.track_inventory and p.type = 'product' as tracked, coalesce(p.low_stock_threshold, 3) as low,
      coalesce((select max(s.qty_on_hand - coalesce((select sum(a.quantity - a.dispatched_quantity) from finance_stock_allocations a
            where a.tenant_id = s.tenant_id and a.item_id = s.item_id and a.location_id = s.location_id and a.batch = s.batch_no and not a.released), 0))
        from inventory_stock_levels s
        join inventory_items ii on ii.id = s.item_id and ii.tenant_id = s.tenant_id
        join shelf on shelf.id = s.location_id
        where s.tenant_id = p.tenant_id and ii.product_id = p.id and (s.expiry_date is null or s.expiry_date >= current_date)
          and not exists (select 1 from inventory_batch_holds h where h.tenant_id = s.tenant_id and h.item_id = s.item_id and h.batch_no = s.batch_no and h.status = 'active')), 0)::float8 as free
    from products p where p.tenant_id = ${sellerId}::uuid and p.id = any(${productIds}::text[])`.execute(trx)).rows;
  return new Map(rows.map(r => [r.id as string, { tracked: Boolean(r.tracked), free: Number(r.free), low: Number(r.low) }]));
}
function availability(s?: Free) {
  if (!s) return 'out_of_stock';
  if (!s.tracked) return 'in_stock';
  return s.free <= 0 ? 'out_of_stock' : s.free <= s.low ? 'low_stock' : 'in_stock';
}

export interface PublishInput {
  product_id: string; visibility: 'internal_marketplace' | 'private'; allow_rental: boolean; min_order_qty: number; lead_time_days: number;
  delivery_modes: DeliveryMode[]; fitting_available: boolean; fitment_tags: string[]; item_condition: string; industry_key: string; seller_branch_label?: string;
}

export async function publishListing(trx: Trx, tenantId: string, b: PublishInput) {
  await assertCapability(trx, tenantId, 'can_sell_marketplace');
  if (b.allow_rental) await assertCapability(trx, tenantId, 'can_rent_equipment');
  const p = await trx.selectFrom('products').selectAll().where('tenant_id', '=', tenantId).where('id', '=', b.product_id).executeTakeFirst() as any;
  if (!p) throw new HttpError(404, 'Product not found in your workspace');
  if (p.status !== 'active') throw new HttpError(409, `${p.name} is ${p.status}: make it active before publishing`);
  if (!(Number(p.sale_price) > 0)) throw new HttpError(409, `Set a selling price for ${p.name} before publishing`);
  const own = (await sql<any>`select moderation_status from gulax_marketplace_listings where seller_tenant_id = ${tenantId}::uuid and product_id = ${p.id}`.execute(trx)).rows[0];
  if (own?.moderation_status === 'rejected') throw new HttpError(409, 'The platform took this listing down. Contact support before publishing it again');
  const images = Array.isArray(p.image_urls) ? p.image_urls : [];
  const v = {
    seller_name: await tenantName(trx, tenantId), seller_branch_label: b.seller_branch_label ?? null, title: p.name, sku: p.code || null, brand: p.brand,
    category_name: p.category, industry_key: b.industry_key, item_condition: b.item_condition, description: p.description, thumbnail: images[0] ?? null,
    images: JSON.stringify(images), fitment_tags: JSON.stringify(b.fitment_tags), unit: p.unit || 'each', retail_price: p.sale_price, trade_price: p.trade_price,
    currency: p.currency || 'TZS', allow_sale: true, allow_rental: b.allow_rental, min_order_qty: b.min_order_qty, lead_time_days: b.lead_time_days,
    delivery_modes: JSON.stringify(b.delivery_modes), fitting_available: b.fitting_available, visibility: b.visibility, moderation_status: 'approved',
    product_active: true, availability_status: availability((await freeStock(trx, tenantId, [p.id])).get(p.id)), updated_at: new Date(),
  };
  return trx.insertInto('gulax_marketplace_listings' as any).values({ ...v, seller_tenant_id: tenantId, product_id: p.id } as any)
    .onConflict(oc => oc.column('product_id' as any).doUpdateSet(v as any)).returningAll().executeTakeFirstOrThrow();
}

export async function setListingState(trx: Trx, tenantId: string, id: string, action: 'pause' | 'resume' | 'withdraw') {
  if (action === 'resume') await assertCapability(trx, tenantId, 'can_sell_marketplace');
  const l = (await sql<any>`select moderation_status from gulax_marketplace_listings where id = ${id}::uuid and seller_tenant_id = ${tenantId}::uuid for update`.execute(trx)).rows[0];
  if (!l) throw new HttpError(404, 'Listing not found');
  if (l.moderation_status === 'rejected') throw new HttpError(409, 'The platform took this listing down');
  if (action === 'resume' && l.moderation_status !== 'paused') throw new HttpError(409, 'Only a paused listing can be resumed. Publish the product again instead');
  const next = action === 'pause' ? 'paused' : action === 'resume' ? 'approved' : 'withdrawn';
  return (await sql<any>`update gulax_marketplace_listings set moderation_status = ${next}, updated_at = now()
    where id = ${id}::uuid and seller_tenant_id = ${tenantId}::uuid returning *`.execute(trx)).rows[0];
}

// ── Browse ────────────────────────────────────────────────────────────────────

async function tradeSellers(trx: Trx, buyerId: string) {
  return new Set((await sql<{ s: string }>`select seller_tenant_id as s from gulax_marketplace_buyers
    where buyer_tenant_id = ${buyerId}::uuid and trade_status = 'approved'`.execute(trx)).rows.map(r => r.s));
}

/** Adds live availability and the price this buyer pays. Never the stock count, and never a trade price the seller hasn't agreed. */
async function forBuyer(trx: Trx, buyerId: string, rows: any[]) {
  const trade = await tradeSellers(trx, buyerId);
  const stock = new Map<string, Free>();
  for (const seller of new Set(rows.map(r => r.seller_tenant_id as string))) {
    const ids = rows.filter(r => r.seller_tenant_id === seller).map(r => r.product_id as string);
    for (const [k, v] of await asTenant(trx, seller, () => freeStock(trx, seller, ids))) stock.set(`${seller}:${k}`, v);
  }
  return rows.map(r => {
    const own = r.seller_tenant_id === buyerId;
    const isTrade = trade.has(r.seller_tenant_id) && r.trade_price != null;
    return {
      ...r, retail_price: Number(r.retail_price), trade_price: (own || isTrade) && r.trade_price != null ? Number(r.trade_price) : null,
      price: Number(isTrade ? r.trade_price : r.retail_price), price_tier: isTrade ? 'trade' : 'retail',
      availability_status: availability(stock.get(`${r.seller_tenant_id}:${r.product_id}`)), is_own_listing: own,
    };
  });
}

interface Page { page: number; page_size: number }
const pagination = (q: Page, total: number) => ({ page: q.page, page_size: q.page_size, total, total_pages: Math.max(1, Math.ceil(total / q.page_size)) });

export async function browse(trx: Trx, tenantId: string, q: Page & { search?: string; brand?: string; category?: string; industry_key?: string; seller_tenant_id?: string; allow_rental?: boolean; mine?: boolean }) {
  const conds = [q.mine ? sql`l.seller_tenant_id = ${tenantId}::uuid` : sql`(${LIVE})`];
  if (q.search) {
    const like = `%${q.search.replace(/[%_\\]/g, '\\$&')}%`;
    conds.push(sql`(l.title ilike ${like} or l.sku ilike ${like} or l.brand ilike ${like} or l.seller_name ilike ${like} or l.category_name ilike ${like} or l.fitment_tags::text ilike ${like})`);
  }
  if (q.brand) conds.push(sql`lower(l.brand) = lower(${q.brand})`);
  if (q.category) conds.push(sql`lower(l.category_name) = lower(${q.category})`);
  if (q.industry_key) conds.push(sql`l.industry_key = ${q.industry_key}`);
  if (q.seller_tenant_id) conds.push(sql`l.seller_tenant_id = ${q.seller_tenant_id}::uuid`);
  if (q.allow_rental) conds.push(sql`l.allow_rental`);
  const where = sql.join(conds, sql` and `);
  const total = Number((await sql<any>`select count(*)::int as n from gulax_marketplace_listings l where ${where}`.execute(trx)).rows[0].n);
  const rows = (await sql<any>`select l.* from gulax_marketplace_listings l where ${where}
    order by l.published_at desc, l.id desc limit ${q.page_size} offset ${(q.page - 1) * q.page_size}`.execute(trx)).rows;
  return { listings: await forBuyer(trx, tenantId, rows), pagination: pagination(q, total) };
}

export async function getListing(trx: Trx, tenantId: string, id: string) {
  const l = (await sql<any>`select l.* from gulax_marketplace_listings l where l.id = ${id}::uuid and (l.seller_tenant_id = ${tenantId}::uuid or (${LIVE}))`.execute(trx)).rows[0];
  if (!l) throw new HttpError(404, 'This listing is not on the marketplace');
  const [listing] = await forBuyer(trx, tenantId, [l]);
  const link = (await sql<any>`select trade_status, trade_note from gulax_marketplace_buyers
    where seller_tenant_id = ${l.seller_tenant_id}::uuid and buyer_tenant_id = ${tenantId}::uuid`.execute(trx)).rows[0];
  return { listing, trade_status: link?.trade_status ?? 'none', trade_note: link?.trade_note ?? null };
}

// ── Buyer ↔ seller link, and trade prices ─────────────────────────────────────

/** The buyer as a customer in the seller's books. Call inside asTenant(seller). */
async function buyerAsCustomer(trx: Trx, sellerId: string, buyerId: string, buyerName: string, contact: { name: string; phone: string }) {
  await lockKey(`gulax_mkt_buyer:${sellerId}:${buyerId}`).execute(trx);
  const link = (await sql<any>`select b.customer_id from gulax_marketplace_buyers b
    join customers c on c.id = b.customer_id and c.tenant_id = b.seller_tenant_id and c.deleted_at is null
    where b.seller_tenant_id = ${sellerId}::uuid and b.buyer_tenant_id = ${buyerId}::uuid`.execute(trx)).rows[0];
  if (link) return link.customer_id as string;
  const c = await trx.insertInto('customers').values({ tenant_id: sellerId, name: buyerName, contact_name: contact.name, phone: contact.phone, source: 'gulax_marketplace' } as any)
    .returning('id').executeTakeFirstOrThrow();
  await sql`insert into gulax_marketplace_buyers (seller_tenant_id, buyer_tenant_id, buyer_name, customer_id)
    values (${sellerId}::uuid, ${buyerId}::uuid, ${buyerName}, ${c.id}::uuid)
    on conflict (seller_tenant_id, buyer_tenant_id) do update set customer_id = excluded.customer_id, buyer_name = excluded.buyer_name, updated_at = now()`.execute(trx);
  return c.id;
}

export async function requestTradePrices(trx: Trx, buyerId: string, sellerId: string, note?: string) {
  if (buyerId === sellerId) throw new HttpError(409, 'This is your own workspace');
  await assertCapability(trx, buyerId, 'can_buy_marketplace');
  const listed = (await sql<any>`select 1 from gulax_marketplace_listings l where l.seller_tenant_id = ${sellerId}::uuid and ${LIVE} limit 1`.execute(trx)).rows[0];
  if (!listed) throw new HttpError(404, 'This seller has nothing on the marketplace');
  const name = await tenantName(trx, buyerId);
  return asTenant(trx, sellerId, async () => {
    const row = (await sql<any>`insert into gulax_marketplace_buyers as b (seller_tenant_id, buyer_tenant_id, buyer_name, trade_status, trade_note)
      values (${sellerId}::uuid, ${buyerId}::uuid, ${name}, 'requested', ${note ?? null})
      on conflict (seller_tenant_id, buyer_tenant_id) do update set
        trade_status = case when b.trade_status = 'approved' then 'approved' else 'requested' end,
        trade_note = coalesce(excluded.trade_note, b.trade_note), updated_at = now()
      returning trade_status`.execute(trx)).rows[0];
    return { seller_tenant_id: sellerId, trade_status: row.trade_status };
  });
}

// ── Pricing a cart ────────────────────────────────────────────────────────────

export interface CartItem { listing_id: string; quantity: number; expected_unit_price?: number }
export interface Fulfilment { seller_tenant_id: string; mode: DeliveryMode; dest_office_id?: string; address?: string }
interface Office { id: string; name: string; address: string | null }
interface DeliveryOption { mode: DeliveryMode; fee: number; available: boolean; reason: string | null; address: string | null; offices: Office[] }

/** What this seller can deliver right now, with the reason for anything it can't. Call inside asTenant(seller). */
async function deliveryOptions(trx: Trx, sellerId: string, modes: DeliveryMode[][], tumaActive: boolean) {
  const s = await sellerSettings(trx, sellerId);
  const everyItem = (m: DeliveryMode) => modes.every(x => x.includes(m));
  const offices: Office[] = s.tuma_enabled && tumaActive
    ? await trx.selectFrom('tuma_booking_offices').select(['id', 'name', 'address']).where('tenant_id', '=', sellerId).where('is_active', '=', true).orderBy('name').execute() : [];
  const origin = offices.some(o => o.id === s.tuma_origin_office_id);
  const destinations = offices.filter(o => o.id !== s.tuma_origin_office_id);
  const collect = !s.collection_enabled ? 'This seller does not offer collection' : !everyItem('collection') ? 'Something in this order can\'t be collected' : null;
  const deliver = !s.seller_delivery_enabled ? 'This seller does not deliver' : !everyItem('seller_delivery') ? 'Something in this order can\'t be delivered by the seller' : null;
  const tuma = !s.tuma_enabled ? 'This seller does not send parcels with Tuma' : !tumaActive ? 'This seller does not have Tuma active'
    : !origin || !destinations.length ? 'This seller has not finished setting up its Tuma offices' : !everyItem('tuma_parcel') ? 'Something in this order can\'t go by parcel' : null;
  const options: DeliveryOption[] = [
    { mode: 'collection', fee: 0, available: !collect, reason: collect, address: s.collection_address, offices: [] },
    { mode: 'seller_delivery', fee: s.seller_delivery_fee, available: !deliver, reason: deliver, address: null, offices: [] },
    { mode: 'tuma_parcel', fee: s.tuma_delivery_fee, available: !tuma, reason: tuma, address: null, offices: destinations },
  ];
  return { settings: s, options };
}

export interface Quoted { rfqId: string; prices: Map<string, number>; deliveryFee: number }

/**
 * Prices a cart from the sellers' records as they are now, one group per seller. The same code runs
 * for the preview and for the order, so a buyer is never charged something they weren't shown.
 */
export async function priceCart(trx: Trx, buyerId: string, items: CartItem[], fulfilments: Fulfilment[], tumaSellers: Set<string>, quoted?: Quoted) {
  if (new Set(items.map(i => i.listing_id)).size !== items.length) throw new HttpError(400, 'The same item is in the cart twice');
  const rows = (await sql<any>`select l.*, (${LIVE}) as live from gulax_marketplace_listings l where l.id = any(${items.map(i => i.listing_id)}::uuid[])`.execute(trx)).rows;
  const byId = new Map<string, any>(rows.map(r => [r.id as string, r]));
  const missing = items.filter(i => !byId.get(i.listing_id)?.live);
  if (missing.length) throw new HttpError(409, `${byId.get(missing[0].listing_id)?.title ?? 'An item in your cart'} is no longer on the marketplace`, { listing_ids: missing.map(m => m.listing_id) });
  const trade = await tradeSellers(trx, buyerId);
  const groups = [];
  // Sellers in a fixed order, so two carts with the same sellers can't deadlock each other.
  for (const sellerId of [...new Set(rows.map(r => r.seller_tenant_id as string))].sort()) {
    const mine = items.filter(i => byId.get(i.listing_id).seller_tenant_id === sellerId);
    const listings = mine.map(i => byId.get(i.listing_id));
    const f = fulfilments.find(x => x.seller_tenant_id === sellerId);
    const currency = listings[0].currency as string;
    const problems: string[] = [];
    if (sellerId === buyerId) problems.push('You can\'t buy from your own workspace');
    if (listings.some(l => l.currency !== currency)) problems.push('Items in different currencies need separate orders');
    const seller = await asTenant(trx, sellerId, async () => ({
      caps: await workspaceCapabilities(trx, sellerId),
      tax: await defaultTaxCode(trx, sellerId, 'SALES'),
      stock: await freeStock(trx, sellerId, listings.map(l => l.product_id)),
      delivery: await deliveryOptions(trx, sellerId, listings.map(l => l.delivery_modes as DeliveryMode[]), tumaSellers.has(sellerId)),
    }));
    if (!seller.caps.can_sell_marketplace) problems.push('This seller has stopped selling on the marketplace');
    const lines = mine.map(i => {
      const l = byId.get(i.listing_id);
      const tier = trade.has(sellerId) && l.trade_price != null ? 'trade' : 'retail';
      const unit = quoted?.prices.get(i.listing_id) ?? Number(tier === 'trade' ? l.trade_price : l.retail_price);
      const s = seller.stock.get(l.product_id);
      if (i.quantity < l.min_order_qty) problems.push(`${l.title}: the smallest order is ${l.min_order_qty}`);
      if (!s || (s.tracked && s.free < i.quantity)) problems.push(`${l.title}: not enough in stock`);
      if (i.expected_unit_price !== undefined && Math.abs(i.expected_unit_price - unit) > 0.001) problems.push(`${l.title}: the price is now ${unit}`);
      return { listing_id: l.id as string, product_id: l.product_id as string, title: l.title as string, sku: l.sku as string | null, unit: l.unit as string,
        quantity: i.quantity, unit_price: unit, price_tier: tier, line_total: r2(unit * i.quantity) };
    });
    const opt = f && seller.delivery.options.find(o => o.mode === f.mode);
    if (f && !opt?.available) problems.push(opt?.reason ?? 'Choose another delivery option');
    if (f?.mode === 'tuma_parcel' && opt?.available && !opt.offices.some(o => o.id === f.dest_office_id)) problems.push('Choose the Tuma office to collect from');
    if (f?.mode === 'seller_delivery' && !f.address?.trim()) problems.push('Enter the delivery address');
    const fee = !f ? 0 : quoted ? quoted.deliveryFee : opt?.fee ?? 0;
    const pct = seller.tax ? Number(seller.tax.rate) : 0;
    const invLines = [...lines.map(l => ({ qty: l.quantity, rate: l.unit_price, tax_pct: pct, currency })), ...(fee > 0 ? [{ qty: 1, rate: fee, tax_pct: pct, currency }] : [])];
    groups.push({
      seller_tenant_id: sellerId, seller_name: listings[0].seller_name as string, currency, lines, subtotal: r2(lines.reduce((t, l) => t + l.line_total, 0)),
      delivery_fee: fee, tax_amount: r2(invoiceNetAndTax(invLines, currency, 1).tax), total: invoiceGrandTotal(invLines, currency, 1),
      fulfilment: f ?? null, delivery_options: seller.delivery.options, allow_pay_on_delivery: seller.delivery.settings.allow_pay_on_delivery,
      payment_instructions: seller.delivery.settings.payment_instructions, problems,
    });
  }
  return groups;
}

// ── Orders ────────────────────────────────────────────────────────────────────

export interface OrderInput {
  request_key: string; items: CartItem[]; fulfilments: Fulfilment[]; payment_method: string; payment_reference?: string;
  recipient_name: string; recipient_phone: string; job_card_id?: string; notes?: string;
}

const itemsOf = async (trx: Trx, id: string) => (await sql<any>`select * from gulax_marketplace_order_items where order_id = ${id}::uuid order by sort_order`.execute(trx)).rows;
/** The buyer's bill is the buyer's business: the seller never sees its number. */
const forSeller = ({ buyer_bill_id, buyer_bill_number, ...o }: any) => o;
/** Refunds recorded on these orders, newest first. Each side's own payment link stays with that side. */
const refundsOf = async (trx: Trx, ids: string[]): Promise<any[]> => !ids.length ? [] : (await sql<any>`select id, order_id, amount, currency, method, reference, status, buyer_note, confirmed_at, created_at
  from gulax_marketplace_refunds where order_id = any(${ids}::uuid[]) order by created_at desc, id desc`.execute(trx)).rows;
const withItems = async (trx: Trx, o: any) => {
  const viewer = (await sql<{ t: string | null }>`select current_setting('app.tenant_id', true) as t`.execute(trx)).rows[0].t;
  return { ...(viewer === o.buyer_tenant_id ? o : forSeller(o)), items: await itemsOf(trx, o.id), refunds: await refundsOf(trx, [o.id]) };
};

async function loadOrder(trx: Trx, tenantId: string, id: string, side: 'buyer' | 'seller' | 'either', lock = false) {
  const buyer = sql`buyer_tenant_id = ${tenantId}::uuid`; const seller = sql`seller_tenant_id = ${tenantId}::uuid`;
  const party = side === 'buyer' ? buyer : side === 'seller' ? seller : sql`(${buyer} or ${seller})`;
  const o = (await sql<any>`select * from gulax_marketplace_orders where id = ${id}::uuid and ${party} ${lock ? sql`for update` : sql``}`.execute(trx)).rows[0];
  if (!o) throw new HttpError(404, 'Order not found');
  return o;
}

/** One order per seller, all or nothing. Runs in the buyer's transaction. */
export async function placeOrders(trx: Trx, buyerId: string, actor: Actor, b: OrderInput, tumaSellers: Set<string>, quoted?: Quoted) {
  await assertCapability(trx, buyerId, 'can_buy_marketplace');
  await lockKey(`gulax_mkt_order:${buyerId}:${b.request_key}`).execute(trx);
  const prior = (await sql<any>`select * from gulax_marketplace_orders where buyer_tenant_id = ${buyerId}::uuid and idempotency_key = ${b.request_key} order by order_number`.execute(trx)).rows;
  if (prior.length) {
    const orders = [];
    for (const o of prior) orders.push(await withItems(trx, o));
    return { orders, replayed: true };
  }
  if (b.job_card_id) {
    const job = await trx.selectFrom('finance_job_cards').select('status').where('tenant_id', '=', buyerId).where('id', '=', b.job_card_id).executeTakeFirst();
    if (!job) throw new HttpError(404, 'Job card not found');
    if (['ready', 'delivered', 'cancelled'].includes(job.status)) throw new HttpError(409, `This job card is ${job.status}: parts can't be ordered for it`);
  }
  const prepaid = b.payment_method !== PAY_ON_DELIVERY;
  const groups = await priceCart(trx, buyerId, b.items, b.fulfilments, tumaSellers, quoted);
  const problems = groups.flatMap(g => [
    ...(g.fulfilment ? [] : [`Choose how ${g.seller_name} should deliver`]),
    ...(!prepaid && !g.allow_pay_on_delivery ? [`${g.seller_name} needs payment before sending`] : []), ...g.problems]);
  if (problems.length) throw new HttpError(409, problems[0], { problems });

  const buyerName = await tenantName(trx, buyerId);
  const orders = [];
  for (const g of groups) {
    const f = g.fulfilment!;
    const id = randomUUID();
    const sale = await asTenant(trx, g.seller_tenant_id, async () => {
      const customerId = await buyerAsCustomer(trx, g.seller_tenant_id, buyerId, buyerName, { name: b.recipient_name, phone: b.recipient_phone });
      // The prices were worked out above from the seller's own catalogue, so the sale is made with the right to set them.
      return createStoreOrder(trx, g.seller_tenant_id, { sub: await sellerActor(trx, g.seller_tenant_id), role: 'MANAGER' }, {
        request_key: `mkt-${id}`, customer_id: customerId, customer_name: buyerName, customer_phone: b.recipient_phone, payment_method: b.payment_method,
        submitted_payment_ref: prepaid ? b.payment_reference : undefined, requested_price_tier: 'retail', source: MARKETPLACE_SOURCE, notes: b.notes,
        shipping_address: { mode: f.mode, address: f.address ?? null, recipient: b.recipient_name, phone: b.recipient_phone },
        items: g.lines.map(l => ({ product_id: l.product_id, quantity: l.quantity, unit_price: l.unit_price })),
      }, { holdStock: true, payOnDelivery: !prepaid, deliveryFee: g.delivery_fee, deliveryLabel: f.mode === 'tuma_parcel' ? 'Tuma parcel delivery' : 'Delivery' });
    });
    if (Math.abs(Number(sale.total) - g.total) > 0.01) throw new HttpError(409, 'The total changed while ordering. Check the cart and try again');
    const order = await trx.insertInto('gulax_marketplace_orders' as any).values({
      id, order_number: `MKT-${Date.now().toString(36).toUpperCase()}-${id.slice(0, 4).toUpperCase()}`, order_group_key: b.request_key, idempotency_key: b.request_key,
      buyer_tenant_id: buyerId, buyer_tenant_name: buyerName, buyer_user_id: actor.sub, seller_tenant_id: g.seller_tenant_id, seller_tenant_name: g.seller_name,
      seller_order_id: sale.id, seller_invoice_id: sale.invoice_id, seller_invoice_number: sale.invoice_number, buyer_job_card_id: b.job_card_id ?? null, rfq_id: quoted?.rfqId ?? null,
      currency: g.currency, subtotal: g.subtotal, delivery_fee: g.delivery_fee, tax_amount: g.tax_amount, total_amount: g.total, items_snapshot: JSON.stringify(g.lines),
      delivery_mode: f.mode, delivery_address: f.address ?? null, tuma_dest_office_id: f.dest_office_id ?? null, recipient_name: b.recipient_name, recipient_phone: b.recipient_phone,
      payment_method: b.payment_method, payment_reference: prepaid ? b.payment_reference ?? null : null, payment_status: prepaid ? 'unverified' : 'not_required',
      price_tier: quoted ? 'quoted' : g.lines.some(l => l.price_tier === 'trade') ? 'trade' : 'retail', buyer_notes: b.notes ?? null,
    } as any).returningAll().executeTakeFirstOrThrow() as any;
    await trx.insertInto('gulax_marketplace_order_items' as any).values(g.lines.map((l, i) => ({
      order_id: id, buyer_tenant_id: buyerId, seller_tenant_id: g.seller_tenant_id, listing_id: l.listing_id, product_id: l.product_id, title: l.title, sku: l.sku, unit: l.unit,
      quantity: l.quantity, unit_price: l.unit_price, sort_order: i,
    })) as any).execute();
    await asTenant(trx, g.seller_tenant_id, () => tellManagers(trx, g.seller_tenant_id, 'New marketplace order', `${order.order_number} from ${buyerName}`, id));
    orders.push(await withItems(trx, order));
  }
  return { orders, replayed: false };
}

/** The buyer sends a payment reference (or a new one after a rejection). Stock let go by the rejection is held again. */
export async function submitPayment(trx: Trx, buyerId: string, id: string, reference: string) {
  const o = await loadOrder(trx, buyerId, id, 'buyer', true);
  const seller = o.seller_tenant_id as string;
  if (['cancelled', 'returned'].includes(o.status)) throw new HttpError(409, `This order is ${o.status}`);
  if (o.payment_method === PAY_ON_DELIVERY) throw new HttpError(409, 'This order is paid on delivery');
  if (o.payment_status === 'verified') throw new HttpError(409, 'The seller has already confirmed this payment');
  await asTenant(trx, seller, async () => {
    const released = (await sql<any>`select i.* from gulax_store_order_items i
      left join finance_stock_allocations a on a.id = i.reservation_id and a.tenant_id = i.tenant_id and not a.released
      where i.tenant_id = ${seller}::uuid and i.order_id = ${o.seller_order_id}::uuid and i.inventory_item_id is not null and i.issue_movement_id is null and a.id is null`.execute(trx)).rows;
    for (const l of released) {
      const held = await reserveForOrder(trx, seller, { itemId: l.inventory_item_id, locationId: await defaultLocation(trx, seller), quantity: Number(l.quantity), orderId: o.seller_order_id, actorId: await sellerActor(trx, seller), name: l.name });
      await trx.updateTable('gulax_store_order_items').set({ reservation_id: held }).where('tenant_id', '=', seller).where('id', '=', l.id).execute();
    }
    await trx.updateTable('gulax_store_orders').set({ submitted_payment_ref: reference, payment_verification_status: 'unverified', payment_rejected_reason: null, updated_at: new Date() })
      .where('tenant_id', '=', seller).where('id', '=', o.seller_order_id).execute();
    await tellManagers(trx, seller, 'Payment reference received', `${o.order_number}: ${reference}`, id);
  });
  return withItems(trx, await loadOrder(trx, buyerId, id, 'buyer'));
}

const BEFORE_DISPATCH = ['placed', 'confirmed', 'picking'];

export async function confirmOrder(trx: Trx, sellerId: string, id: string) {
  const o = await loadOrder(trx, sellerId, id, 'seller', true);
  if (o.status !== 'placed') return withItems(trx, o);
  return withItems(trx, (await sql<any>`update gulax_marketplace_orders set status = 'confirmed', confirmed_at = now(), updated_at = now()
    where id = ${id}::uuid and seller_tenant_id = ${sellerId}::uuid returning *`.execute(trx)).rows[0]);
}

/** Sends the order: stock leaves the shelf and, for Tuma, one real parcel is booked in. A repeat returns the same parcel. */
export async function dispatchOrder(trx: Trx, sellerId: string, actor: Actor, id: string, tumaActive: boolean) {
  const o = await loadOrder(trx, sellerId, id, 'seller', true);
  if (['dispatched', 'partially_received', 'received', 'discrepancy'].includes(o.status)) return { order: await withItems(trx, o), replayed: true };
  if (![...BEFORE_DISPATCH, 'delivery_failed'].includes(o.status)) throw new HttpError(409, `This order is ${o.status}`);
  const sale = await trx.selectFrom('gulax_store_orders').selectAll().where('tenant_id', '=', sellerId).where('id', '=', o.seller_order_id).forUpdate().executeTakeFirstOrThrow();
  if (o.payment_method !== PAY_ON_DELIVERY && sale.payment_verification_status !== 'verified') throw new HttpError(409, 'Confirm the payment before sending this order');
  let parcel: { id: string; parcel_number: string; status: string } | null = null;
  if (o.delivery_mode === 'tuma_parcel') {
    if (!tumaActive) throw new HttpError(409, 'Tuma is not active in your workspace');
    const s = await sellerSettings(trx, sellerId);
    if (!s.tuma_origin_office_id) throw new HttpError(409, 'Choose your Tuma sending office in Marketplace settings');
    if (!s.contact_phone) throw new HttpError(409, 'Add a contact phone in Marketplace settings: Tuma needs the sender\'s number');
    parcel = await createParcel(trx, sellerId, actor.sub, {
      name: `Marketplace ${o.order_number}`, description: (await itemsOf(trx, id)).map(i => `${Number(i.quantity)} × ${i.title}`).join(', ').slice(0, 500),
      units: 1, value: Number(o.total_amount), price: Number(o.delivery_fee), sender_name: s.contact_name || o.seller_tenant_name, sender_phone: s.contact_phone,
      recipient_name: o.recipient_name, recipient_phone: o.recipient_phone, origin_office_id: s.tuma_origin_office_id, dest_office_id: o.tuma_dest_office_id,
    });
  }
  await issueOrderStock(trx, sellerId, sale, actor.sub);
  await trx.updateTable('gulax_store_orders').set({ status: 'shipped', updated_at: new Date() }).where('tenant_id', '=', sellerId).where('id', '=', sale.id).execute();
  const row = (await sql<any>`update gulax_marketplace_orders set status = 'dispatched', dispatched_at = now(), tuma_parcel_id = ${parcel?.id ?? null}::uuid,
    tuma_tracking_code = ${parcel?.parcel_number ?? null}, tuma_delivery_status = ${parcel?.status ?? null}, updated_at = now()
    where id = ${id}::uuid and seller_tenant_id = ${sellerId}::uuid returning *`.execute(trx)).rows[0];
  await asTenant(trx, o.buyer_tenant_id, () => NotificationService.createNotificationInTrx(trx, {
    tenantId: o.buyer_tenant_id, userId: o.buyer_user_id, app: 'gulax', type: 'info', title: o.delivery_mode === 'collection' ? 'Order ready to collect' : 'Order sent',
    message: `${o.order_number} from ${o.seller_tenant_name}`, link: '/dashboard/marketplace', entityType: 'marketplace_order', entityId: id,
  }));
  return { order: await withItems(trx, row), replayed: false };
}

/** The buyer's own part for a received line: the one chosen, the one used last time, the same part number, or a new one. */
async function buyerProduct(trx: Trx, buyerId: string, line: any, currency: string, chosen?: string) {
  const get = (id: string) => trx.selectFrom('products').selectAll().where('tenant_id', '=', buyerId).where('id', '=', id).executeTakeFirst() as Promise<any>;
  let p: any;
  if (chosen) {
    p = await get(chosen);
    if (!p) throw new HttpError(404, 'Choose a part from your own catalogue');
  } else {
    const link = (await sql<any>`select buyer_product_id from gulax_marketplace_product_links where buyer_tenant_id = ${buyerId}::uuid and listing_id = ${line.listing_id}::uuid`.execute(trx)).rows[0];
    if (link) p = await get(link.buyer_product_id);
    if (!p && line.sku) p = await trx.selectFrom('products').selectAll().where('tenant_id', '=', buyerId).where('code', '=', line.sku).where('status', '=', 'active').executeTakeFirst();
  }
  if (p && !p.track_inventory) throw new HttpError(409, `${p.name} isn't stock-tracked in your catalogue. Choose another part to receive it as`);
  p ??= await trx.insertInto('products').values({
    id: `PRD-${randomUUID().slice(0, 8).toUpperCase()}`, tenant_id: buyerId, code: line.sku ?? '', name: line.title, type: 'product', sale_price: line.unit_price, purchase_price: line.unit_price,
    currency, unit: line.unit, track_inventory: true, status: 'active', industry_key: 'automotive', channels: JSON.stringify(['gulax_parts']), visibility: 'private', image_urls: JSON.stringify([]),
  } as any).returningAll().executeTakeFirstOrThrow();
  await sql`insert into gulax_marketplace_product_links (buyer_tenant_id, listing_id, buyer_product_id) values (${buyerId}::uuid, ${line.listing_id}::uuid, ${p.id})
    on conflict (buyer_tenant_id, listing_id) do update set buyer_product_id = excluded.buyer_product_id, updated_at = now()`.execute(trx);
  return p;
}

export interface ReceiveInput { request_key: string; lines: { item_id: string; accepted: number; rejected: number; product_id?: string }[]; location_id?: string; note?: string }

/** The buyer counts in a delivery. Accepted units go on the buyer's shelf at the price paid; nothing beyond the ordered quantity is taken. */
export async function receiveOrder(trx: Trx, buyerId: string, actor: Actor, id: string, b: ReceiveInput) {
  const o = await loadOrder(trx, buyerId, id, 'buyer', true);
  const again = (await sql<any>`select * from gulax_marketplace_receipts where order_id = ${id}::uuid and request_key = ${b.request_key}`.execute(trx)).rows[0];
  if (again) return { order: await withItems(trx, o), receipt: again, replayed: true };
  if (!['dispatched', 'partially_received'].includes(o.status)) throw new HttpError(409, BEFORE_DISPATCH.includes(o.status) ? 'The seller has not sent this order yet' : `Nothing is left to receive: this order is ${o.status}`);
  if (new Set(b.lines.map(l => l.item_id)).size !== b.lines.length) throw new HttpError(400, 'The same line is listed twice');
  if (b.lines.some(l => l.rejected > 0) && !b.note?.trim()) throw new HttpError(400, 'Say what was wrong with the units you refused');
  if (b.location_id) await assertLocation(trx, buyerId, b.location_id);
  const location = b.location_id ?? await defaultLocation(trx, buyerId);
  const items = new Map<string, any>((await itemsOf(trx, id)).map(i => [i.id as string, i]));
  const done = [];
  for (const l of b.lines) {
    const it = items.get(l.item_id);
    if (!it) throw new HttpError(404, 'That line is not on this order');
    const left = Number(it.quantity) - Number(it.accepted_qty) - Number(it.rejected_qty);
    if (l.accepted + l.rejected > left + 1e-9) throw new HttpError(409, `${it.title}: only ${left} left to receive of ${Number(it.quantity)} ordered`);
    if (l.accepted + l.rejected === 0) continue;
    let productId: string | null = it.buyer_product_id;
    let movement: string | null = null;
    if (l.accepted > 0) {
      if (productId && l.product_id && l.product_id !== productId) throw new HttpError(409, `${it.title} was already received as another part`);
      const p = await buyerProduct(trx, buyerId, it, o.currency, l.product_id ?? productId ?? undefined);
      productId = p.id;
      const item = await inventoryItemFor(trx, buyerId, p);
      const m = await InventoryService.recordMovement(trx, buyerId, {
        actorId: actor.sub, movementType: 'receipt', itemId: item.id, toLocationId: location, enteredQty: l.accepted, enteredUom: item.base_uom,
        unitCost: Number(it.unit_price), reference: `Marketplace ${o.order_number}`,
      });
      movement = String(m.id);
    }
    await sql`update gulax_marketplace_order_items set accepted_qty = accepted_qty + ${l.accepted}, rejected_qty = rejected_qty + ${l.rejected}, buyer_product_id = ${productId}
      where id = ${it.id}::uuid and order_id = ${id}::uuid`.execute(trx);
    done.push({ item_id: it.id, title: it.title, accepted: l.accepted, rejected: l.rejected, buyer_product_id: productId, movement_id: movement });
  }
  if (!done.length) throw new HttpError(400, 'Enter how many units arrived');
  const receipt = await trx.insertInto('gulax_marketplace_receipts' as any).values({
    order_id: id, buyer_tenant_id: buyerId, seller_tenant_id: o.seller_tenant_id, request_key: b.request_key, lines: JSON.stringify(done), note: b.note ?? null, received_by: actor.sub,
  } as any).returningAll().executeTakeFirstOrThrow();
  const after = await itemsOf(trx, id);
  const open = after.some(i => Number(i.accepted_qty) + Number(i.rejected_qty) < Number(i.quantity));
  const refused = after.some(i => Number(i.rejected_qty) > 0);
  const row = await trx.updateTable('gulax_marketplace_orders' as any).set({
    status: open ? 'partially_received' : refused ? 'discrepancy' : 'received', received_at: open ? null : new Date(),
    accepted_items: JSON.stringify(after.map(i => ({ item_id: i.id, accepted: Number(i.accepted_qty), rejected: Number(i.rejected_qty) }))),
    discrepancy_notes: b.lines.some(l => l.rejected > 0) ? [o.discrepancy_notes, b.note].filter(Boolean).join('\n') : o.discrepancy_notes, updated_at: new Date(),
  } as any).where('id' as any, '=', id).where('buyer_tenant_id' as any, '=', buyerId).returningAll().executeTakeFirstOrThrow();
  const bill = await billBuyer(trx, o, actor.sub);
  Object.assign(row, { buyer_bill_id: bill.id, buyer_bill_number: bill.number });
  if (!open) {
    await asTenant(trx, o.seller_tenant_id, async () => {
      await trx.updateTable('gulax_store_orders').set({ status: 'delivered', updated_at: new Date() }).where('tenant_id', '=', o.seller_tenant_id).where('id', '=', o.seller_order_id).execute();
      await tellManagers(trx, o.seller_tenant_id, refused ? 'Order received with a problem' : 'Order received', `${o.order_number}${refused && b.note ? `: ${b.note}` : ''}`, id);
    });
  }
  return { order: await withItems(trx, row), receipt, replayed: false };
}

/** Fits received parts to a job card through the normal part issue. Units already issued are never issued again. */
export async function issueOrderToJob(trx: Trx, buyerId: string, actor: Actor, id: string, jobCardId?: string) {
  const o = await loadOrder(trx, buyerId, id, 'buyer', true);
  if (o.buyer_job_card_id && jobCardId && jobCardId !== o.buyer_job_card_id) throw new HttpError(409, 'This order belongs to another job card');
  const job = o.buyer_job_card_id ?? jobCardId;
  if (!job) throw new HttpError(400, 'Choose the job card');
  if (['returned', 'cancelled'].includes(o.status) || o.return_requested_at) throw new HttpError(409, 'This order is being returned');
  const issues = [];
  for (const it of await itemsOf(trx, id)) {
    const n = Number(it.accepted_qty) - Number(it.issued_qty);
    if (n <= 0) continue;
    const r = await issuePartToJob(trx, buyerId, { sub: actor.sub, role: actor.role }, job, {
      product_id: it.buyer_product_id, quantity: n, notes: `Marketplace ${o.order_number}`, request_key: `mkt:${it.id}:${Number(it.accepted_qty)}`,
    });
    await sql`update gulax_marketplace_order_items set issued_qty = accepted_qty where id = ${it.id}::uuid and order_id = ${id}::uuid`.execute(trx);
    issues.push(r.issue);
  }
  if (!issues.length && !o.issued_to_job_at) throw new HttpError(409, 'Receive the parts before fitting them');
  if (issues.length) {
    await sql`update gulax_marketplace_orders set issued_to_job_at = coalesce(issued_to_job_at, now()), issued_to_job_by = coalesce(issued_to_job_by, ${actor.sub}::uuid),
      buyer_job_card_id = ${job}::uuid, updated_at = now() where id = ${id}::uuid and buyer_tenant_id = ${buyerId}::uuid`.execute(trx);
  }
  return { order: await withItems(trx, await loadOrder(trx, buyerId, id, 'buyer')), issues, replayed: issues.length === 0 };
}

async function closeSale(trx: Trx, sellerId: string, sale: { id: string; order_number: string; invoice_id: string }, actorId: string, reason: string) {
  await cancelStoreOrder(trx, sellerId, sale, actorId, reason);
  await trx.updateTable('gulax_store_orders').set({ status: 'cancelled', cancelled_at: new Date(), updated_at: new Date() }).where('tenant_id', '=', sellerId).where('id', '=', sale.id).execute();
}

/** Either side can cancel before the order is sent. The sale is voided and the stock let go; once it is paid only the seller can, with a credit note and the money owed back. */
export async function cancelOrder(trx: Trx, tenantId: string, actor: Actor, id: string, reason: string) {
  const o = await loadOrder(trx, tenantId, id, 'either', true);
  if (o.status === 'cancelled') return { order: await withItems(trx, o), replayed: true };
  if (![...BEFORE_DISPATCH, 'delivery_failed'].includes(o.status)) throw new HttpError(409, 'This order has been sent: return it instead');
  let credited: Awaited<ReturnType<typeof creditOrder>> | null = null;
  await asTenant(trx, o.seller_tenant_id, async () => {
    const sale = await trx.selectFrom('gulax_store_orders').selectAll().where('tenant_id', '=', o.seller_tenant_id).where('id', '=', o.seller_order_id).forUpdate().executeTakeFirstOrThrow();
    const inv = await trx.selectFrom('sales_invoices').select('received').where('tenant_id', '=', o.seller_tenant_id).where('id', '=', o.seller_invoice_id).forUpdate().executeTakeFirstOrThrow();
    if (Number(inv.received) > 0) {
      if (tenantId !== o.seller_tenant_id) throw new HttpError(409, 'This order is paid: ask the seller to cancel it and send the money back');
      await releaseOrderStock(trx, tenantId, sale, actor.sub, reason);
      credited = await creditOrder(trx, o, await orderedLines(trx, id), true, `Cancelled: ${reason}`, actor);
      await trx.updateTable('gulax_store_orders').set({ status: 'cancelled', cancelled_at: new Date(), updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', sale.id).execute();
      return;
    }
    await closeSale(trx, o.seller_tenant_id, sale, tenantId === o.seller_tenant_id ? actor.sub : await sellerActor(trx, o.seller_tenant_id), reason);
  });
  const { note, refundDue } = (credited ?? { note: null, refundDue: 0 }) as Awaited<ReturnType<typeof creditOrder>>;
  const row = (await sql<any>`update gulax_marketplace_orders set status = 'cancelled', cancelled_at = now(), cancelled_by_tenant = ${tenantId}::uuid, cancel_reason = ${reason}, updated_at = now(),
    refund_due = ${refundDue}, return_credit_note_id = ${note?.id ?? null}::uuid, return_credit_note_number = ${note?.credit_note_number ?? null}
    where id = ${id}::uuid returning *`.execute(trx)).rows[0];
  if (refundDue > 0) await tellBuyer(trx, o, 'Order cancelled', `${o.order_number}: the seller owes you ${o.currency} ${refundDue}`);
  return { order: await withItems(trx, row), replayed: false };
}

/** The buyer asks to send the whole order back. Parts already fitted can't go back. */
export async function requestReturn(trx: Trx, buyerId: string, id: string, reason: string) {
  const o = await loadOrder(trx, buyerId, id, 'buyer', true);
  if (!['received', 'discrepancy'].includes(o.status)) throw new HttpError(409, 'Only a received order can be returned');
  if ((await itemsOf(trx, id)).some(i => Number(i.issued_qty) > 0)) throw new HttpError(409, 'Some of these parts are on a job card, so the order can\'t be returned');
  const row = (await sql<any>`update gulax_marketplace_orders set return_requested_at = coalesce(return_requested_at, now()), return_reason = ${reason}, updated_at = now()
    where id = ${id}::uuid and buyer_tenant_id = ${buyerId}::uuid returning *`.execute(trx)).rows[0];
  await asTenant(trx, o.seller_tenant_id, () => tellManagers(trx, o.seller_tenant_id, 'Return requested', `${o.order_number}: ${reason}`, id));
  return withItems(trx, row);
}

const refusedByProduct = async (trx: Trx, id: string) =>
  new Map<string, number>((await itemsOf(trx, id)).filter(i => Number(i.rejected_qty) > 0).map(i => [i.product_id as string, Number(i.rejected_qty)]));

const tellBuyer = (trx: Trx, o: any, title: string, message: string) => asTenant(trx, o.buyer_tenant_id, () => NotificationService.createNotificationInTrx(trx, {
  tenantId: o.buyer_tenant_id, userId: o.buyer_user_id, app: 'gulax', type: 'info', title, message, link: '/dashboard/marketplace', entityType: 'marketplace_order', entityId: o.id,
}));

/** The units the buyer refused are back with the seller: back on the shelf, and credited on the invoice and the buyer's bill. */
export async function acceptRefused(trx: Trx, sellerId: string, actor: Actor, id: string) {
  const o = await loadOrder(trx, sellerId, id, 'seller', true);
  if (o.refused_credited_at || o.status === 'returned') return { order: await withItems(trx, o), refund_due: Number(o.refund_due), replayed: true };
  if (o.status !== 'discrepancy') throw new HttpError(409, 'The buyer has not refused anything on this order');
  if (o.return_requested_at) throw new HttpError(409, 'The buyer is returning the whole order: accept the return instead');
  if (!(await acceptedLines(trx, id)).length) return closeReturn(trx, sellerId, actor, o, 'Every unit was refused');
  const sale = await trx.selectFrom('gulax_store_orders').selectAll().where('tenant_id', '=', sellerId).where('id', '=', o.seller_order_id).forUpdate().executeTakeFirstOrThrow();
  await returnOrderStock(trx, sellerId, sale, actor.sub, `Refused ${o.order_number}`, { only: await refusedByProduct(trx, id) });
  const { note, refundDue } = await creditOrder(trx, o, await refusedLines(trx, id), false, `Refused on delivery${o.discrepancy_notes ? `: ${o.discrepancy_notes}` : ''}`, actor);
  const row = (await sql<any>`update gulax_marketplace_orders set status = 'received', refused_credited_at = now(), refused_credit_note_id = ${note?.id ?? null}::uuid,
    refused_credit_note_number = ${note?.credit_note_number ?? null}, refund_due = ${refundDue}, updated_at = now() where id = ${id}::uuid and seller_tenant_id = ${sellerId}::uuid returning *`.execute(trx)).rows[0];
  await tellBuyer(trx, o, 'Refused items credited', `${o.order_number}: ${note ? `credit note ${note.credit_note_number}` : 'settled by the seller'}`);
  return { order: await withItems(trx, row), refund_due: refundDue, replayed: false };
}

/** The seller has the goods back: stock leaves the buyer's shelf and returns to the seller's, a credit note settles the invoice, and the buyer's bill goes down with it. */
export async function acceptReturn(trx: Trx, sellerId: string, actor: Actor, id: string) {
  const o = await loadOrder(trx, sellerId, id, 'seller', true);
  if (o.status === 'returned') return { order: await withItems(trx, o), refund_due: Number(o.refund_due), replayed: true };
  if (!o.return_requested_at) throw new HttpError(409, 'The buyer has not asked to return this order');
  return closeReturn(trx, sellerId, actor, o, o.return_reason || 'Order returned');
}

async function closeReturn(trx: Trx, sellerId: string, actor: Actor, o: any, reason: string) {
  const id = o.id as string; const buyer = o.buyer_tenant_id as string;
  await asTenant(trx, buyer, async () => {
    const lines = (await sql<any>`select lines from gulax_marketplace_receipts where order_id = ${id}::uuid`.execute(trx)).rows.flatMap(r => r.lines as any[]).filter(l => l.movement_id);
    for (const l of lines) {
      const m = await trx.selectFrom('inventory_movements').selectAll().where('tenant_id', '=', buyer).where('id', '=', l.movement_id).executeTakeFirstOrThrow();
      await InventoryService.recordMovement(trx, buyer, {
        // The seller's user never appears in the buyer's books.
        actorId: o.buyer_user_id, movementType: 'supplier_return', itemId: m.item_id, fromLocationId: m.to_location_id!, enteredQty: Number(m.entered_qty), enteredUom: m.entered_uom,
        unitCost: Number(m.unit_cost), batchNo: m.batch_no || null, reference: `Returned ${o.order_number}`,
      });
    }
  });
  const sale = await trx.selectFrom('gulax_store_orders').selectAll().where('tenant_id', '=', sellerId).where('id', '=', o.seller_order_id).forUpdate().executeTakeFirstOrThrow();
  // Refused units credited earlier are already back on the shelf.
  const earlier = !!o.refused_credited_at;
  await returnOrderStock(trx, sellerId, sale, actor.sub, `Returned ${o.order_number}`, earlier ? { less: await refusedByProduct(trx, id) } : {});
  const goods = earlier ? await acceptedLines(trx, id) : await orderedLines(trx, id);
  const { note, refundDue } = await creditOrder(trx, o, goods, true, reason, actor);
  const row = (await sql<any>`update gulax_marketplace_orders set status = 'returned', returned_at = now(), refund_due = ${refundDue}, return_credit_note_id = ${note?.id ?? null}::uuid,
    return_credit_note_number = ${note?.credit_note_number ?? null}, updated_at = now() where id = ${id}::uuid and seller_tenant_id = ${sellerId}::uuid returning *`.execute(trx)).rows[0];
  await tellBuyer(trx, o, 'Return accepted', `${o.order_number}${note ? `: credit note ${note.credit_note_number}` : ''}`);
  return { order: await withItems(trx, row), refund_due: refundDue, replayed: false };
}

/** The seller has sent the money back outside Gulax and records it. Their books are settled now; the buyer's when the buyer confirms. */
export async function recordRefund(trx: Trx, sellerId: string, actor: Actor, id: string, b: { method: string; reference?: string; request_key: string }) {
  const o = await loadOrder(trx, sellerId, id, 'seller', true);
  const again = (await sql<any>`select id from gulax_marketplace_refunds where order_id = ${id}::uuid and request_key = ${b.request_key}`.execute(trx)).rows[0];
  if (again) return { order: await withItems(trx, o), replayed: true };
  if (Number(o.refund_due) < 0.01) throw new HttpError(409, 'There is nothing to refund on this order');
  const paid = await paySellerRefund(trx, o, b, actor);
  const row = (await sql<any>`update gulax_marketplace_orders set refund_due = 0, updated_at = now() where id = ${id}::uuid and seller_tenant_id = ${sellerId}::uuid returning *`.execute(trx)).rows[0];
  // Already settled in FinOps: the order stops asking for it.
  if (!paid) return { order: await withItems(trx, row), replayed: true };
  await sql`insert into gulax_marketplace_refunds (order_id, buyer_tenant_id, seller_tenant_id, amount, currency, method, reference, request_key, seller_payment_id)
    values (${id}::uuid, ${o.buyer_tenant_id}::uuid, ${sellerId}::uuid, ${paid.amount}, ${o.currency}, ${b.method}, ${b.reference ?? null}, ${b.request_key}, ${paid.paymentId}::uuid)`.execute(trx);
  await tellBuyer(trx, o, 'Refund sent', `${o.order_number}: ${o.currency} ${paid.amount}${b.reference ? `, ${b.reference}` : ''}. Confirm when it arrives`);
  return { order: await withItems(trx, row), replayed: false };
}

async function lockRefund(trx: Trx, orderId: string, refundId: string) {
  const r = (await sql<any>`select * from gulax_marketplace_refunds where id = ${refundId}::uuid and order_id = ${orderId}::uuid for update`.execute(trx)).rows[0];
  if (!r) throw new HttpError(404, 'Refund not found');
  return r;
}

/** The buyer could not find the money: the seller gives the right reference, and the buyer looks again. */
export async function correctRefund(trx: Trx, sellerId: string, id: string, refundId: string, reference: string) {
  const o = await loadOrder(trx, sellerId, id, 'seller', true);
  const r = await lockRefund(trx, id, refundId);
  if (r.status === 'received') throw new HttpError(409, 'The buyer has already confirmed this refund');
  await sql`update gulax_marketplace_refunds set reference = ${reference}, status = 'sent', buyer_note = null, updated_at = now() where id = ${refundId}::uuid and seller_tenant_id = ${sellerId}::uuid`.execute(trx);
  await tellBuyer(trx, o, 'Refund reference changed', `${o.order_number}: ${reference}`);
  return { order: await withItems(trx, o) };
}

/** The buyer says whether the refund arrived. Only then do the buyer's books show the money. */
export async function confirmRefund(trx: Trx, buyerId: string, actor: Actor, id: string, refundId: string, b: { received: boolean; note?: string }) {
  const o = await loadOrder(trx, buyerId, id, 'buyer', true);
  const r = await lockRefund(trx, id, refundId);
  if (r.status === 'received') {
    if (b.received) return { order: await withItems(trx, o), replayed: true };
    throw new HttpError(409, 'This refund is already confirmed');
  }
  const paymentId = b.received ? await receiveBuyerRefund(trx, o, r, actor) : null;
  await sql`update gulax_marketplace_refunds set status = ${b.received ? 'received' : 'not_found'}, buyer_note = ${b.received ? null : b.note ?? null}, buyer_payment_id = ${paymentId}::uuid,
    confirmed_at = ${b.received ? sql`now()` : sql`null`}, updated_at = now() where id = ${refundId}::uuid and buyer_tenant_id = ${buyerId}::uuid`.execute(trx);
  await asTenant(trx, o.seller_tenant_id, () => tellManagers(trx, o.seller_tenant_id, b.received ? 'Refund received' : 'Refund not found', `${o.order_number}${b.note ? `: ${b.note}` : ''}`, id));
  return { order: await withItems(trx, o), replayed: false };
}

export async function listOrders(trx: Trx, tenantId: string, side: 'buyer' | 'seller', q: Page & { status?: string }) {
  const where = sql`${side === 'buyer' ? sql`buyer_tenant_id` : sql`seller_tenant_id`} = ${tenantId}::uuid ${q.status ? sql`and status = ${q.status}` : sql``}`;
  const total = Number((await sql<any>`select count(*)::int as n from gulax_marketplace_orders where ${where}`.execute(trx)).rows[0].n);
  const orders = (await sql<any>`select * from gulax_marketplace_orders where ${where} order by created_at desc, id desc limit ${q.page_size} offset ${(q.page - 1) * q.page_size}`.execute(trx)).rows;
  const items = orders.length ? (await sql<any>`select * from gulax_marketplace_order_items where order_id in (${sql.join(orders.map(o => sql`${o.id}::uuid`))}) order by sort_order`.execute(trx)).rows : [];
  const refunds = await refundsOf(trx, orders.map(o => o.id));
  return { orders: orders.map(o => ({ ...(side === 'buyer' ? o : forSeller(o)), items: items.filter(i => i.order_id === o.id), refunds: refunds.filter(r => r.order_id === o.id) })), pagination: pagination(q, total) };
}

export async function getOrder(trx: Trx, tenantId: string, id: string) {
  const o = await loadOrder(trx, tenantId, id, 'either');
  const receipts = (await sql<any>`select id, lines, note, created_at from gulax_marketplace_receipts where order_id = ${id}::uuid order by created_at`.execute(trx)).rows;
  // The parcel belongs to the seller's Tuma; both sides may follow where it is.
  const tracking = !o.tuma_parcel_id ? [] : await asTenant(trx, o.seller_tenant_id, async () => (await sql<any>`select status, location, description, tracked_at from tuma_parcel_tracking
    where tenant_id = ${o.seller_tenant_id}::uuid and parcel_id = ${o.tuma_parcel_id}::uuid order by tracked_at`.execute(trx)).rows);
  const side = o.buyer_tenant_id === tenantId ? 'buyer' as const : 'seller' as const;
  return { order: await withItems(trx, o), receipts, tracking, side, paperwork: await orderPaperwork(trx, o, side) };
}

// ── Quote requests ────────────────────────────────────────────────────────────

const OPEN_RFQ = ['requested', 'quoted', 'countered'];
const RFQ_COLS = sql`*, (expires_at is not null and expires_at < now()) as lapsed`;
const showRfq = ({ lapsed, ...r }: any) => ({ ...r, status: lapsed && OPEN_RFQ.includes(r.status) ? 'expired' : r.status });

async function loadRfq(trx: Trx, tenantId: string, id: string, side: 'buyer' | 'seller' | 'either') {
  const buyer = sql`buyer_tenant_id = ${tenantId}::uuid`; const seller = sql`seller_tenant_id = ${tenantId}::uuid`;
  const party = side === 'buyer' ? buyer : side === 'seller' ? seller : sql`(${buyer} or ${seller})`;
  const r = (await sql<any>`select ${RFQ_COLS} from gulax_marketplace_rfqs where id = ${id}::uuid and ${party} for update`.execute(trx)).rows[0];
  if (!r) throw new HttpError(404, 'Quote request not found');
  return showRfq(r);
}
export const getRfq = (trx: Trx, tenantId: string, id: string) => loadRfq(trx, tenantId, id, 'either');

export interface RfqInput {
  items: { listing_id: string; quantity: number; note?: string }[]; delivery_mode: DeliveryMode; dest_office_id?: string; address?: string;
  recipient_name: string; recipient_phone: string; job_card_id?: string; notes?: string;
}

export async function createRfq(trx: Trx, buyerId: string, actor: Actor, b: RfqInput, tumaSellers: Set<string>) {
  await assertCapability(trx, buyerId, 'can_buy_marketplace');
  const groups = await priceCart(trx, buyerId, b.items, [], tumaSellers);
  if (groups.length !== 1) throw new HttpError(400, 'Ask one seller at a time');
  const g = groups[0];
  if (g.seller_tenant_id === buyerId) throw new HttpError(409, 'You can\'t ask your own workspace for a quote');
  const opt = g.delivery_options.find(o => o.mode === b.delivery_mode)!;
  if (!opt.available) throw new HttpError(409, opt.reason ?? 'Choose another delivery option');
  if (b.delivery_mode === 'tuma_parcel' && !opt.offices.some(o => o.id === b.dest_office_id)) throw new HttpError(400, 'Choose the Tuma office to collect from');
  if (b.delivery_mode === 'seller_delivery' && !b.address?.trim()) throw new HttpError(400, 'Enter the delivery address');
  if (b.job_card_id && !(await trx.selectFrom('finance_job_cards').select('id').where('tenant_id', '=', buyerId).where('id', '=', b.job_card_id).executeTakeFirst())) throw new HttpError(404, 'Job card not found');
  const rfq = await trx.insertInto('gulax_marketplace_rfqs' as any).values({
    rfq_number: `RFQ-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`, buyer_tenant_id: buyerId, buyer_tenant_name: await tenantName(trx, buyerId),
    buyer_user_id: actor.sub, seller_tenant_id: g.seller_tenant_id, seller_tenant_name: g.seller_name, buyer_job_card_id: b.job_card_id ?? null, currency: g.currency,
    delivery_mode: b.delivery_mode, delivery_fee: opt.fee, buyer_notes: b.notes ?? null, delivery_address: b.address ?? null, recipient_name: b.recipient_name, recipient_phone: b.recipient_phone,
    tuma_dest_office_id: b.dest_office_id ?? null, expires_at: new Date(Date.now() + 14 * 86_400_000),
    items: JSON.stringify(g.lines.map(l => ({ listing_id: l.listing_id, title: l.title, sku: l.sku, unit: l.unit, quantity: l.quantity, list_price: l.unit_price,
      note: b.items.find(i => i.listing_id === l.listing_id)?.note ?? null, unit_price: null }))),
  } as any).returningAll().executeTakeFirstOrThrow() as any;
  await asTenant(trx, g.seller_tenant_id, () => tellManagers(trx, g.seller_tenant_id, 'New quote request', `${rfq.rfq_number} from ${rfq.buyer_tenant_name}`, rfq.id));
  return rfq;
}

const turn = (r: any, by: string, detail: Record<string, unknown>) => JSON.stringify([...(r.history ?? []), { at: new Date().toISOString(), by, revision: r.revision, ...detail }]);

async function saveRfq(trx: Trx, id: string, set: Record<string, unknown>) {
  return trx.updateTable('gulax_marketplace_rfqs' as any).set({ ...set, updated_at: new Date() } as any).where('id' as any, '=', id).returningAll().executeTakeFirstOrThrow();
}

export interface QuoteInput { prices: { listing_id: string; unit_price: number }[]; delivery_fee: number; valid_days: number; notes?: string }

/** The seller's price for every line. Quoting again before the buyer accepts replaces it and keeps the old one in history. */
export async function quoteRfq(trx: Trx, sellerId: string, id: string, b: QuoteInput) {
  await assertCapability(trx, sellerId, 'can_sell_marketplace');
  const r = await loadRfq(trx, sellerId, id, 'seller');
  if (!['expired', ...OPEN_RFQ].includes(r.status)) throw new HttpError(409, `This request is ${r.status}`);
  const price = new Map(b.prices.map(p => [p.listing_id, p.unit_price]));
  const items = (r.items as any[]).map(i => {
    if (!price.has(i.listing_id)) throw new HttpError(400, `Enter a price for ${i.title}`);
    return { ...i, unit_price: price.get(i.listing_id) };
  });
  const pct = Number((await defaultTaxCode(trx, sellerId, 'SALES'))?.rate ?? 0);
  const lines = items.map(i => ({ qty: i.quantity, rate: i.unit_price, tax_pct: pct, currency: r.currency }));
  if (b.delivery_fee > 0) lines.push({ qty: 1, rate: b.delivery_fee, tax_pct: pct, currency: r.currency });
  const total = invoiceGrandTotal(lines, r.currency, 1);
  return saveRfq(trx, id, {
    status: 'quoted', items: JSON.stringify(items), delivery_fee: b.delivery_fee, tax_rate: pct, quoted_total: total, seller_notes: b.notes ?? null, revision: r.revision + 1,
    expires_at: new Date(Date.now() + b.valid_days * 86_400_000), history: turn(r, 'seller', { action: 'quoted', total, notes: b.notes ?? null, prices: b.prices }),
  });
}

export async function answerRfq(trx: Trx, tenantId: string, id: string, b: { action: 'counter' | 'reject'; notes?: string }) {
  const counter = b.action === 'counter';
  const r = await loadRfq(trx, tenantId, id, counter ? 'buyer' : 'either');
  if (!OPEN_RFQ.includes(r.status)) throw new HttpError(409, `This request is ${r.status}`);
  if (counter && r.status !== 'quoted') throw new HttpError(409, 'There is no quote to answer yet');
  const by = r.buyer_tenant_id === tenantId ? 'buyer' : 'seller';
  return saveRfq(trx, id, { status: counter ? 'countered' : 'rejected', ...(b.notes ? { [`${by}_notes`]: b.notes } : {}), history: turn(r, by, { action: b.action, notes: b.notes ?? null }) });
}

/** Accepting a quote makes one real order at the quoted prices. A second accept returns that order. */
export async function acceptRfq(trx: Trx, buyerId: string, actor: Actor, id: string, b: { revision: number; payment_method: string; payment_reference?: string }, tumaSellers: Set<string>) {
  const r = await loadRfq(trx, buyerId, id, 'buyer');
  if (r.status !== 'converted') {
    if (r.status !== 'quoted') throw new HttpError(409, r.status === 'expired' ? 'This quote has expired. Ask the seller to quote again' : `This request is ${r.status}`);
    if (r.revision !== b.revision) throw new HttpError(409, 'The seller changed this quote. Check the new price first');
  }
  const lines = r.items as any[];
  const out = await placeOrders(trx, buyerId, actor, {
    request_key: `rfq-${id}`, payment_method: b.payment_method, payment_reference: b.payment_reference, recipient_name: r.recipient_name, recipient_phone: r.recipient_phone,
    job_card_id: r.buyer_job_card_id ?? undefined, notes: r.buyer_notes ?? undefined, items: lines.map(i => ({ listing_id: i.listing_id, quantity: Number(i.quantity) })),
    fulfilments: [{ seller_tenant_id: r.seller_tenant_id, mode: r.delivery_mode, dest_office_id: r.tuma_dest_office_id ?? undefined, address: r.delivery_address ?? undefined }],
  }, tumaSellers, { rfqId: id, prices: new Map(lines.map(i => [i.listing_id as string, Number(i.unit_price)])), deliveryFee: Number(r.delivery_fee) });
  await saveRfq(trx, id, { status: 'converted', converted_order_id: out.orders[0].id });
  return { order: out.orders[0], replayed: out.replayed };
}

export async function listRfqs(trx: Trx, tenantId: string, side: 'buyer' | 'seller', q: Page) {
  const where = side === 'buyer' ? sql`buyer_tenant_id = ${tenantId}::uuid` : sql`seller_tenant_id = ${tenantId}::uuid`;
  const total = Number((await sql<any>`select count(*)::int as n from gulax_marketplace_rfqs where ${where}`.execute(trx)).rows[0].n);
  const rows = (await sql<any>`select ${RFQ_COLS} from gulax_marketplace_rfqs where ${where} order by created_at desc, id desc limit ${q.page_size} offset ${(q.page - 1) * q.page_size}`.execute(trx)).rows;
  return { rfqs: rows.map(showRfq), pagination: pagination(q, total) };
}
