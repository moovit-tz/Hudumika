import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { requireEntitlement, tenantHasEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';
import { InvalidMovement } from '../services/inventory.service.js';
import { HttpError } from '../services/gulax-store-orders.service.js';
import { assertCapability } from '../services/gulax-capability.service.js';
import * as mkt from '../services/gulax-marketplace.service.js';

/**
 * The shared marketplace, /v1/gulax/marketplace (migration 1045). Rules and bookkeeping are in
 * services/gulax-marketplace.service.ts. Payment is confirmed or rejected on the seller's store
 * order: POST /v1/gulax/store/orders/:seller_order_id/verify-payment.
 */

const uuid = z.string().uuid();
const idOf = (r: FastifyRequest) => z.object({ id: uuid }).parse(r.params).id;
const page = { page: z.coerce.number().int().min(1).max(1e5).default(1), page_size: z.coerce.number().int().min(1).max(100).default(24) };
const requestKey = z.string().trim().min(8).max(100);
const text = (max: number) => z.string().trim().min(1).max(max);
const reason = z.object({ reason: z.string().trim().min(3).max(500) });
const qty = z.number().positive().max(1e6);
const T = (r: FastifyRequest) => r.user.tenant_id;

// A customer, a technician or a lender can't commit the workspace's money.
const MANAGE = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE'] as const;
const BUY = [...MANAGE, 'OFFICER', 'SENIOR', 'INDEPENDENT_FUNDI'] as const;
const RECEIVE = [...BUY, 'JUNIOR', 'TECHNICIAN'] as const;
const managers = requireRole(...MANAGE);
const buyers = requireRole(...BUY);
const receivers = requireRole(...RECEIVE);
const sellers = requireRole(...MANAGE, 'SELLER');
const staff = requireRole(...RECEIVE, 'SELLER', 'SALES');

const cartItems = z.array(z.object({ listing_id: uuid, quantity: qty, expected_unit_price: z.number().min(0).optional() })).min(1).max(50);
const fulfilments = z.array(z.object({ seller_tenant_id: uuid, mode: z.enum(mkt.DELIVERY_MODES), dest_office_id: uuid.optional(), address: text(500).optional() })).max(20);
const recipient = { recipient_name: text(200), recipient_phone: z.string().trim().min(6).max(40) };
const payment = { payment_method: z.enum(mkt.PAYMENT_METHODS), payment_reference: text(120).optional() };

/** Which sellers in this cart can use Tuma. Read before the order's transaction: the check opens its own. */
async function tumaSellers(tenantId: string, listingIds: string[]) {
  const ids = await withTenant(tenantId, async trx => (await sql<{ s: string }>`select distinct seller_tenant_id as s from gulax_marketplace_listings
    where id = any(${listingIds}::uuid[])`.execute(trx)).rows.map(r => r.s));
  const active = new Set<string>();
  for (const s of ids) if (await tenantHasEntitlement(s, 'tuma')) active.add(s);
  return active;
}

export async function gulaxMarketplaceRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));
  server.setErrorHandler((e: any, _request, reply: FastifyReply) => {
    if (e?.name === 'ZodError') return reply.status(400).send({ error: e.issues?.[0]?.message ?? 'Invalid request', details: e.issues?.map((i: any) => ({ field: i.path.join('.'), message: i.message })) });
    if (e instanceof InvalidMovement) return reply.status(409).send({ error: e.message });
    if (typeof e?.statusCode === 'number' && e.statusCode < 500) return reply.status(e.statusCode).send({ error: e.message, ...(e instanceof HttpError ? e.detail : {}) });
    server.log.error(e);
    return reply.status(500).send({ error: 'Something went wrong. Nothing was saved.' });
  });

  // ── Listings ──
  server.get('/listings', { preHandler: staff }, async request => {
    const flag = z.enum(['true', 'false']).optional().transform(v => v === 'true');
    const q = z.object({ search: z.string().trim().max(120).optional(), brand: z.string().trim().max(80).optional(), category: z.string().trim().max(80).optional(),
      industry_key: z.string().trim().max(40).optional(), seller_tenant_id: uuid.optional(), allow_rental: flag, mine: flag, ...page }).parse(request.query);
    return withTenant(T(request), trx => mkt.browse(trx, T(request), q));
  });
  server.get('/listings/:id', { preHandler: staff }, async request => withTenant(T(request), trx => mkt.getListing(trx, T(request), idOf(request))));
  server.post('/listings', { preHandler: sellers }, async (request, reply) => {
    const b = z.object({
      product_id: text(64), visibility: z.enum(['internal_marketplace', 'private']).default('internal_marketplace'), allow_rental: z.boolean().default(false),
      min_order_qty: z.number().int().min(1).max(1000).default(1), lead_time_days: z.number().int().min(0).max(180).default(0),
      delivery_modes: z.array(z.enum(mkt.DELIVERY_MODES)).min(1).default(['collection']), fitting_available: z.boolean().default(false), fitment_tags: z.array(text(80)).max(20).default([]),
      item_condition: z.enum(['new', 'remanufactured', 'used']).default('new'), industry_key: text(40).default('cars'), seller_branch_label: text(120).optional(),
    }).parse(request.body);
    const listing = await withTenant(T(request), trx => mkt.publishListing(trx, T(request), b));
    reply.status(201);
    return { listing };
  });
  server.post('/listings/:id/:action', { preHandler: sellers }, async request => {
    const { id, action } = z.object({ id: uuid, action: z.enum(['pause', 'resume', 'withdraw']) }).parse(request.params);
    return { listing: await withTenant(T(request), trx => mkt.setListingState(trx, T(request), id, action)) };
  });

  // ── Seller settings and trade buyers ──
  const offices = (trx: mkt.Trx, tenantId: string) => trx.selectFrom('tuma_booking_offices').select(['id', 'name', 'address'])
    .where('tenant_id', '=', tenantId).where('is_active', '=', true).orderBy('name').execute();
  server.get('/settings', { preHandler: sellers }, async request => {
    const tuma = await tenantHasEntitlement(T(request), 'tuma');
    return withTenant(T(request), async trx => ({ settings: await mkt.sellerSettings(trx, T(request)), tuma_active: tuma, tuma_offices: tuma ? await offices(trx, T(request)) : [] }));
  });
  server.put('/settings', { preHandler: managers }, async request => {
    const fee = z.number().min(0).max(1e9);
    const b = z.object({
      collection_enabled: z.boolean(), collection_address: text(500).nullable(), seller_delivery_enabled: z.boolean(), seller_delivery_fee: fee, tuma_enabled: z.boolean(), tuma_delivery_fee: fee,
      tuma_origin_office_id: uuid.nullable(), allow_pay_on_delivery: z.boolean(), payment_instructions: text(1000).nullable(), contact_name: text(200).nullable(), contact_phone: text(40).nullable(),
    }).partial().parse(request.body);
    const tenantId = T(request);
    const tuma = await tenantHasEntitlement(tenantId, 'tuma');
    return withTenant(tenantId, async trx => {
      await assertCapability(trx, tenantId, 'can_sell_marketplace');
      const next = { ...await mkt.sellerSettings(trx, tenantId), ...b };
      if (next.tuma_enabled) {
        if (!tuma) throw new HttpError(409, 'Tuma is not active in your workspace');
        if (!next.tuma_origin_office_id || !next.contact_phone) throw new HttpError(400, 'Tuma delivery needs your sending office and a contact phone');
      }
      if (next.tuma_origin_office_id && !(await offices(trx, tenantId)).some(o => o.id === next.tuma_origin_office_id)) throw new HttpError(404, 'Choose one of your own active Tuma offices');
      const v = { ...next, updated_by: request.user.sub, updated_at: new Date() };
      await trx.insertInto('gulax_marketplace_seller_settings' as any).values({ seller_tenant_id: tenantId, ...v } as any)
        .onConflict(oc => oc.column('seller_tenant_id' as any).doUpdateSet(v as any)).execute();
      return { settings: await mkt.sellerSettings(trx, tenantId) };
    });
  });
  server.get('/buyers', { preHandler: sellers }, async request => withTenant(T(request), async trx => ({
    buyers: (await sql<any>`select buyer_tenant_id, buyer_name, customer_id, trade_status, trade_note, trade_decided_at, created_at from gulax_marketplace_buyers
      where seller_tenant_id = ${T(request)}::uuid order by (trade_status = 'requested') desc, created_at desc limit 200`.execute(trx)).rows,
  })));
  server.post('/buyers/:id/trade', { preHandler: managers }, async request => {
    const b = z.object({ decision: z.enum(['approved', 'declined']), note: text(500).optional() }).parse(request.body);
    return withTenant(T(request), async trx => {
      const row = (await sql<any>`update gulax_marketplace_buyers set trade_status = ${b.decision}, trade_note = coalesce(${b.note ?? null}::text, trade_note),
        trade_decided_by = ${request.user.sub}::uuid, trade_decided_at = now(), updated_at = now()
        where seller_tenant_id = ${T(request)}::uuid and buyer_tenant_id = ${idOf(request)}::uuid returning buyer_tenant_id, buyer_name, trade_status, trade_note`.execute(trx)).rows[0];
      if (!row) throw new HttpError(404, 'This workspace has not bought from you or asked for trade prices');
      return { buyer: row };
    });
  });
  server.post('/sellers/:id/trade-request', { preHandler: buyers }, async request => {
    const b = z.object({ note: text(500).optional() }).parse(request.body ?? {});
    return withTenant(T(request), trx => mkt.requestTradePrices(trx, T(request), idOf(request), b.note));
  });

  // ── Cart and orders ──
  server.post('/cart', { preHandler: staff }, async request => {
    const b = z.object({ items: cartItems, fulfilments: fulfilments.default([]) }).parse(request.body);
    const tuma = await tumaSellers(T(request), b.items.map(i => i.listing_id));
    return withTenant(T(request), async trx => {
      await assertCapability(trx, T(request), 'can_buy_marketplace');
      const groups = await mkt.priceCart(trx, T(request), b.items, b.fulfilments, tuma);
      return { groups, ready: groups.every(g => g.fulfilment && !g.problems.length) };
    });
  });
  server.post('/orders', { preHandler: buyers }, async (request, reply) => {
    const b = z.object({ request_key: requestKey, items: cartItems.refine(v => v.every(i => i.expected_unit_price !== undefined), 'Send the price shown for every item'),
      fulfilments, ...recipient, ...payment, job_card_id: uuid.optional(), notes: text(1000).optional() }).parse(request.body);
    const tuma = await tumaSellers(T(request), b.items.map(i => i.listing_id));
    const out = await withTenant(T(request), trx => mkt.placeOrders(trx, T(request), request.user, b, tuma));
    reply.status(out.replayed ? 200 : 201);
    return out;
  });
  server.get('/orders', { preHandler: staff }, async request => {
    const q = z.object({ side: z.enum(['buyer', 'seller']).default('buyer'), status: z.string().max(30).optional(), ...page }).parse(request.query);
    return withTenant(T(request), trx => mkt.listOrders(trx, T(request), q.side, q));
  });
  server.get('/orders/:id', { preHandler: staff }, async request => withTenant(T(request), trx => mkt.getOrder(trx, T(request), idOf(request))));
  server.post('/orders/:id/payment-reference', { preHandler: buyers }, async request => {
    const b = z.object({ payment_reference: text(120) }).parse(request.body);
    return { order: await withTenant(T(request), trx => mkt.submitPayment(trx, T(request), idOf(request), b.payment_reference)) };
  });
  server.post('/orders/:id/confirm', { preHandler: sellers }, async request => ({ order: await withTenant(T(request), trx => mkt.confirmOrder(trx, T(request), idOf(request))) }));
  server.post('/orders/:id/dispatch', { preHandler: sellers }, async request => {
    const tuma = await tenantHasEntitlement(T(request), 'tuma');
    return withTenant(T(request), trx => mkt.dispatchOrder(trx, T(request), request.user, idOf(request), tuma));
  });
  server.post('/orders/:id/receive', { preHandler: receivers }, async (request, reply) => {
    const count = z.number().min(0).max(1e6).default(0);
    const b = z.object({ request_key: requestKey, lines: z.array(z.object({ item_id: uuid, accepted: count, rejected: count, product_id: text(64).optional() })).min(1).max(50),
      location_id: uuid.optional(), note: text(1000).optional() }).parse(request.body);
    const out = await withTenant(T(request), trx => mkt.receiveOrder(trx, T(request), request.user, idOf(request), b));
    reply.status(out.replayed ? 200 : 201);
    return out;
  });
  server.post('/orders/:id/issue-to-job', { preHandler: receivers }, async request => {
    const b = z.object({ job_card_id: uuid.optional() }).parse(request.body ?? {});
    return withTenant(T(request), trx => mkt.issueOrderToJob(trx, T(request), request.user, idOf(request), b.job_card_id));
  });
  server.post('/orders/:id/cancel', { preHandler: staff }, async request => {
    const b = reason.parse(request.body);
    return withTenant(T(request), async trx => {
      // Buying staff cancel what they buy; only managers cancel a sale, as in the store.
      const { side } = await mkt.getOrder(trx, T(request), idOf(request));
      if (!(side === 'buyer' ? BUY : MANAGE as readonly string[]).includes(String(request.user.role) as any)) throw new HttpError(403, 'Only a manager can cancel this order');
      return mkt.cancelOrder(trx, T(request), request.user, idOf(request), b.reason);
    });
  });
  server.post('/orders/:id/return', { preHandler: buyers }, async request => {
    const b = reason.parse(request.body);
    return { order: await withTenant(T(request), trx => mkt.requestReturn(trx, T(request), idOf(request), b.reason)) };
  });
  server.post('/orders/:id/accept-refused', { preHandler: managers }, async request => withTenant(T(request), trx => mkt.acceptRefused(trx, T(request), request.user, idOf(request))));
  server.post('/orders/:id/accept-return', { preHandler: managers }, async request => withTenant(T(request), trx => mkt.acceptReturn(trx, T(request), request.user, idOf(request))));

  // Refunds: the seller records what they paid back, the buyer confirms it arrived.
  server.post('/orders/:id/refund', { preHandler: managers }, async (request, reply) => {
    const b = z.object({ request_key: requestKey, method: z.enum(['bank', 'mpesa', 'tigopesa', 'airtel', 'halotel', 'cash']), reference: text(120).optional() })
      .refine(v => v.method === 'cash' || v.reference, 'Enter the payment reference').parse(request.body);
    const out = await withTenant(T(request), trx => mkt.recordRefund(trx, T(request), request.user, idOf(request), b));
    reply.status(out.replayed ? 200 : 201);
    return out;
  });
  const refundIds = (r: FastifyRequest) => z.object({ id: uuid, refundId: uuid }).parse(r.params);
  server.post('/orders/:id/refunds/:refundId/reference', { preHandler: managers }, async request => {
    const { id, refundId } = refundIds(request);
    const b = z.object({ reference: text(120) }).parse(request.body);
    return withTenant(T(request), trx => mkt.correctRefund(trx, T(request), id, refundId, b.reference));
  });
  server.post('/orders/:id/refunds/:refundId/confirm', { preHandler: buyers }, async request => {
    const { id, refundId } = refundIds(request);
    const b = z.object({ received: z.boolean(), note: text(500).optional() }).parse(request.body);
    return withTenant(T(request), trx => mkt.confirmRefund(trx, T(request), request.user, id, refundId, b));
  });

  // ── Quote requests ──
  server.get('/rfqs', { preHandler: staff }, async request => {
    const q = z.object({ side: z.enum(['buyer', 'seller']).default('buyer'), ...page }).parse(request.query);
    return withTenant(T(request), trx => mkt.listRfqs(trx, T(request), q.side, q));
  });
  server.get('/rfqs/:id', { preHandler: staff }, async request => ({ rfq: await withTenant(T(request), trx => mkt.getRfq(trx, T(request), idOf(request))) }));
  server.post('/rfqs', { preHandler: buyers }, async (request, reply) => {
    const b = z.object({ items: z.array(z.object({ listing_id: uuid, quantity: qty, note: text(300).optional() })).min(1).max(30), delivery_mode: z.enum(mkt.DELIVERY_MODES).default('collection'),
      dest_office_id: uuid.optional(), address: text(500).optional(), ...recipient, job_card_id: uuid.optional(), notes: text(1000).optional() }).parse(request.body);
    const tuma = await tumaSellers(T(request), b.items.map(i => i.listing_id));
    const rfq = await withTenant(T(request), trx => mkt.createRfq(trx, T(request), request.user, b, tuma));
    reply.status(201);
    return { rfq };
  });
  server.post('/rfqs/:id/quote', { preHandler: sellers }, async request => {
    const b = z.object({ prices: z.array(z.object({ listing_id: uuid, unit_price: z.number().positive().max(1e12) })).min(1).max(30), delivery_fee: z.number().min(0).max(1e9).default(0),
      valid_days: z.number().int().min(1).max(90).default(7), notes: text(1000).optional() }).parse(request.body);
    return { rfq: await withTenant(T(request), trx => mkt.quoteRfq(trx, T(request), idOf(request), b)) };
  });
  server.post('/rfqs/:id/answer', { preHandler: staff }, async request => {
    const b = z.object({ action: z.enum(['counter', 'reject']), notes: text(1000).optional() }).parse(request.body);
    return { rfq: await withTenant(T(request), trx => mkt.answerRfq(trx, T(request), idOf(request), b)) };
  });
  server.post('/rfqs/:id/accept', { preHandler: buyers }, async (request, reply) => {
    const b = z.object({ revision: z.number().int().min(1), ...payment }).parse(request.body);
    const ids = await withTenant(T(request), async trx => ((await mkt.getRfq(trx, T(request), idOf(request))).items as any[]).map(i => i.listing_id as string));
    const tuma = await tumaSellers(T(request), ids);
    const out = await withTenant(T(request), trx => mkt.acceptRfq(trx, T(request), request.user, idOf(request), b, tuma));
    reply.status(out.replayed ? 200 : 201);
    return out;
  });
}
