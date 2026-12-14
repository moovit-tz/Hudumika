import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql, type Transaction } from 'kysely';
import { withTenant, type Database } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';
import { InventoryService, InvalidMovement } from '../services/inventory.service.js';
import { defaultTaxCode } from '../services/tax-code.service.js';
import { invoiceGrandTotal, invoiceNetAndTax } from '../services/invoice-totals.js';
import { recordInvoicePayment, reverseInvoicePayment } from '../services/invoice-payment.service.js';
import { dispatchDomainEvent, type DomainEvent } from '../services/domain-events.service.js';
import { assertPeriodOpenForJurisdictions, invoiceJurisdictions, isPeriodError, reverseDocumentJournals } from '../services/vat-period.service.js';
import { getNextCustomerDocNumber, getNextDocNumber } from '../lib/doc-numbering.js';
import { GLService } from '../services/gl.service.js';
import { invoiceJournalLines } from './invoices.routes.js';
import {
  listTenantPaymentOptions,
  createGatewayCheckoutLink,
  hudumikaAppBaseUrl,
  GatewayCheckoutError,
  GATEWAY_NAMES,
  CHECKOUT_SUPPORTED,
} from '../services/invoice-payment-link.service.js';
import {
  reconcileInvoiceHuduPay,
  startInvoiceHuduPay,
  HuduPayInvoiceError,
} from '../services/hudupay-invoice.service.js';
import { getActiveGateway, getGatewayConfig } from '../lib/payment-gateway.js';
import { hudupayMode } from '../lib/hudupay.js';
import {
  commitUnitInTrx,
  transitionUnitByReferenceInTrx,
  UnitCommitmentError,
} from '../services/gulax-unit-commitment.service.js';

/**
 * The Gulax spares store on Hudumika's own records (migration 944):
 *   catalogue + price → products tagged 'gulax_store' (channels), categories → product_categories
 *   stock             → inventory_items (linked by product_id) and inventory_movements
 *   money             → one FinOps sales invoice per order; payments via recordInvoicePayment
 *   fulfilment        → gulax_store_orders / _order_items
 * Nothing here keeps a second stock count, customer list or ledger.
 */

class HttpError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

const STORE_CHANNEL = 'gulax_store';
/** The same catalogue serves the online store and the workshop's parts room; a product can be in both. */
const PARTS_CHANNEL = 'gulax_parts';
const channelQuery = z.object({ channel: z.enum([STORE_CHANNEL, PARTS_CHANNEL]).default(STORE_CHANNEL) });
const inChannel = (channel: string) => sql<boolean>`coalesce(p.channels, '[]'::jsonb) @> ${JSON.stringify([channel])}::jsonb`;
const uuid = z.string().uuid();
const productId = z.string().trim().min(1).max(64);
const ORDER_STATUSES = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'] as const;
const managers = requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE');
const cashiers = requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES', 'OFFICER', 'SENIOR', 'JUNIOR');

type Trx = Transaction<Database>;

/** The location counter sales and receipts use when none is chosen: the workspace's first pickable one. */
/**
 * Stock for an order whose payment isn't verified yet is reserved, not issued (migration 1016).
 * Picks the earliest-expiring batch that still has enough *unreserved* stock (never expired, never on hold).
 */
async function reserveForOrder(trx: Trx, tenantId: string, p: { itemId: string; locationId: string; quantity: number; orderId: string; actorId: string; name: string }) {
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
async function issueOrderStock(trx: Trx, tenantId: string, order: { id: string; order_number: string }, actorId: string) {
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
async function releaseOrderReservations(trx: Trx, tenantId: string, orderId: string) {
  await trx.updateTable('finance_stock_allocations').set({ released: true })
    .where('tenant_id', '=', tenantId).where('store_order_id', '=', orderId).where('released', '=', false).execute();
}

async function defaultLocation(trx: Trx, tenantId: string): Promise<string> {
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

async function assertLocation(trx: Trx, tenantId: string, locationId: string) {
  const loc = await trx.selectFrom('inventory_locations').select('id').where('tenant_id', '=', tenantId).where('id', '=', locationId).executeTakeFirst();
  if (!loc) throw new HttpError(404, 'Location not found in this workspace');
}

/** The stock-tracked inventory item behind a product, created on first need. */
async function inventoryItemFor(trx: Trx, tenantId: string, product: { id: string; code: string; name: string; unit: string }) {
  const found = await trx.selectFrom('inventory_items').select(['id', 'base_uom']).where('tenant_id', '=', tenantId).where('product_id', '=', product.id).executeTakeFirst();
  if (found) return found;
  const sku = (product.code || product.id).slice(0, 64);
  const clash = await trx.selectFrom('inventory_items').select('id').where('tenant_id', '=', tenantId).where('sku', '=', sku).executeTakeFirst();
  return trx.insertInto('inventory_items').values({
    tenant_id: tenantId, sku: clash ? `${sku}-${product.id}`.slice(0, 64) : sku, name: product.name, product_id: product.id,
    base_uom: product.unit || 'each', item_type: 'retail',
  }).returning(['id', 'base_uom']).executeTakeFirstOrThrow();
}

function storeProducts(trx: Trx, tenantId: string, channel: string = STORE_CHANNEL) {
  return trx.selectFrom('products as p')
    .leftJoin('inventory_items as ii', join => join.onRef('ii.product_id', '=', 'p.id').on('ii.tenant_id', '=', tenantId))
    .selectAll('p')
    .select(['ii.id as inventory_item_id'])
    .select(eb => eb.selectFrom('gulax_store_order_items as oi').innerJoin('gulax_store_orders as o', 'o.id', 'oi.order_id')
      .whereRef('oi.product_id', '=', 'p.id').where('oi.tenant_id', '=', tenantId).where('o.status', '!=', 'cancelled')
      .select(sql<string>`coalesce(sum(oi.quantity), 0)`.as('n')).as('total_sold'))
    .select(eb => eb.selectFrom('inventory_stock_levels as sl').whereRef('sl.item_id', '=', 'ii.id').where('sl.tenant_id', '=', tenantId)
      .select(sql<string>`coalesce(sum(sl.qty_on_hand), 0)`.as('q')).as('stock_on_hand'))
    // Units held for unpaid store orders and work orders: still on the shelf, not free to sell.
    .select(eb => eb.selectFrom('finance_stock_allocations as fa').whereRef('fa.item_id', '=', 'ii.id').where('fa.tenant_id', '=', tenantId).where('fa.released', '=', false)
      .select(sql<string>`coalesce(sum(fa.quantity - fa.dispatched_quantity), 0)`.as('h')).as('stock_held'))
    .where('p.tenant_id', '=', tenantId)
    .where(inChannel(channel));
}

const productFields = z.object({
  name: z.string().trim().min(1).max(300),
  code: z.string().trim().max(64).optional(),
  description: z.string().max(10000).nullable().optional(),
  category: z.string().trim().max(200).nullable().optional(),
  brand: z.string().trim().max(200).nullable().optional(),
  sale_price: z.number().finite().min(0).max(1e12),
  trade_price: z.number().finite().min(0).max(1e12).nullable().optional(),
  compare_at_price: z.number().finite().min(0).max(1e12).nullable().optional(),
  purchase_price: z.number().finite().min(0).max(1e12),
  unit: z.string().trim().max(30),
  type: z.enum(['product', 'service']),
  track_inventory: z.boolean(),
  low_stock_threshold: z.number().int().min(0).max(1e9),
  // https links, or the app's own uploads (/uploads/… or /images/…).
  image_urls: z.array(z.string().max(2000).refine(v => /^https:\/\//.test(v) || /^\/[A-Za-z0-9._\-/]+$/.test(v), 'Image must be an https link or an uploaded file')).max(20),
  status: z.enum(['active', 'draft', 'archived']),
  weight_kg: z.number().finite().min(0).max(1e6).nullable().optional(),
  industry_attributes: z.record(z.string(), z.string().max(500)).optional(),
  url_handle: z.string().trim().max(200).nullable().optional(),
});

const productBody = productFields.extend({
  sale_price: productFields.shape.sale_price.default(0),
  purchase_price: productFields.shape.purchase_price.default(0),
  unit: productFields.shape.unit.default('each'),
  type: productFields.shape.type.default('product'),
  track_inventory: productFields.shape.track_inventory.default(true),
  low_stock_threshold: productFields.shape.low_stock_threshold.default(0),
  image_urls: productFields.shape.image_urls.default([]),
  status: productFields.shape.status.default('draft'),
});

export async function gulaxStoreRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));
  server.setErrorHandler((error: any, _request, reply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: 'Validation failed', details: error.issues });
    if (error instanceof InvalidMovement) return reply.status(409).send({ error: error.message });
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) server.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to process the request.' });
  });

  // ── Categories ─────────────────────────────────────────────────────────

  server.get('/categories', async (request) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => ({
      categories: await trx.selectFrom('product_categories as c')
        .selectAll('c')
        .select(eb => eb.selectFrom('products as p').whereRef('p.category', '=', 'c.name').where('p.tenant_id', '=', tenantId)
          .where(sql<boolean>`coalesce(p.channels, '[]'::jsonb) @> ${JSON.stringify([STORE_CHANNEL])}::jsonb`)
          .select(sql<number>`count(*)::int`.as('n')).as('product_count'))
        .where('c.tenant_id', '=', tenantId).orderBy('c.sort_order').orderBy('c.name').execute(),
    }));
  });

  const categoryBody = z.object({
    name: z.string().trim().min(1).max(200), description: z.string().max(2000).nullable().optional(),
    parent_id: uuid.nullable().optional(), image_url: z.string().url().max(2000).nullable().optional(),
    sort_order: z.number().int().min(0).max(100000).optional(), status: z.enum(['active', 'inactive']).optional(),
  });

  server.post('/categories', { preHandler: managers }, async (request, reply) => {
    const body = categoryBody.parse(request.body);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const dup = await trx.selectFrom('product_categories').select('id').where('tenant_id', '=', tenantId).where(sql`lower(name)`, '=', body.name.toLowerCase()).executeTakeFirst();
      if (dup) throw new HttpError(409, `A category called ${body.name} already exists`);
      const row = await trx.insertInto('product_categories').values({
        tenant_id: tenantId, name: body.name, slug: body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
        description: body.description ?? null, parent_id: body.parent_id ?? null, image_url: body.image_url ?? null,
        sort_order: body.sort_order ?? 0, status: body.status ?? 'active',
      }).returningAll().executeTakeFirstOrThrow();
      reply.status(201);
      return row;
    });
  });

  server.patch('/categories/:id', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = categoryBody.partial().parse(request.body);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const before = await trx.selectFrom('product_categories').select('name').where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
      if (!before) throw new HttpError(404, 'Category not found');
      const row = await trx.updateTable('product_categories').set({ ...body, updated_at: new Date() } as any)
        .where('tenant_id', '=', tenantId).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      // Products name their category; keep them attached through a rename.
      if (body.name && body.name !== before.name) {
        await trx.updateTable('products').set({ category: body.name, updated_at: new Date() }).where('tenant_id', '=', tenantId).where('category', '=', before.name).execute();
      }
      return row;
    });
  });

  server.delete('/categories/:id', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const cat = await trx.selectFrom('product_categories').select('name').where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
      if (!cat) throw new HttpError(404, 'Category not found');
      const used = await trx.selectFrom('products').select('id').where('tenant_id', '=', tenantId).where('category', '=', cat.name).executeTakeFirst();
      if (used) throw new HttpError(409, 'Move or archive this category’s products first');
      await trx.deleteFrom('product_categories').where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      return { ok: true };
    });
  });

  // ── Products ───────────────────────────────────────────────────────────

  server.get('/products', async (request) => {
    const q = z.object({
      status: z.string().optional(), category: z.string().optional(), type: z.enum(['product', 'service']).optional(),
      search: z.string().trim().max(200).optional(), low_stock: z.coerce.boolean().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).max(1e6).default(0),
    }).merge(channelQuery).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      let query = storeProducts(trx, tenantId, q.channel);
      if (q.low_stock) query = query.where('p.track_inventory', '=', true).where('p.low_stock_threshold', '>', 0)
        .where(sql<boolean>`coalesce((select sum(sl.qty_on_hand) from inventory_stock_levels sl where sl.tenant_id = ${tenantId} and sl.item_id = ii.id), 0) <= p.low_stock_threshold`);
      if (q.status) query = query.where('p.status', 'in', q.status.split(','));
      if (q.category) query = query.where('p.category', '=', q.category);
      if (q.type) query = query.where('p.type', '=', q.type);
      if (q.search) {
        const like = `%${q.search.replace(/[%_\\]/g, m => `\\${m}`)}%`;
        query = query.where(eb => eb.or([eb('p.name', 'ilike', like), eb('p.code', 'ilike', like), eb('p.brand', 'ilike', like)]));
      }
      const rows = await query.orderBy('p.updated_at', 'desc').limit(q.limit).offset(q.offset).execute();
      return { products: rows };
    });
  });

  /**
   * The money side of the catalogue, straight from FinOps: stock valued at FinOps's moving-average
   * cost (inventory_items.avg_cost, the basis the inventory journals post to account 1300), the same
   * stock at selling price, the posted balance of account 1300 to reconcile against, and each
   * product's sales (store orders) and cost of goods sold (posted 'issue' movements) over 30 days.
   */
  server.get('/products/finance', { preHandler: managers }, async (request) => {
    const { channel } = channelQuery.parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const rows = await sql<{
        id: string; avg_cost: number; qty: number; value_at_cost: number; value_at_price: number
        sold_qty_30d: number; revenue_30d: number; cogs_30d: number; revenue_all: number
      }>`
        select p.id,
               coalesce(ii.avg_cost, 0)::float8 as avg_cost,
               coalesce(sl.q, 0)::float8 as qty,
               (case when p.track_inventory then coalesce(sl.q, 0) * coalesce(ii.avg_cost, 0) else 0 end)::float8 as value_at_cost,
               (case when p.track_inventory then coalesce(sl.q, 0) * coalesce(p.sale_price, 0) else 0 end)::float8 as value_at_price,
               coalesce(s.qty_30, 0)::float8 as sold_qty_30d,
               coalesce(s.rev_30, 0)::float8 as revenue_30d,
               coalesce(m.cogs_30, 0)::float8 as cogs_30d,
               coalesce(s.rev_all, 0)::float8 as revenue_all
        from products p
        left join inventory_items ii on ii.product_id = p.id and ii.tenant_id = p.tenant_id
        left join lateral (select sum(x.qty_on_hand) as q from inventory_stock_levels x where x.tenant_id = p.tenant_id and x.item_id = ii.id) sl on true
        left join lateral (
          select sum(oi.quantity) filter (where o.created_at > now() - interval '30 days') as qty_30,
                 sum(oi.quantity * oi.unit_price) filter (where o.created_at > now() - interval '30 days') as rev_30,
                 sum(oi.quantity * oi.unit_price) as rev_all
          from gulax_store_order_items oi join gulax_store_orders o on o.id = oi.order_id and o.tenant_id = oi.tenant_id
          where oi.tenant_id = p.tenant_id and oi.product_id = p.id and o.status <> 'cancelled'
        ) s on true
        left join lateral (
          select sum(abs(mv.total_cost)) as cogs_30 from inventory_movements mv
          where mv.tenant_id = p.tenant_id and mv.item_id = ii.id and mv.movement_type = 'issue' and mv.occurred_at > now() - interval '30 days'
        ) m on true
        where p.tenant_id = ${tenantId}::uuid and ${inChannel(channel)} and p.status <> 'archived'
      `.execute(trx);
      const gl = await sql<{ balance: number | null; has_account: boolean }>`
        select coalesce(sum(jl.debit - jl.credit), 0)::float8 as balance,
               exists (select 1 from chart_of_accounts a2 where a2.tenant_id = ${tenantId}::uuid and a2.code = '1300') as has_account
        from journal_lines jl
        join journal_entries je on je.id = jl.journal_entry_id
        join chart_of_accounts a on a.id = jl.account_id
        where je.tenant_id = ${tenantId}::uuid and je.status = 'POSTED' and a.tenant_id = ${tenantId}::uuid and a.code = '1300'
      `.execute(trx);
      const cur = await trx.selectFrom('products').select('currency').where('tenant_id', '=', tenantId).where('currency', 'is not', null)
        .groupBy('currency').orderBy(sql`count(*)`, 'desc').limit(1).executeTakeFirst();
      const sum = (k: keyof (typeof rows.rows)[number]) => rows.rows.reduce((t, r) => t + Number(r[k] ?? 0), 0);
      return {
        currency: cur?.currency ?? 'TZS',
        totals: {
          value_at_cost: sum('value_at_cost'), value_at_price: sum('value_at_price'),
          revenue_30d: sum('revenue_30d'), cogs_30d: sum('cogs_30d'), revenue_all: sum('revenue_all'),
          gl_inventory_balance: gl.rows[0]?.has_account ? Number(gl.rows[0].balance ?? 0) : null,
        },
        products: rows.rows,
      };
    });
  });

  server.get('/products/:id', async (request) => {
    const { id } = z.object({ id: productId }).parse(request.params);
    const { channel } = channelQuery.parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const product = await storeProducts(trx, tenantId, channel).where('p.id', '=', id).executeTakeFirst();
      if (!product) throw new HttpError(404, 'Product not found');
      const movements = product.inventory_item_id
        ? await trx.selectFrom('inventory_movements').select(['id', 'occurred_at', 'movement_type', 'qty_delta', 'reference'])
            .where('tenant_id', '=', tenantId).where('item_id', '=', product.inventory_item_id).orderBy('occurred_at', 'desc').limit(50).execute()
        : [];
      return { product, movements };
    });
  });

  server.post('/products', { preHandler: managers }, async (request, reply) => {
    const body = productBody.extend({ opening_stock: z.number().finite().min(0).max(1e9).optional(), location_id: uuid.optional() }).parse(request.body);
    const { channel } = channelQuery.parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      if (body.code) {
        const dup = await trx.selectFrom('products').select('id').where('tenant_id', '=', tenantId).where('code', '=', body.code).executeTakeFirst();
        if (dup) throw new HttpError(409, `Part number / SKU ${body.code} is already in the catalogue`);
      }
      const row = await trx.insertInto('products').values({
        id: `PRD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, tenant_id: tenantId, code: body.code ?? '', name: body.name,
        type: body.type, description: body.description ?? null, category: body.category ?? null, brand: body.brand ?? null,
        sale_price: body.sale_price, trade_price: body.trade_price ?? null, purchase_price: body.purchase_price, compare_at_price: body.compare_at_price ?? null,
        unit: body.unit, track_inventory: body.type === 'product' && body.track_inventory, low_stock_threshold: body.low_stock_threshold,
        image_urls: JSON.stringify(body.image_urls) as any, status: body.status, weight_kg: body.weight_kg ?? null,
        industry_key: 'automotive' as any, industry_attributes: JSON.stringify(body.industry_attributes ?? {}) as any,
        url_handle: body.url_handle ?? null, channels: JSON.stringify([channel]) as any, visibility: channel === STORE_CHANNEL ? 'public' : 'private',
      } as any).returningAll().executeTakeFirstOrThrow();
      if (row.track_inventory) {
        const item = await inventoryItemFor(trx, tenantId, row);
        if (body.opening_stock && body.opening_stock > 0) {
          const locationId = body.location_id ?? await defaultLocation(trx, tenantId);
          if (body.location_id) await assertLocation(trx, tenantId, body.location_id);
          await InventoryService.recordMovement(trx, tenantId, {
            actorId: request.user.sub, movementType: 'receipt', itemId: item.id, toLocationId: locationId,
            enteredQty: body.opening_stock, enteredUom: item.base_uom, unitCost: body.purchase_price, reference: `Opening stock ${row.code || row.id}`,
          });
        }
      }
      reply.status(201);
      return storeProducts(trx, tenantId, channel).where('p.id', '=', row.id).executeTakeFirstOrThrow();
    });
  });

  server.patch('/products/:id', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: productId }).parse(request.params);
    const body = productFields.partial().extend({
      // Put a product on (or take it off) the other channel too: e.g. sell a workshop part in the store.
      also_in: z.array(z.enum([STORE_CHANNEL, PARTS_CHANNEL])).min(1).max(2).optional(),
    }).parse(request.body);
    const { channel } = channelQuery.parse(request.query);
    const tenantId = request.user.tenant_id;
    const { also_in, ...fields } = body;
    const set: Record<string, unknown> = { ...fields, updated_at: new Date() };
    if (also_in) set.channels = JSON.stringify([...new Set(also_in)]);
    if (body.image_urls) set.image_urls = JSON.stringify(body.image_urls);
    if (body.industry_attributes) set.industry_attributes = JSON.stringify(body.industry_attributes);
    return withTenant(tenantId, async trx => {
      const exists = await storeProducts(trx, tenantId, channel).where('p.id', '=', id).executeTakeFirst();
      if (!exists) throw new HttpError(404, 'Product not found');
      if (body.code && body.code !== exists.code) {
        const dup = await trx.selectFrom('products').select('id').where('tenant_id', '=', tenantId).where('code', '=', body.code).where('id', '!=', id).executeTakeFirst();
        if (dup) throw new HttpError(409, `Part number / SKU ${body.code} is already in the catalogue`);
      }
      await trx.updateTable('products').set(set as any).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      const stillHere = also_in && !also_in.includes(channel as typeof STORE_CHANNEL);
      return (await storeProducts(trx, tenantId, stillHere ? also_in![0] : channel).where('p.id', '=', id).executeTakeFirstOrThrow());
    });
  });

  /** Products with sales history are archived, never deleted. */
  server.delete('/products/:id', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: productId }).parse(request.params);
    const { channel } = channelQuery.parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const updated = await trx.updateTable('products').set({ status: 'archived', updated_at: new Date() })
        .where('tenant_id', '=', tenantId).where('id', '=', id)
        .where(sql<boolean>`coalesce(channels, '[]'::jsonb) @> ${JSON.stringify([channel])}::jsonb`)
        .returning('id').executeTakeFirst();
      if (!updated) throw new HttpError(404, 'Product not found');
      return { ok: true, status: 'archived' };
    });
  });

  /** Goods in (receipt, with cost) or a counted correction (adjust, signed). */
  server.post('/products/:id/stock', { preHandler: managers }, async (request, reply) => {
    const { id } = z.object({ id: productId }).parse(request.params);
    const body = z.object({
      kind: z.enum(['receipt', 'adjust']).default('receipt'),
      quantity: z.number().finite().refine(n => n !== 0, 'Quantity cannot be zero').refine(n => Math.abs(n) <= 1e9),
      unit_cost: z.number().finite().min(0).max(1e12).optional(),
      location_id: uuid.optional(),
      reason: z.string().trim().max(500).optional(),
      batch_no: z.string().trim().max(100).optional(),
    }).parse(request.body);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const product = await trx.selectFrom('products').select(['id', 'code', 'name', 'unit', 'track_inventory', 'purchase_price'])
        .where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
      if (!product) throw new HttpError(404, 'Product not found');
      if (!product.track_inventory) throw new HttpError(409, 'This product is not stock-tracked');
      if (body.kind === 'receipt' && body.quantity < 0) throw new HttpError(400, 'A receipt adds stock; use an adjustment to correct a count');
      if (body.kind === 'adjust' && !body.reason) throw new HttpError(400, 'Say why the count changed');
      if (body.location_id) await assertLocation(trx, tenantId, body.location_id);
      const item = await inventoryItemFor(trx, tenantId, product);
      const locationId = body.location_id ?? await defaultLocation(trx, tenantId);
      const movement = await InventoryService.recordMovement(trx, tenantId, {
        actorId: request.user.sub, movementType: body.kind, itemId: item.id, toLocationId: locationId,
        enteredQty: body.quantity, enteredUom: item.base_uom, batchNo: body.batch_no ?? null,
        unitCost: body.kind === 'receipt' ? (body.unit_cost ?? Number(product.purchase_price)) : null,
        reasonCode: body.kind === 'adjust' ? 'count' : null, reference: body.reason ?? `Goods received ${product.code || product.id}`,
      });
      reply.status(201);
      const { channel } = channelQuery.parse(request.query);
      return { movement_id: String(movement.id), product: await storeProducts(trx, tenantId, channel).where('p.id', '=', id).executeTakeFirstOrThrow() };
    });
  });

  // ── Orders ─────────────────────────────────────────────────────────────

  async function orderTotals(trx: Trx, tenantId: string, invoiceIds: string[]) {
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

  server.get('/orders', async (request) => {
    const q = z.object({ status: z.string().optional(), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).max(1e6).default(0) }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      let query = trx.selectFrom('gulax_store_orders as o').selectAll('o')
        .select(eb => eb.selectFrom('gulax_store_order_items as i').whereRef('i.order_id', '=', 'o.id').where('i.tenant_id', '=', tenantId)
          .select(sql<number>`count(*)::int`.as('n')).as('item_count'))
        .where('o.tenant_id', '=', tenantId);
      if (q.status) query = query.where('o.status', 'in', q.status.split(',') as any);
      let countQuery = trx.selectFrom('gulax_store_orders as o').select(sql<number>`count(*)::int`.as('n')).where('o.tenant_id', '=', tenantId);
      if (q.status) countQuery = countQuery.where('o.status', 'in', q.status.split(',') as any);
      const [{ n: total }] = await countQuery.execute();
      const orders = await query.orderBy('o.created_at', 'desc').limit(q.limit).offset(q.offset).execute();
      const totals = await orderTotals(trx, tenantId, orders.map(o => o.invoice_id));
      return { orders: orders.map(o => ({ ...o, ...totals.get(o.invoice_id) })), total: Number(total ?? 0), limit: q.limit, offset: q.offset };
    });
  });

  server.get('/orders/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const order = await trx.selectFrom('gulax_store_orders').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
      if (!order) throw new HttpError(404, 'Order not found');
      const items = await trx.selectFrom('gulax_store_order_items').selectAll().where('tenant_id', '=', tenantId).where('order_id', '=', id).orderBy('created_at').execute();
      const payments = await trx.selectFrom('invoice_payments')
        .select([
          'id', 'amount', 'method', 'payment_date', 'note',
          'reverses_payment_id', 'reversed_at', 'reversed_by', 'reversal_reason', 'reversal_journal_entry_id', 'created_at',
        ])
        .where('tenant_id', '=', tenantId).where('invoice_id', '=', order.invoice_id).orderBy('payment_date').execute();
      const totals = (await orderTotals(trx, tenantId, [order.invoice_id])).get(order.invoice_id);
      return { order: { ...order, ...totals }, items, payments };
    });
  });

  /**
   * A counter or online sale: one FinOps invoice (default tax treatment,
   * journal keyed ar.invoice:<id>), one stock issue per tracked line. All in
   * one transaction: if any line lacks stock, nothing is sold. request_key
   * makes a retry return the order already created.
   */
  server.post('/orders', { preHandler: cashiers }, async (request, reply) => {
    const body = z.object({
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
    }).parse(request.body);
    const tenantId = request.user.tenant_id;
    const canOverridePrice = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE'].includes(String(request.user.role));

    return withTenant(tenantId, async trx => {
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
        WHERE tenant_id = ${tenantId}::uuid AND user_id = ${request.user.sub}::uuid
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
        notes: `Gulax store sale (${body.source}).`, created_by: request.user.sub,
      } as any).returningAll().executeTakeFirstOrThrow();

      const [{ last }] = await trx.selectFrom('gulax_store_orders').where('tenant_id', '=', tenantId).where('order_number', '~', '^ORD-[0-9]+$')
        .select(sql<number>`coalesce(max(substring(order_number from 5)::int), 0)`.as('last')).execute();
      const payMethodNorm = String(body.payment_method ?? '').toLowerCase();
      const hasUnverifiedRef =
        Boolean(body.submitted_payment_ref?.trim()) ||
        ['mpesa', 'tigopesa', 'airtel', 'bank', 'hudupay', 'petti', 'payment_link', 'stripe', 'flutterwave', 'paystack', 'selcom', 'azampay', 'vodacom', 'halotel', 'card'].includes(payMethodNorm) ||
        payMethodNorm.startsWith('gateway:');
      const initialStatus = hasUnverifiedRef ? 'pending' : 'confirmed';
      const verificationStatus: 'unverified' | 'not_required' = hasUnverifiedRef ? 'unverified' : 'not_required';
      const order = await trx.insertInto('gulax_store_orders').values({
        tenant_id: tenantId, order_number: `ORD-${String(Number(last) + 1).padStart(5, '0')}`, invoice_id: inv.id,
        customer_id: customerId, customer_name: customerName, customer_email: body.customer_email ?? null, customer_phone: body.customer_phone ?? null,
        status: initialStatus, payment_method: body.payment_method ?? null,
        submitted_payment_ref: body.submitted_payment_ref?.trim() || null,
        payment_verification_status: verificationStatus,
        payment_destination_id: body.payment_destination_id ?? null,
        shipping_address: body.shipping_address ? JSON.stringify(body.shipping_address) : null,
        notes: body.notes ?? null, source: body.source, request_key: body.request_key, created_by: request.user.sub,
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
          reservationId = await reserveForOrder(trx, tenantId, { itemId: item.id, locationId, quantity: i.quantity, orderId: order.id, actorId: request.user.sub, name: p.name });
        } else if (p.track_inventory && p.type === 'product') {
          const item = await inventoryItemFor(trx, tenantId, p);
          itemId = item.id;
          // Earliest-expiring eligible batch; never an expired one or one on hold (a recall).
          const batchNo = await InventoryService.pickIssueBatch(trx, tenantId, item.id, locationId, i.quantity);
          if (batchNo === null) throw new HttpError(409, `Insufficient stock of ${p.name} that can be sold (some may be expired or on hold)`);
          const m = await InventoryService.recordMovement(trx, tenantId, {
            actorId: request.user.sub, movementType: 'issue', itemId: item.id, fromLocationId: locationId,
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
              actorId: request.user.sub,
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

      const grandTotal = invoiceGrandTotal(lineRows, currency, 1);
      if (grandTotal > 0) {
        await GLService.post(tenantId, {
          entryDate: new Date().toISOString(), description: `Store sale ${order.order_number}`,
          reference: invoiceNumber, sourceModule: 'AR', sourceId: inv.id, createdBy: request.user.sub,
          postingKey: `ar.invoice:${inv.id}`,
          lines: invoiceJournalLines(grandTotal, invoiceNetAndTax(lineRows, currency, 1), null, null, currency, 1),
        }, trx);
      }
      reply.status(201);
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
    });
  });

  /**
   * Fulfilment status. Cancelling voids the invoice (journal reversed, as
   * FinOps does it) and returns the stock; it is refused once money has been
   * received, which needs a refund or credit note in FinOps instead.
   */
  server.patch('/orders/:id', { preHandler: cashiers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({ status: z.enum(ORDER_STATUSES).optional(), notes: z.string().max(5000).optional(), payment_method: z.string().trim().max(50).optional(), reason: z.string().trim().max(500).optional() }).parse(request.body);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const order = await trx.selectFrom('gulax_store_orders').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!order) throw new HttpError(404, 'Order not found');
      if (order.status === 'cancelled') throw new HttpError(409, 'This order is cancelled');
      if (order.status === 'delivered') {
        if (body.status === 'delivered' || !body.status) {
          return { ...order, replayed: true };
        }
        throw new HttpError(409, 'Delivered orders cannot transition backwards; use returns or refund');
      }
      if (body.status === 'cancelled') {
        if (!['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE'].includes(String(request.user.role))) throw new HttpError(403, 'Only a manager can cancel a sale');
        const inv = await trx.selectFrom('sales_invoices').select(['id', 'received', 'status', 'bill_date']).where('tenant_id', '=', tenantId).where('id', '=', order.invoice_id).forUpdate().executeTakeFirstOrThrow();
        if (Number(inv.received) > 0) throw new HttpError(409, 'Money has been received on this sale: refund it with a credit note in FinOps');
        try {
          await assertPeriodOpenForJurisdictions(trx, tenantId, inv.bill_date, await invoiceJurisdictions(trx, tenantId, inv.id));
        } catch (e) {
          if (isPeriodError(e)) throw new HttpError(409, e.message);
          throw e;
        }
        await reverseDocumentJournals(trx, tenantId, 'AR', inv.id, request.user.sub, body.reason || `Store order ${order.order_number} cancelled`);
        await trx.updateTable('sales_invoices').set({ status: 'Void', updated_at: new Date() } as any).where('tenant_id', '=', tenantId).where('id', '=', inv.id).execute();
        const items = await trx.selectFrom('gulax_store_order_items').selectAll().where('tenant_id', '=', tenantId).where('order_id', '=', id)
          .where('issue_movement_id', 'is not', null).where('return_movement_id', 'is', null).execute();
        const locationId = await defaultLocation(trx, tenantId);
        for (const it of items) {
          const issue = await trx.selectFrom('inventory_movements').select(['from_location_id', 'entered_uom', 'batch_no', 'expiry_date']).where('tenant_id', '=', tenantId).where('id', '=', it.issue_movement_id as any).executeTakeFirst();
          const m = await InventoryService.recordMovement(trx, tenantId, {
            actorId: request.user.sub, movementType: 'return', itemId: it.inventory_item_id!, toLocationId: issue?.from_location_id ?? locationId,
            enteredQty: Number(it.quantity), enteredUom: issue?.entered_uom ?? 'each', reference: `Cancelled ${order.order_number}`,
            batchNo: issue?.batch_no || undefined, expiryDate: (issue?.expiry_date as any) ?? undefined,
          });
          await trx.updateTable('gulax_store_order_items').set({ return_movement_id: String(m.id) as any }).where('tenant_id', '=', tenantId).where('id', '=', it.id).execute();
        }
        await releaseOrderReservations(trx, tenantId, id);
        await transitionUnitByReferenceInTrx(trx, tenantId, id, 'available', { notes: body.reason || `Cancelled ${order.order_number}` });
      }
      if (body.status === 'delivered') {
        // Anything still only held (payment not verified) leaves the shelf now that it has been handed over.
        await issueOrderStock(trx, tenantId, order, request.user.sub);
        await transitionUnitByReferenceInTrx(trx, tenantId, id, 'sold', { notes: `Delivered ${order.order_number}` });
      }
      return trx.updateTable('gulax_store_orders').set({
        ...(body.status ? { status: body.status } : {}), ...(body.notes !== undefined ? { notes: body.notes } : {}),
        ...(body.payment_method ? { payment_method: body.payment_method } : {}),
        ...(body.status === 'cancelled' ? { cancelled_at: new Date() } : {}), updated_at: new Date(),
      }).where('tenant_id', '=', tenantId).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
    });
  });

  // ── Payments: a store order, or any workshop invoice at the counter ───

  const paymentBody = z.object({
    amount: z.number().finite().positive().max(1e12), method: z.string().trim().max(50).optional(),
    payment_date: z.string().date().optional(), note: z.string().max(2000).optional(),
    request_key: z.string().trim().min(8).max(128),
  });

  async function takePayment(tenantId: string, user: { sub: string; name?: string; email?: string }, invoiceId: string, body: z.infer<typeof paymentBody>) {
    let event: DomainEvent | undefined;
    const result = await withTenant(tenantId, async trx => {
      const out = await recordInvoicePayment(trx, tenantId, invoiceId, {
        amount: body.amount, method: body.method, paymentDate: body.payment_date, note: body.note, requestKey: body.request_key,
        actorId: user.sub, actorName: user.name || user.email,
      });
      switch (out.outcome) {
        case 'not_found': throw new HttpError(404, 'Invoice not found');
        case 'not_payable': throw new HttpError(409, 'This invoice cannot take payments (draft or void)');
        case 'request_key_conflict': throw new HttpError(409, 'This payment request was already used with different details');
        case 'recent_duplicate': throw new HttpError(409, 'The same amount was recorded moments ago');
        case 'replayed': return { received: out.received, status: out.status, replayed: true };
        case 'recorded': event = out.event; return { received: out.received, status: out.status, credit_issued: out.credit_issued };
      }
    });
    if (event) dispatchDomainEvent(tenantId, event);
    return result;
  }

  server.post('/orders/:id/payments', { preHandler: cashiers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = paymentBody.parse(request.body);
    const tenantId = request.user.tenant_id;
    const order = await withTenant(tenantId, trx => trx.selectFrom('gulax_store_orders').select('invoice_id').where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst());
    if (!order) throw new HttpError(404, 'Order not found');
    return takePayment(tenantId, request.user as any, order.invoice_id, body);
  });

  /**
   * Manager/Finance confirmation of submitted mobile-money or bank references
   * on an unverified store order. Distinguishes customer-submitted ref from
   * cashier-verified confirmation and optionally records the FinOps payment.
   */
  server.post('/orders/:id/verify-payment', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      action: z.enum(['verify', 'reject']),
      verified_ref: z.string().trim().min(2).max(120).optional(),
      reason: z.string().trim().min(3).max(500).optional(),
      record_payment_amount: z.number().finite().positive().max(1e12).optional(),
      request_key: z.string().trim().min(8).max(128).optional(),
    }).parse(request.body);
    const tenantId = request.user.tenant_id;

    let event: DomainEvent | undefined;
    const out = await withTenant(tenantId, async (trx) => {
      const order = await trx.selectFrom('gulax_store_orders')
        .selectAll()
        .where('tenant_id', '=', tenantId)
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!order) throw new HttpError(404, 'Order not found');
      if (order.status === 'cancelled') throw new HttpError(409, 'Cancelled orders cannot be payment-verified');

      const invRow = await trx.selectFrom('sales_invoices')
        .select(['id', 'received', 'status'])
        .where('tenant_id', '=', tenantId)
        .where('id', '=', order.invoice_id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const netReceived = Number(invRow.received ?? 0);

      if (body.action === 'reject') {
        if (!body.reason) throw new HttpError(400, 'A rejection reason is required');
        // Verified or paid orders cannot be rejected directly: only an authorized FinOps reversal can undo a posted payment.
        if (order.payment_verification_status === 'verified' || netReceived > 0) {
          throw new HttpError(409, 'Verified or paid orders cannot be rejected directly; use the authorized FinOps payment reversal workflow.');
        }
        if (order.payment_verification_status === 'rejected' && order.payment_rejected_reason === body.reason) {
          return { order, payment: null, replayed: true };
        }
        const updated = await trx.updateTable('gulax_store_orders')
          .set({
            payment_verification_status: 'rejected',
            payment_rejected_reason: body.reason,
            payment_verified_by: request.user.sub,
            payment_verified_at: new Date(),
            updated_at: new Date(),
          })
          .where('tenant_id', '=', tenantId)
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirstOrThrow();
        // The held stock goes back on the shelf for other customers.
        await releaseOrderReservations(trx, tenantId, id);
        return { order: updated, payment: null };
      }

      if (order.payment_verification_status === 'verified') {
        // Exact replay of a prior verification request (e.g. lost HTTP response)
        if (body.request_key && order.payment_verification_request_key && body.request_key === order.payment_verification_request_key) {
          return {
            order,
            payment: body.record_payment_amount !== undefined
              ? { received: netReceived, status: invRow.status, replayed: true }
              : null,
            replayed: true,
          };
        }
        if (body.record_payment_amount !== undefined) {
          if (!body.request_key) {
            throw new HttpError(409, 'Order payment is already verified; supply original request_key to replay or use POST /orders/:id/payments for installments');
          }
          const existingPay = await trx.selectFrom('invoice_payments')
            .select('id')
            .where('tenant_id', '=', tenantId)
            .where('invoice_id', '=', order.invoice_id)
            .where('request_key', '=', body.request_key)
            .executeTakeFirst();
          if (existingPay) {
            const replayOut = await recordInvoicePayment(trx, tenantId, order.invoice_id, {
              amount: body.record_payment_amount,
              method: order.payment_method ?? 'bank',
              note: `Verified ${order.payment_method ?? 'transfer'} ref ${body.verified_ref || order.submitted_payment_ref || order.order_number}`,
              requestKey: body.request_key,
              actorId: request.user.sub,
              actorName: request.user.name || request.user.email,
            });
            if (replayOut.outcome === 'request_key_conflict') throw new HttpError(409, 'Payment request_key conflict');
            return {
              order,
              payment: { received: netReceived, status: invRow.status, replayed: true },
              replayed: true,
            };
          }
          throw new HttpError(409, 'Order payment is already verified; record additional installments via POST /orders/:id/payments');
        }
        return { order, payment: null, replayed: true };
      }

      const verifiedRef = body.verified_ref || order.submitted_payment_ref;
      // Payment is real now: the held stock leaves the shelf (re-picked if a rejection had released it).
      await issueOrderStock(trx, tenantId, order, request.user.sub);
      const updated = await trx.updateTable('gulax_store_orders')
        .set({
          payment_verification_status: 'verified',
          submitted_payment_ref: verifiedRef ?? null,
          payment_rejected_reason: null,
          payment_verification_request_key: body.request_key ?? order.payment_verification_request_key ?? null,
          payment_verified_by: request.user.sub,
          payment_verified_at: new Date(),
          status: order.status === 'pending' ? 'confirmed' : order.status,
          updated_at: new Date(),
        })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();

      let payment: Record<string, unknown> | null = null;
      if (body.record_payment_amount !== undefined) {
        if (!body.request_key) throw new HttpError(400, 'request_key is required when posting a verified payment');
        const payOut = await recordInvoicePayment(trx, tenantId, order.invoice_id, {
          amount: body.record_payment_amount,
          method: order.payment_method ?? 'bank',
          note: `Verified ${order.payment_method ?? 'transfer'} ref ${verifiedRef ?? order.order_number}`,
          requestKey: body.request_key,
          actorId: request.user.sub,
          actorName: request.user.name || request.user.email,
        });
        if (payOut.outcome === 'request_key_conflict') throw new HttpError(409, 'Payment request_key conflict');
        if (payOut.outcome === 'recent_duplicate') throw new HttpError(409, 'Recent duplicate payment');
        if (payOut.outcome === 'not_payable' || payOut.outcome === 'not_found') {
          throw new HttpError(409, 'Associated invoice cannot accept payment');
        }
        if (payOut.outcome === 'recorded') {
          event = payOut.event;
          payment = { received: payOut.received, status: payOut.status, credit_issued: payOut.credit_issued, payment_id: payOut.paymentId };
        } else {
          payment = { received: payOut.received, status: payOut.status, replayed: true, payment_id: payOut.paymentId };
        }
      }

      return { order: updated, payment };
    });

    if (event) dispatchDomainEvent(tenantId, event);
    return out;
  });

  /**
   * Authorized FinOps reversal of a verified/posted store payment.
   * Reverses the specific `invoice_payments` row via `reverseInvoicePayment`,
   * voids its balanced GL journal via mirror posting, updates invoice balance
   * & order verification state, and preserves full audit trail.
   */
  server.post('/orders/:id/reverse-payment', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      payment_id: uuid.optional(),
      reason: z.string().trim().min(3).max(500),
      request_key: z.string().trim().min(8).max(128),
    }).parse(request.body);
    const tenantId = request.user.tenant_id;

    return withTenant(tenantId, async (trx) => {
      const order = await trx.selectFrom('gulax_store_orders')
        .selectAll()
        .where('tenant_id', '=', tenantId)
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!order) throw new HttpError(404, 'Order not found');

      let targetPaymentId = body.payment_id;
      if (!targetPaymentId) {
        const latestPosted = await trx.selectFrom('invoice_payments')
          .select('id')
          .where('tenant_id', '=', tenantId)
          .where('invoice_id', '=', order.invoice_id)
          .where('reverses_payment_id', 'is', null)
          .where('amount', '>', 0)
          .where('reversed_at', 'is', null)
          .orderBy('created_at', 'desc')
          .executeTakeFirst();
        if (!latestPosted) {
          // Allow idempotent replay by request_key even when the target payment was already reversed
          const priorByKey = await trx.selectFrom('invoice_payments')
            .select(['reverses_payment_id'])
            .where('tenant_id', '=', tenantId)
            .where('invoice_id', '=', order.invoice_id)
            .where('request_key', '=', body.request_key)
            .executeTakeFirst();
          if (priorByKey?.reverses_payment_id) {
            targetPaymentId = priorByKey.reverses_payment_id;
          } else {
            throw new HttpError(409, 'No active payment found on this order to reverse');
          }
        } else {
          targetPaymentId = latestPosted.id;
        }
      }

      const rev = await reverseInvoicePayment(trx, tenantId, order.invoice_id, targetPaymentId, {
        reason: body.reason,
        requestKey: body.request_key,
        actorId: request.user.sub,
        actorName: request.user.name || request.user.email,
      });

      switch (rev.outcome) {
        case 'not_found':
        case 'payment_not_found':
          throw new HttpError(404, 'Payment not found on this order');
        case 'request_key_conflict':
          throw new HttpError(409, 'Reversal request_key was already used with different details');
        case 'already_reversed':
          throw new HttpError(409, 'This payment has already been reversed');
        case 'not_reversible':
        case 'period_closed':
        case 'credit_already_applied':
          throw new HttpError(409, rev.message);
        case 'replayed':
          return {
            order,
            reversal: {
              payment_id: targetPaymentId,
              reversal_payment_id: rev.reversalPaymentId,
              reversal_journal_entry_id: rev.reversalJournalEntryId,
              amount: rev.amount,
              invoice_received: rev.received,
              invoice_status: rev.status,
              replayed: true,
            },
          };
        case 'reversed': {
          const nextVerStatus =
            rev.received <= 0 &&
            (order.payment_verification_status === 'verified' || order.payment_verification_status === 'not_required')
              ? 'reversed'
              : order.payment_verification_status;
          const updatedOrder = await trx.updateTable('gulax_store_orders')
            .set({
              payment_verification_status: nextVerStatus,
              payment_reversed_at: new Date(),
              payment_reversed_by: request.user.sub,
              payment_reversal_reason: body.reason,
              updated_at: new Date(),
            })
            .where('tenant_id', '=', tenantId)
            .where('id', '=', id)
            .returningAll()
            .executeTakeFirstOrThrow();

          return {
            order: updatedOrder,
            reversal: {
              payment_id: rev.originalPaymentId,
              reversal_payment_id: rev.reversalPaymentId,
              original_journal_entry_id: rev.originalJournalEntryId,
              reversal_journal_entry_id: rev.reversalJournalEntryId,
              amount: rev.amount,
              invoice_received: rev.received,
              invoice_status: rev.status,
              replayed: false,
            },
          };
        }
      }
    });
  });

  /** A cashier settling a workshop (job-card) invoice: a payment on that invoice, never a new sale. */
  server.post('/invoices/:id/payments', { preHandler: cashiers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = paymentBody.parse(request.body);
    const tenantId = request.user.tenant_id;
    const inv = await withTenant(tenantId, trx => trx.selectFrom('sales_invoices as i')
      .leftJoin('finance_industry_work as w', join => join.onRef('w.id', '=', 'i.industry_work_id').on('w.tenant_id', '=', tenantId))
      .leftJoin('gulax_store_orders as o', join => join.onRef('o.invoice_id', '=', 'i.id').on('o.tenant_id', '=', tenantId))
      .select(['i.id', 'w.industry', 'o.id as order_id']).where('i.tenant_id', '=', tenantId).where('i.id', '=', id).executeTakeFirst());
    if (!inv || (inv.industry !== 'automotive' && !inv.order_id)) throw new HttpError(404, 'Gulax invoice not found');
    return takePayment(tenantId, request.user as any, id, body);
  });

  /** Available payment channels for marketplace & counter checkout (HuduPay / Petti + configured Hudumika gateways). */
  server.get('/payment-options', { preHandler: cashiers }, async (request) => {
    return listTenantPaymentOptions(request.user.tenant_id);
  });

  /**
   * Generate a live payment link (and/or initiate a HuduPay mobile-money prompt)
   * for a Gulax store order using Hudumika's configured payment systems.
   */
  server.post('/orders/:id/payment-link', { preHandler: cashiers }, async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      channel: z.enum(['hudupay', 'gateway', 'invoice_link']).default('hudupay'),
      gateway_id: z.string().trim().max(50).optional(),
      phone: z.string().trim().max(30).optional(),
      customer_email: z.string().email().max(200).optional(),
      customer_name: z.string().trim().max(200).optional(),
    }).parse(request.body ?? {});
    const tenantId = request.user.tenant_id;

    const baseInfo = await withTenant(tenantId, async (trx) => {
      const order = await trx.selectFrom('gulax_store_orders')
        .selectAll()
        .where('tenant_id', '=', tenantId)
        .where('id', '=', id)
        .executeTakeFirst();
      if (!order) throw new HttpError(404, 'Order not found');
      if (order.status === 'cancelled') throw new HttpError(409, 'Cancelled orders cannot accept payments');

      const totals = await orderTotals(trx, tenantId, [order.invoice_id]);
      const inv = await trx.selectFrom('sales_invoices')
        .select(['id', 'invoice_number', 'currency', 'status', 'received'])
        .where('tenant_id', '=', tenantId)
        .where('id', '=', order.invoice_id)
        .executeTakeFirstOrThrow();
      const t = totals.get(order.invoice_id) ?? { total: 0, received: Number(inv.received || 0), balance: 0 };
      if (t.balance <= 0) throw new HttpError(409, 'This order is already paid in full');
      return { order, inv, total: t.total, received: t.received, balance: t.balance };
    });

    const { order, inv, total, balance } = baseInfo;
    const invoicePaymentLink = `${hudumikaAppBaseUrl()}/pay/invoice/${inv.id}`;

    if (body.channel === 'hudupay') {
      const phone = (body.phone ?? order.customer_phone ?? '').trim();
      const mode = hudupayMode();
      let hudupayRequest: any = await withTenant(tenantId, (trx) =>
        trx.selectFrom('gulax_hudupay_requests' as any)
          .select(['id', 'reference', 'amount', 'currency', 'msisdn', 'status', 'failure_message', 'simulated', 'requested_at'] as any)
          .where('tenant_id', '=', tenantId)
          .where('invoice_id', '=', inv.id)
          .where('status', '=', 'PENDING')
          .orderBy('requested_at', 'desc')
          .executeTakeFirst(),
      ).catch(() => null);
      let warning: string | null = null;

      if (!hudupayRequest && phone && mode !== 'off') {
        try {
          const started = await startInvoiceHuduPay(tenantId, {
            invoiceId: inv.id,
            phone,
            actorId: request.user.sub,
          });
          hudupayRequest = started.request;
        } catch (err) {
          if (err instanceof HuduPayInvoiceError) {
            warning = err.message;
          } else {
            throw err;
          }
        }
      } else if (!phone && !hudupayRequest) {
        warning = 'Share this payment link or add a Tanzanian mobile number to push the HuduPay prompt directly.';
      } else if (mode === 'off') {
        warning = 'HuduPay push is currently off on this server; customers can still view their invoice link.';
      }

      if (hudupayRequest) {
        hudupayRequest = { ...hudupayRequest, amount: Number(hudupayRequest.amount) };
      }

      const link = `${invoicePaymentLink}?method=hudupay&order=${encodeURIComponent(order.order_number)}`;
      return {
        channel: 'hudupay',
        mode,
        payment_link: link,
        invoice_payment_link: invoicePaymentLink,
        checkout_url: null,
        amount: balance,
        total,
        currency: inv.currency,
        invoice_id: inv.id,
        invoice_number: inv.invoice_number,
        order_number: order.order_number,
        hudupay_request: hudupayRequest ?? null,
        warning,
      };
    }

    if (body.channel === 'gateway') {
      const gw = body.gateway_id
        ? await getGatewayConfig(tenantId, body.gateway_id)
        : await getActiveGateway(tenantId);
      if (!gw || !gw.config || !gw.enabled) {
        throw new HttpError(422, body.gateway_id
          ? `Payment gateway "${GATEWAY_NAMES[body.gateway_id] || body.gateway_id}" is not enabled in Hudumika Settings.`
          : 'No active payment gateway configured in Hudumika Settings.');
      }

      if (CHECKOUT_SUPPORTED.has(gw.id)) {
        const email = body.customer_email || order.customer_email || request.user.email || 'billing@hudumika.com';
        const customerName = body.customer_name || order.customer_name || undefined;
        try {
          const session = await withTenant(tenantId, (trx) =>
            createGatewayCheckoutLink(trx, {
              tenantId,
              invoiceId: inv.id,
              gatewayId: gw.id,
              customerEmail: email,
              customerName,
              actorId: request.user.sub,
              actorName: request.user.name || request.user.email,
              redirectUrl: `${invoicePaymentLink}?status=complete`,
            }),
          );
          return {
            channel: 'gateway',
            gateway: session.gateway,
            gateway_name: session.gateway_name,
            sandbox: session.sandbox,
            online_checkout: true,
            payment_link: session.checkout_url,
            checkout_url: session.checkout_url,
            invoice_payment_link: invoicePaymentLink,
            tx_ref: session.tx_ref,
            amount: session.amount,
            total,
            currency: session.currency,
            invoice_id: inv.id,
            invoice_number: inv.invoice_number,
            order_number: order.order_number,
          };
        } catch (err) {
          if (err instanceof GatewayCheckoutError) {
            return reply.status(err.statusCode).send({ error: err.message });
          }
          throw err;
        }
      }

      const gatewayName = GATEWAY_NAMES[gw.id] || gw.id;
      const fallbackLink = `${invoicePaymentLink}?gateway=${encodeURIComponent(gw.id)}&order=${encodeURIComponent(order.order_number)}`;
      return {
        channel: 'gateway',
        gateway: gw.id,
        gateway_name: gatewayName,
        sandbox: gw.sandbox,
        online_checkout: false,
        payment_link: fallbackLink,
        checkout_url: null,
        invoice_payment_link: invoicePaymentLink,
        amount: balance,
        total,
        currency: inv.currency,
        invoice_id: inv.id,
        invoice_number: inv.invoice_number,
        order_number: order.order_number,
      };
    }

    return {
      channel: 'invoice_link',
      payment_link: invoicePaymentLink,
      invoice_payment_link: invoicePaymentLink,
      checkout_url: null,
      amount: balance,
      total,
      currency: inv.currency,
      invoice_id: inv.id,
      invoice_number: inv.invoice_number,
      order_number: order.order_number,
    };
  });

  /**
   * Reconcile pending HuduPay / gateway checkouts for a store order, settle its
   * reserved stock automatically if the FinOps invoice is now paid, and return live state.
   */
  server.get('/orders/:id/payment-status', { preHandler: cashiers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = request.user.tenant_id;

    const initial = await withTenant(tenantId, (trx) =>
      trx.selectFrom('gulax_store_orders')
        .select(['id', 'invoice_id'])
        .where('tenant_id', '=', tenantId)
        .where('id', '=', id)
        .executeTakeFirst(),
    );
    if (!initial) throw new HttpError(404, 'Order not found');

    await reconcileInvoiceHuduPay(tenantId, initial.invoice_id);

    return withTenant(tenantId, async (trx) => {
      let order = await trx.selectFrom('gulax_store_orders')
        .selectAll()
        .where('tenant_id', '=', tenantId)
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirstOrThrow();

      const inv = await trx.selectFrom('sales_invoices')
        .select(['id', 'invoice_number', 'currency', 'status', 'received'])
        .where('tenant_id', '=', tenantId)
        .where('id', '=', order.invoice_id)
        .executeTakeFirstOrThrow();
      const totals = (await orderTotals(trx, tenantId, [order.invoice_id])).get(order.invoice_id)
        ?? { total: 0, received: Number(inv.received || 0), balance: 0 };

      if (totals.total > 0 && totals.balance <= 0 && order.status !== 'cancelled' && order.payment_verification_status === 'unverified') {
        await issueOrderStock(trx, tenantId, order, request.user.sub);
        order = await trx.updateTable('gulax_store_orders')
          .set({
            payment_verification_status: 'verified',
            payment_verified_at: new Date(),
            payment_verified_by: request.user.sub,
            status: order.status === 'pending' ? 'confirmed' : order.status,
            updated_at: new Date(),
          })
          .where('tenant_id', '=', tenantId)
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirstOrThrow();
      }

      const [hpRequests, checkoutSessions] = await Promise.all([
        trx.selectFrom('gulax_hudupay_requests' as any)
          .select(['id', 'reference', 'amount', 'currency', 'msisdn', 'status', 'failure_message', 'simulated', 'payment_id', 'requested_at', 'settled_at'] as any)
          .where('tenant_id', '=', tenantId)
          .where('invoice_id', '=', order.invoice_id)
          .orderBy('requested_at', 'desc')
          .limit(10)
          .execute()
          .catch(() => []),
        trx.selectFrom('gateway_checkout_sessions')
          .select(['id', 'gateway', 'tx_ref', 'amount', 'currency', 'status', 'created_at', 'settled_at'])
          .where('tenant_id', '=', tenantId)
          .where('invoice_id', '=', order.invoice_id)
          .orderBy('created_at', 'desc')
          .limit(10)
          .execute()
          .catch(() => []),
      ]);

      return {
        order_id: order.id,
        order_number: order.order_number,
        status: order.status,
        payment_verification_status: order.payment_verification_status,
        invoice_id: inv.id,
        invoice_number: inv.invoice_number,
        invoice_status: inv.status,
        currency: inv.currency,
        total: totals.total,
        received: totals.received,
        balance: totals.balance,
        paid: totals.total > 0 && totals.balance <= 0,
        payment_link: `${hudumikaAppBaseUrl()}/pay/invoice/${inv.id}`,
        hudupay: {
          mode: hudupayMode(),
          requests: (hpRequests as any[]).map((r) => ({ ...r, amount: Number(r.amount) })),
        },
        checkout_sessions: (checkoutSessions as any[]).map((s) => ({ ...s, amount: Number(s.amount) })),
      };
    });
  });

  /** What the till needs before a sale: the sales tax every order line gets, so the screen shows the same total the invoice will. */
  server.get('/pos-config', async (request) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const tax = await defaultTaxCode(trx, tenantId, 'SALES');
      return { tax: tax ? { name: tax.name, rate: Number(tax.rate) } : null };
    });
  });

  // ── Overview ───────────────────────────────────────────────────────────

  server.get('/stats', async (request) => {
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async trx => {
      const products = await storeProducts(trx, tenantId).execute();
      const orders = await trx.selectFrom('gulax_store_orders').select(['id', 'status', 'invoice_id', 'created_at']).where('tenant_id', '=', tenantId).execute();
      const totals = await orderTotals(trx, tenantId, orders.filter(o => o.status !== 'cancelled').map(o => o.invoice_id));
      const live = [...totals.values()];
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      const monthNonCancelled = orders.filter(o => o.status !== 'cancelled' && new Date(o.created_at as any) >= monthStart);
      const monthRevenue = monthNonCancelled.reduce((s, o) => s + (totals.get(o.invoice_id)?.total ?? 0), 0);
      return {
        totalProducts: products.length,
        activeProducts: products.filter(p => p.status === 'active').length,
        lowStock: products.filter(p => p.track_inventory && Number(p.stock_on_hand) > 0 && Number(p.stock_on_hand) <= Number(p.low_stock_threshold)).length,
        outOfStock: products.filter(p => p.track_inventory && Number(p.stock_on_hand) <= 0).length,
        totalOrders: orders.length,
        pendingOrders: orders.filter(o => ['pending', 'confirmed', 'processing'].includes(o.status)).length,
        monthOrders: monthNonCancelled.length,
        monthRevenue: Math.round(monthRevenue * 100) / 100,
        revenue: Math.round(live.reduce((s, t) => s + t.total, 0) * 100) / 100,
        received: Math.round(live.reduce((s, t) => s + t.received, 0) * 100) / 100,
        stockValue: Math.round(products.reduce((s, p) => s + Math.max(0, Number(p.stock_on_hand)) * Number(p.purchase_price), 0) * 100) / 100,
      };
    });
  });
}
