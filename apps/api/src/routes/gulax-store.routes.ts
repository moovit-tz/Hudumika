import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { industryParam, productInIndustry } from '../lib/gulax-units.js';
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
  HttpError, MARKETPLACE_SOURCE, storeOrderBody, createStoreOrder, cancelStoreOrder, orderTotals,
  issueOrderStock, releaseOrderReservations, defaultLocation, assertLocation, inventoryItemFor,
} from '../services/gulax-store-orders.service.js';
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

const STORE_CHANNEL = 'gulax_store';
/** The same catalogue serves the online store and the workshop's parts room; a product can be in both. */
const PARTS_CHANNEL = 'gulax_parts';
const channelQuery = z.object({ channel: z.enum([STORE_CHANNEL, PARTS_CHANNEL]).default(STORE_CHANNEL) });
const inChannel = (channel: string) => sql<boolean>`coalesce(p.channels, '[]'::jsonb) @> ${JSON.stringify([channel])}::jsonb`;
const uuid = z.string().uuid();
const productId = z.string().trim().min(1).max(64);
const ORDER_STATUSES = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'] as const;
const managers = requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE');
const catalogManagers = requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SELLER');
const cashiers = requireRole('SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SELLER', 'SALES', 'OFFICER', 'SENIOR', 'JUNIOR');

type Trx = Transaction<Database>;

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

  server.post('/categories', { preHandler: catalogManagers }, async (request, reply) => {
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

  server.patch('/categories/:id', { preHandler: catalogManagers }, async (request) => {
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

  server.delete('/categories/:id', { preHandler: catalogManagers }, async (request) => {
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
      search: z.string().trim().max(200).optional(), low_stock: z.coerce.boolean().optional(), industry: industryParam.optional(),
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
      if (q.industry) query = query.where(productInIndustry(tenantId, q.industry));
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

  server.post('/products', { preHandler: catalogManagers }, async (request, reply) => {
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

  server.patch('/products/:id', { preHandler: catalogManagers }, async (request) => {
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
  server.delete('/products/:id', { preHandler: catalogManagers }, async (request) => {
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
  server.post('/products/:id/stock', { preHandler: catalogManagers }, async (request, reply) => {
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
    const body = storeOrderBody.parse(request.body);
    const { replayed, ...out } = await withTenant(request.user.tenant_id, trx => createStoreOrder(trx, request.user.tenant_id, request.user, body));
    if (replayed) return { ...out, replayed };
    reply.status(201);
    return out;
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
      // Delivery and cancelling of a marketplace order involve the buyer's workspace too.
      if (order.source === MARKETPLACE_SOURCE && body.status && ['shipped', 'delivered', 'cancelled'].includes(body.status)) {
        throw new HttpError(409, 'This is a marketplace order: send, deliver or cancel it from Marketplace orders');
      }
      if (order.status === 'delivered') {
        if (body.status === 'delivered' || !body.status) {
          return { ...order, replayed: true };
        }
        throw new HttpError(409, 'Delivered orders cannot transition backwards; use returns or refund');
      }
      if (body.status === 'cancelled') {
        if (!['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE'].includes(String(request.user.role))) throw new HttpError(403, 'Only a manager can cancel a sale');
        await cancelStoreOrder(trx, tenantId, order, request.user.sub, body.reason);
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
