import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql, type Transaction } from 'kysely';
import { withTenant, type Database } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { InventoryService, InvalidMovement } from '../services/inventory.service.js';
import { provenanceStatus, PROVENANCE_LABEL, type Evidence } from '../lib/gereji-provenance.js';

/**
 * Gulax recalls, provenance and branch transfers (migration 964), under /v1/gereji.
 *
 *   /stock-transfers  dispatch moves stock into a transit location (not pickable, so nothing can be
 *                     sold from it); receive moves it on to the destination.
 *   /provenance       append-only evidence per item/batch; the status is derived, never typed.
 *   /recalls          opening a recall places a hold on each batch, so every issue path (counter,
 *                     marketplace, POS, workshop) refuses it. The accounting walks the stock
 *                     movements of those batches: what's on shelves, in quarantine, in transit;
 *                     what was sold to identified buyers or anonymously at which counter; what was
 *                     fitted to which vehicle; what came back. Received = on hand + gone out − came
 *                     back, so every unit is accounted for or the gap is shown.
 */

type Trx = Transaction<Database>;
const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const isManager = (r: FastifyRequest) => MANAGE.includes(String(r.user.role));
const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
const q3 = (n: number) => Math.round(n * 1000) / 1000;

/** A non-pickable location of the given type in a warehouse, created on first use. */
async function specialLocation(trx: Trx, tenantId: string, warehouseId: string, type: 'transit' | 'quarantine', label: string) {
  const code = `${type === 'transit' ? 'TRANSIT' : 'QUARANTINE'}`;
  const found = await trx.selectFrom('inventory_locations').select('id').where('tenant_id', '=', tenantId).where('warehouse_id', '=', warehouseId)
    .where('code', '=', code).executeTakeFirst();
  if (found) return found.id;
  return (await trx.insertInto('inventory_locations').values({ tenant_id: tenantId, warehouse_id: warehouseId, code, name: label, location_type: type, is_pickable: false })
    .returning('id').executeTakeFirstOrThrow()).id;
}

async function location(trx: Trx, tenantId: string, id: string) {
  const l = await trx.selectFrom('inventory_locations as l').innerJoin('inventory_warehouses as w', 'w.id', 'l.warehouse_id')
    .select(['l.id', 'l.name', 'l.code', 'l.location_type', 'l.is_pickable', 'l.warehouse_id', 'w.name as warehouse_name'])
    .where('l.tenant_id', '=', tenantId).where('w.tenant_id', '=', tenantId).where('l.id', '=', id).executeTakeFirst();
  if (!l) throw new HttpError(404, 'Stock location not found');
  return l;
}

async function nextNumber(trx: Trx, tenantId: string, table: 'gereji_recalls' | 'gereji_stock_transfers', column: 'recall_number' | 'transfer_number', prefix: string) {
  await sql`select pg_advisory_xact_lock(hashtext(${`${table}:${tenantId}`}))`.execute(trx);
  const n = (await sql<{ n: number }>`select coalesce(max(substring(${sql.ref(column)} from ${prefix.length + 2}::int)::int), 0) + 1 as n
    from ${sql.table(table)} where tenant_id = ${tenantId} and ${sql.ref(column)} ~ ${`^${prefix}-[0-9]+$`}`.execute(trx)).rows[0].n;
  return `${prefix}-${String(n).padStart(5, '0')}`;
}

/** Every unit of the recalled batches, by where it is now or where it went. */
export async function recallAccounting(trx: Trx, tenantId: string, itemId: string, batches: string[]) {
  const moves = (await sql<any>`select m.id::text as id, m.movement_type, m.qty_delta::float8 as qty, m.batch_no, m.reason_code, m.reference, m.occurred_at,
      m.from_location_id, m.to_location_id
    from inventory_movements m where m.tenant_id = ${tenantId} and m.item_id = ${itemId} and m.batch_no = any(${batches}::text[]) order by m.occurred_at`.execute(trx)).rows;
  const ids = moves.map((m: any) => m.id);
  const storeLinks = ids.length ? (await sql<any>`select oi.issue_movement_id::text as mid, oi.return_movement_id::text as rid, o.id as order_id, o.order_number, o.source,
      o.customer_id, o.customer_name, o.customer_phone, o.status
    from gereji_store_order_items oi join gereji_store_orders o on o.id = oi.order_id and o.tenant_id = oi.tenant_id
    where oi.tenant_id = ${tenantId} and (oi.issue_movement_id::text = any(${ids}::text[]) or oi.return_movement_id::text = any(${ids}::text[]))`.execute(trx)).rows : [];
  const jobLinks = ids.length ? (await sql<any>`select pi.issue_movement_id::text as mid, pi.return_movement_id::text as rid, pi.job_card_id, w.reference as job_reference,
      v.id as vehicle_id, v.registration, v.make, v.model, coalesce(v.customer_id, w.customer_id) as customer_id, c.name as customer_name, c.phone as customer_phone
    from gereji_job_part_issues pi join finance_job_cards j on j.id = pi.job_card_id and j.tenant_id = pi.tenant_id
    join finance_industry_work w on w.id = pi.work_id and w.tenant_id = pi.tenant_id
    left join finance_vehicle_records v on v.id = j.vehicle_id and v.tenant_id = j.tenant_id
    left join customers c on c.id = coalesce(v.customer_id, w.customer_id) and c.tenant_id = pi.tenant_id
    where pi.tenant_id = ${tenantId} and (pi.issue_movement_id::text = any(${ids}::text[]) or pi.return_movement_id::text = any(${ids}::text[]))`.execute(trx)).rows : [];
  const posRefs = moves.filter((m: any) => m.reason_code === 'POS_SALE' && m.reference).map((m: any) => m.reference);
  const posSales = posRefs.length ? (await sql<any>`select s.id, s.sale_number, s.customer_id, c.name as customer_name, c.phone as customer_phone
    from pos_sales s left join customers c on c.id = s.customer_id and c.tenant_id = s.tenant_id where s.tenant_id = ${tenantId} and s.sale_number = any(${posRefs}::text[])`.execute(trx)).rows : [];
  const locIds = [...new Set(moves.flatMap((m: any) => [m.from_location_id, m.to_location_id]).filter(Boolean))];
  const locs = locIds.length ? (await sql<any>`select l.id, l.name, l.code, l.location_type, l.is_pickable, w.name as warehouse_name from inventory_locations l
    join inventory_warehouses w on w.id = l.warehouse_id where l.tenant_id = ${tenantId} and l.id = any(${locIds}::uuid[])`.execute(trx)).rows : [];
  const locName = new Map(locs.map((l: any) => [l.id, l]));
  const stock = (await sql<any>`select s.location_id, s.batch_no, s.qty_on_hand::float8 as qty from inventory_stock_levels s
    where s.tenant_id = ${tenantId} and s.item_id = ${itemId} and s.batch_no = any(${batches}::text[]) and s.qty_on_hand <> 0`.execute(trx)).rows;
  const transfers = (await sql<any>`select t.id, t.transfer_number, t.batch_no, t.qty::float8 as qty, t.transit_location_id, tl.name as to_name, t.dispatched_at
    from gereji_stock_transfers t join inventory_locations tl on tl.id = t.to_location_id where t.tenant_id = ${tenantId} and t.item_id = ${itemId}
      and t.batch_no = any(${batches}::text[]) and t.status = 'in_transit'`.execute(trx)).rows;

  const byMid = new Map<string, any>(); const byRid = new Map<string, any>();
  for (const l of storeLinks) { if (l.mid) byMid.set(l.mid, { kind: 'store', ...l }); if (l.rid) byRid.set(l.rid, { kind: 'store', ...l }); }
  for (const l of jobLinks) { if (l.mid) byMid.set(l.mid, { kind: 'job', ...l }); if (l.rid) byRid.set(l.rid, { kind: 'job', ...l }); }
  const posBy = new Map(posSales.map((s: any) => [s.sale_number, s]));

  const out = { received: 0, returned_in: 0, adjusted: 0, supplier_returned: 0 };
  const sold: any[] = []; const installed: any[] = []; const otherIssues: any[] = []; const returns: any[] = [];
  for (const m of moves) {
    const qty = Math.abs(Number(m.qty));
    if (m.movement_type === 'receipt') out.received += qty;
    else if (m.movement_type === 'supplier_return') out.supplier_returned += qty;
    else if (m.movement_type === 'adjust' || m.movement_type === 'count_correction') out.adjusted += Number(m.qty);
    else if (m.movement_type === 'return') {
      out.returned_in += qty;
      const link = byRid.get(m.id);
      returns.push({ qty, batch_no: m.batch_no, at: m.occurred_at, from: link?.kind === 'job' ? `Vehicle ${link.registration}` : link?.kind === 'store' ? `Order ${link.order_number}` : (m.reference ?? 'Return'), movement_id: m.id });
    } else if (m.movement_type === 'issue') {
      const link = byMid.get(m.id);
      const at = locName.get(m.from_location_id);
      const counter = at ? `${at.warehouse_name} · ${at.name}` : null;
      if (link?.kind === 'job') installed.push({ qty, batch_no: m.batch_no, at: m.occurred_at, job_card_id: link.job_card_id, job_reference: link.job_reference,
        vehicle_id: link.vehicle_id, registration: link.registration, vehicle: [link.make, link.model].filter(Boolean).join(' '), customer_id: link.customer_id,
        customer_name: link.customer_name, customer_phone: link.customer_phone, movement_id: m.id })
      else if (link?.kind === 'store') sold.push({ qty, batch_no: m.batch_no, at: m.occurred_at, channel: link.source === 'marketplace' ? 'marketplace' : 'counter', counter,
        document: link.order_number, target_type: 'store_order', target_id: link.order_id, customer_id: link.customer_id,
        buyer: link.customer_id ? link.customer_name : null, phone: link.customer_phone, anonymous: !link.customer_id && !link.customer_phone, movement_id: m.id });
      else if (m.reason_code === 'POS_SALE') {
        const s = posBy.get(m.reference);
        sold.push({ qty, batch_no: m.batch_no, at: m.occurred_at, channel: 'pos', counter, document: m.reference, target_type: 'pos_sale', target_id: s?.id ?? null,
          customer_id: s?.customer_id ?? null, buyer: s?.customer_name ?? null, phone: s?.customer_phone ?? null, anonymous: !s?.customer_id, movement_id: m.id });
      } else otherIssues.push({ qty, batch_no: m.batch_no, at: m.occurred_at, reference: m.reference, reason: m.reason_code, location: counter, movement_id: m.id });
    }
  }
  const where: any[] = stock.map((s: any) => {
    const l = locName.get(s.location_id) ?? null;
    return { location_id: s.location_id, batch_no: s.batch_no, qty: Number(s.qty), name: l ? `${l.warehouse_name} · ${l.name}` : 'Unknown location',
      state: l?.location_type === 'transit' ? 'in_transit' : l?.location_type === 'quarantine' ? 'quarantined' : 'on_shelf' };
  });
  // Locations not yet loaded (stock that never moved through a movement we fetched won't exist, but be safe).
  for (const w of where) if (w.name === 'Unknown location') {
    const l = (await sql<any>`select l.name, l.location_type, w.name as warehouse_name from inventory_locations l join inventory_warehouses w on w.id = l.warehouse_id where l.id = ${w.location_id}`.execute(trx)).rows[0];
    if (l) { w.name = `${l.warehouse_name} · ${l.name}`; w.state = l.location_type === 'transit' ? 'in_transit' : l.location_type === 'quarantine' ? 'quarantined' : 'on_shelf'; }
  }
  for (const w of where) if (w.state === 'in_transit') {
    const t = transfers.find((x: any) => x.transit_location_id === w.location_id && x.batch_no === w.batch_no);
    if (t) { w.transfer_number = t.transfer_number; w.transfer_id = t.id; w.destination = t.to_name; }
  }
  const sum = (a: any[]) => q3(a.reduce((s, x) => s + Number(x.qty), 0));
  const onShelf = sum(where.filter(w => w.state === 'on_shelf')), inTransit = sum(where.filter(w => w.state === 'in_transit')), quarantined = sum(where.filter(w => w.state === 'quarantined'));
  const soldQty = sum(sold), installedQty = sum(installed), otherQty = sum(otherIssues);
  const accountedFor = q3(onShelf + inTransit + quarantined + soldQty + installedQty + otherQty + out.supplier_returned);
  const shouldBe = q3(out.received + out.returned_in + out.adjusted);
  return {
    totals: { received: q3(out.received), returned_in: q3(out.returned_in), adjusted: q3(out.adjusted), on_shelf: onShelf, in_transit: inTransit, quarantined,
      sold: soldQty, sold_identified: sum(sold.filter(s => !s.anonymous)), sold_anonymous: sum(sold.filter(s => s.anonymous)), installed: installedQty,
      other_issues: otherQty, supplier_returned: q3(out.supplier_returned), accounted_for: accountedFor, unaccounted: q3(shouldBe - accountedFor) },
    where, sold, installed, other_issues: otherIssues, returns,
  };
}

export async function gerejiRecallRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gereji'));
  server.setErrorHandler((error: any, _req, reply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: error.issues?.[0]?.message ?? 'Validation failed' });
    if (error instanceof InvalidMovement) return reply.status(409).send({ error: error.message });
    if (error?.code === '23505') return reply.status(409).send({ error: 'Already recorded' });
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) server.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to process the request.' });
  });

  // ── Stock lookups for the recall and transfer screens ──────────────────────
  server.get('/stock/locations', async (request) => {
    const tenantId = T(request);
    return withTenant(tenantId, async trx => ({
      locations: (await sql<any>`select l.id, l.name, l.code, l.location_type, l.is_pickable, w.id as warehouse_id, w.name as warehouse_name
        from inventory_locations l join inventory_warehouses w on w.id = l.warehouse_id and w.tenant_id = l.tenant_id
        where l.tenant_id = ${tenantId} and w.active order by w.name, l.name`.execute(trx)).rows,
    }));
  });

  server.get('/stock/items', async (request) => {
    const q = z.object({ search: z.string().trim().max(100).optional() }).parse(request.query);
    const tenantId = T(request);
    const like = q.search ? `%${q.search.replace(/[%_\\]/g, m => '\\' + m)}%` : null;
    return withTenant(tenantId, async trx => ({
      items: (await sql<any>`select i.id, i.name, i.sku, i.is_batch_tracked, i.base_uom, coalesce(sum(s.qty_on_hand), 0)::float8 as on_hand
        from inventory_items i left join inventory_stock_levels s on s.item_id = i.id and s.tenant_id = i.tenant_id
        where i.tenant_id = ${tenantId} and (${like}::text is null or i.name ilike ${like} or i.sku ilike ${like})
        group by i.id order by i.name limit 300`.execute(trx)).rows,
    }));
  });

  // Every batch of an item: where it is, when it expires, whether it's held, and its provenance.
  server.get('/stock/batches', async (request) => {
    const q = z.object({ item_id: uuid }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const levels = (await sql<any>`select s.batch_no, s.expiry_date, s.qty_on_hand::float8 as qty, l.id as location_id, l.name as location_name, l.location_type, w.name as warehouse_name
        from inventory_stock_levels s join inventory_locations l on l.id = s.location_id join inventory_warehouses w on w.id = l.warehouse_id
        where s.tenant_id = ${tenantId} and s.item_id = ${q.item_id} and s.qty_on_hand <> 0 order by s.batch_no, w.name`.execute(trx)).rows;
      const known = (await sql<any>`select distinct batch_no from inventory_movements where tenant_id = ${tenantId} and item_id = ${q.item_id}`.execute(trx)).rows.map((r: any) => r.batch_no);
      const holds = await trx.selectFrom('inventory_batch_holds').select(['batch_no', 'reason']).where('tenant_id', '=', tenantId).where('item_id', '=', q.item_id).where('status', '=', 'active').execute();
      const ev = await trx.selectFrom('gereji_provenance_evidence').selectAll().where('tenant_id', '=', tenantId).where('item_id', '=', q.item_id).execute();
      return {
        batches: [...new Set([...known, ...levels.map((l: any) => l.batch_no)])].map(bn => {
          const st = provenanceStatus(ev.filter(e => e.batch_no === bn).map(e => ({ ...e, checked_on: String(e.checked_on).slice(0, 10) })) as Evidence[]);
          return { batch_no: bn, hold: holds.find(h => h.batch_no === bn)?.reason ?? null, provenance: { status: st.status, label: PROVENANCE_LABEL[st.status], because: st.because },
            locations: levels.filter((l: any) => l.batch_no === bn) };
        }),
      };
    });
  });

  // ── Branch transfers with a transit leg ─────────────────────────────────────
  server.get('/stock-transfers', async (request) => {
    const q = z.object({ status: z.enum(['in_transit', 'received', 'returned']).optional() }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => ({
      transfers: (await sql<any>`select t.id, t.transfer_number, t.batch_no, t.qty::float8 as qty, t.status, t.dispatched_at, t.received_at, t.return_reason, i.name as item_name, i.sku,
          fl.name as from_name, tl.name as to_name
        from gereji_stock_transfers t join inventory_items i on i.id = t.item_id join inventory_locations fl on fl.id = t.from_location_id join inventory_locations tl on tl.id = t.to_location_id
        where t.tenant_id = ${tenantId} and (${q.status ?? null}::text is null or t.status = ${q.status ?? null}) order by t.dispatched_at desc limit 300`.execute(trx)).rows,
    }));
  });

  server.post('/stock-transfers', async (request, reply) => {
    const b = z.object({ item_id: uuid, batch_no: z.string().trim().max(100).optional(), qty: z.number().positive().max(1e7), from_location_id: uuid, to_location_id: uuid,
      request_key: z.string().uuid() }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const again = await trx.selectFrom('gereji_stock_transfers').select(['id', 'transfer_number']).where('tenant_id', '=', tenantId).where('request_key', '=', b.request_key).executeTakeFirst();
      if (again) return { ...again, replayed: true };
      if (b.from_location_id === b.to_location_id) throw new HttpError(400, 'Choose a different destination');
      const from = await location(trx, tenantId, b.from_location_id), to = await location(trx, tenantId, b.to_location_id);
      const item = await trx.selectFrom('inventory_items').select(['id', 'base_uom', 'is_batch_tracked']).where('tenant_id', '=', tenantId).where('id', '=', b.item_id).executeTakeFirst();
      if (!item) throw new HttpError(404, 'Item not found');
      if (item.is_batch_tracked && !b.batch_no) throw new HttpError(400, 'Say which batch is being sent');
      const transit = await specialLocation(trx, tenantId, to.warehouse_id, 'transit', `In transit to ${to.warehouse_name}`);
      const number = await nextNumber(trx, tenantId, 'gereji_stock_transfers', 'transfer_number', 'TR');
      const m = await InventoryService.recordMovement(trx, tenantId, { actorId: request.user.sub, movementType: 'transfer', itemId: item.id, fromLocationId: from.id,
        toLocationId: transit, enteredQty: b.qty, enteredUom: item.base_uom, batchNo: b.batch_no ?? null, reasonCode: 'BRANCH_TRANSFER', reference: number });
      const t = await trx.insertInto('gereji_stock_transfers').values({ tenant_id: tenantId, transfer_number: number, item_id: item.id, batch_no: b.batch_no ?? '', qty: b.qty,
        from_location_id: from.id, to_location_id: to.id, transit_location_id: transit, dispatch_movement_id: String(m.id), dispatched_by: request.user.sub, request_key: b.request_key })
        .returning(['id', 'transfer_number']).executeTakeFirstOrThrow();
      return { ...t, replayed: false };
    });
    reply.status(out.replayed ? 200 : 201);
    return out;
  });

  server.post('/stock-transfers/:id/receive', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const t = await trx.selectFrom('gereji_stock_transfers').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!t) throw new HttpError(404, 'Transfer not found');
      if (t.status === 'received') return { status: 'received', replayed: true };
      if (t.status === 'returned') throw new HttpError(409, 'This transfer was called back to the sending branch');
      const item = await trx.selectFrom('inventory_items').select(['base_uom']).where('tenant_id', '=', tenantId).where('id', '=', t.item_id).executeTakeFirstOrThrow();
      const m = await InventoryService.recordMovement(trx, tenantId, { actorId: request.user.sub, movementType: 'transfer', itemId: t.item_id, fromLocationId: t.transit_location_id,
        toLocationId: t.to_location_id, enteredQty: Number(t.qty), enteredUom: item.base_uom, batchNo: t.batch_no || null, reasonCode: 'BRANCH_TRANSFER', reference: t.transfer_number });
      await trx.updateTable('gereji_stock_transfers').set({ status: 'received', receive_movement_id: String(m.id), received_by: request.user.sub, received_at: new Date() })
        .where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      return { status: 'received', replayed: false };
    });
  });

  /** Call back a transfer still in transit: the stock returns to the sending branch. */
  server.post('/stock-transfers/:id/return', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const t = await trx.selectFrom('gereji_stock_transfers').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!t) throw new HttpError(404, 'Transfer not found');
      if (t.status === 'returned') return { status: 'returned', replayed: true };
      if (t.status !== 'in_transit') throw new HttpError(409, 'It has already been received; send it back as a new transfer');
      const item = await trx.selectFrom('inventory_items').select(['base_uom']).where('tenant_id', '=', tenantId).where('id', '=', t.item_id).executeTakeFirstOrThrow();
      const m = await InventoryService.recordMovement(trx, tenantId, { actorId: request.user.sub, movementType: 'transfer', itemId: t.item_id, fromLocationId: t.transit_location_id,
        toLocationId: t.from_location_id, enteredQty: Number(t.qty), enteredUom: item.base_uom, batchNo: t.batch_no || null, reasonCode: 'BRANCH_TRANSFER', reference: `${t.transfer_number} returned` });
      await trx.updateTable('gereji_stock_transfers').set({ status: 'returned', return_reason: reason, return_movement_id: String(m.id) })
        .where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      return { status: 'returned', replayed: false };
    });
  });

  // ── Provenance ──────────────────────────────────────────────────────────────
  server.get('/provenance', async (request) => {
    const q = z.object({ item_id: uuid, batch_no: z.string().max(100).optional() }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      let s = trx.selectFrom('gereji_provenance_evidence').selectAll().where('tenant_id', '=', tenantId).where('item_id', '=', q.item_id);
      if (q.batch_no !== undefined) s = s.where('batch_no', '=', q.batch_no);
      const rows = await s.orderBy('checked_on').orderBy('created_at').execute();
      const batches = [...new Set(rows.map(r => r.batch_no))];
      return {
        batches: batches.map(bn => {
          const ev = rows.filter(r => r.batch_no === bn);
          const st = provenanceStatus(ev.map(r => ({ ...r, checked_on: String(r.checked_on).slice(0, 10) })) as Evidence[]);
          return { batch_no: bn, status: st.status, label: PROVENANCE_LABEL[st.status], because: st.because, evidence: ev };
        }),
      };
    });
  });

  server.post('/provenance', async (request, reply) => {
    const b = z.object({
      item_id: uuid, batch_no: z.string().trim().max(100).default(''),
      kind: z.enum(['supplier_declaration', 'manufacturer_certificate', 'manufacturer_portal_check', 'lab_test', 'physical_inspection', 'identifier_scan',
        'remanufacture_certificate', 'alternative_approval', 'suspect_report']),
      issuer: z.string().trim().max(200).optional(), method: z.string().trim().min(3).max(300), checked_on: day,
      result: z.enum(['pass', 'fail', 'inconclusive']), document_ref: z.string().trim().max(200).optional(), notes: z.string().trim().max(2000).optional(),
    }).parse(request.body);
    if (['supplier_declaration', 'manufacturer_certificate', 'remanufacture_certificate'].includes(b.kind) && !b.issuer) throw new HttpError(400, 'Say who issued it');
    if (b.checked_on > new Date().toISOString().slice(0, 10)) throw new HttpError(400, "A check can't be dated in the future");
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const item = await trx.selectFrom('inventory_items').select('id').where('tenant_id', '=', tenantId).where('id', '=', b.item_id).executeTakeFirst();
      if (!item) throw new HttpError(404, 'Item not found');
      const me = await trx.selectFrom('users').select(['name', 'email']).where('id', '=', request.user.sub).executeTakeFirst();
      return trx.insertInto('gereji_provenance_evidence').values({ tenant_id: tenantId, item_id: b.item_id, batch_no: b.batch_no, kind: b.kind, issuer: b.issuer ?? null,
        // The person recording it is the verifier; that is who stands behind a check.
        verifier_id: request.user.sub, verifier_name: me?.name || me?.email || null, method: b.method, checked_on: b.checked_on, result: b.result,
        document_ref: b.document_ref ?? null, notes: b.notes ?? null }).returningAll().executeTakeFirstOrThrow();
    });
    reply.status(201);
    return { evidence: out };
  });

  // ── Recalls ─────────────────────────────────────────────────────────────────
  server.get('/recalls', async (request) => {
    const tenantId = T(request);
    return withTenant(tenantId, async trx => ({
      recalls: (await sql<any>`select r.id, r.recall_number, r.batch_nos, r.issuer, r.issuer_reference, r.reason, r.severity, r.status, r.opened_at, i.name as item_name, i.sku
        from gereji_recalls r join inventory_items i on i.id = r.item_id where r.tenant_id = ${tenantId} order by r.opened_at desc limit 200`.execute(trx)).rows,
    }));
  });

  server.post('/recalls', async (request, reply) => {
    if (!isManager(request)) throw new HttpError(403, 'Opening a recall needs a manager');
    const b = z.object({ item_id: uuid, batch_nos: z.array(z.string().trim().min(1).max(100)).min(1).max(50), issuer: z.string().trim().min(2).max(200),
      issuer_reference: z.string().trim().max(200).optional(), reason: z.string().trim().min(5).max(2000),
      severity: z.enum(['safety', 'quality', 'regulatory', 'precautionary']).default('safety'), remedy: z.string().trim().max(2000).optional() }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const item = await trx.selectFrom('inventory_items').select(['id', 'name']).where('tenant_id', '=', tenantId).where('id', '=', b.item_id).executeTakeFirst();
      if (!item) throw new HttpError(404, 'Item not found');
      const batches = [...new Set(b.batch_nos)];
      const number = await nextNumber(trx, tenantId, 'gereji_recalls', 'recall_number', 'RC');
      const r = await trx.insertInto('gereji_recalls').values({ tenant_id: tenantId, recall_number: number, item_id: item.id, batch_nos: batches, issuer: b.issuer,
        issuer_reference: b.issuer_reference ?? null, reason: b.reason, severity: b.severity, remedy: b.remedy ?? null, opened_by: request.user.sub }).returningAll().executeTakeFirstOrThrow();
      for (const bn of batches) {
        await trx.insertInto('inventory_batch_holds').values({ tenant_id: tenantId, item_id: item.id, batch_no: bn, reason: `Recall ${number}: ${b.reason}`.slice(0, 500),
          source: 'recall', source_id: r.id, held_by: request.user.sub }).onConflict(oc => oc.columns(['tenant_id', 'item_id', 'batch_no']).where('status', '=', 'active').doNothing()).execute();
      }
      await trx.insertInto('gereji_recall_actions').values({ tenant_id: tenantId, recall_id: r.id, kind: 'opened', detail: JSON.stringify({ batches, issuer: b.issuer }), actor_id: request.user.sub }).execute();
      return r;
    });
    reply.status(201);
    return { recall: out };
  });

  server.get('/recalls/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const r = await trx.selectFrom('gereji_recalls').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
      if (!r) throw new HttpError(404, 'Recall not found');
      const item = await trx.selectFrom('inventory_items').select(['id', 'name', 'sku', 'base_uom']).where('tenant_id', '=', tenantId).where('id', '=', r.item_id).executeTakeFirstOrThrow();
      const accounting = await recallAccounting(trx, tenantId, r.item_id, r.batch_nos);
      const actions = (await sql<any>`select a.kind, a.target_type, a.target_id, a.qty::float8 as qty, a.detail, a.created_at, u.name as actor_name
        from gereji_recall_actions a left join users u on u.id = a.actor_id where a.tenant_id = ${tenantId} and a.recall_id = ${id} order by a.created_at`.execute(trx)).rows;
      const holds = await trx.selectFrom('inventory_batch_holds').select(['batch_no', 'status', 'held_at']).where('tenant_id', '=', tenantId).where('source_id', '=', id).execute();
      const prov = await trx.selectFrom('gereji_provenance_evidence').selectAll().where('tenant_id', '=', tenantId).where('item_id', '=', r.item_id).where('batch_no', 'in', r.batch_nos).execute();
      const provenance = r.batch_nos.map(bn => {
        const st = provenanceStatus(prov.filter(p => p.batch_no === bn).map(p => ({ ...p, checked_on: String(p.checked_on).slice(0, 10) })) as Evidence[]);
        return { batch_no: bn, status: st.status, label: PROVENANCE_LABEL[st.status], because: st.because };
      });
      // Who still needs to hear about it: identified buyers and installed vehicles with no outreach yet.
      const reached = new Set(actions.filter((a: any) => a.kind === 'outreach' || a.kind === 'unit_returned' || a.kind === 'unit_replaced').map((a: any) => `${a.target_type}:${a.target_id}`));
      const toContact = [
        ...accounting.sold.filter((s: any) => !s.anonymous).map((s: any) => ({ target_type: s.target_type, target_id: s.target_id, who: s.buyer ?? s.phone, via: s.document, qty: s.qty })),
        ...accounting.installed.map((i: any) => ({ target_type: 'vehicle', target_id: i.vehicle_id, who: i.customer_name ?? i.registration, via: i.registration, qty: i.qty })),
      ].filter(x => !reached.has(`${x.target_type}:${x.target_id}`));
      const anonymousNoticed = actions.some((a: any) => a.kind === 'public_notice');
      return { recall: r, item, accounting, actions, holds, provenance, to_contact: toContact, anonymous_needs_notice: accounting.totals.sold_anonymous > 0 && !anonymousNoticed };
    });
  });

  // Move every unit of the recalled batches on a shelf into quarantine (same warehouse).
  server.post('/recalls/:id/quarantine', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const r = await trx.selectFrom('gereji_recalls').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!r) throw new HttpError(404, 'Recall not found');
      const item = await trx.selectFrom('inventory_items').select(['base_uom']).where('tenant_id', '=', tenantId).where('id', '=', r.item_id).executeTakeFirstOrThrow();
      const shelves = (await sql<any>`select s.location_id, s.batch_no, s.qty_on_hand::float8 as qty, l.warehouse_id, w.name as warehouse_name, l.name
        from inventory_stock_levels s join inventory_locations l on l.id = s.location_id join inventory_warehouses w on w.id = l.warehouse_id
        where s.tenant_id = ${tenantId} and s.item_id = ${r.item_id} and s.batch_no = any(${r.batch_nos}::text[]) and s.qty_on_hand > 0 and l.location_type not in ('transit','quarantine')`.execute(trx)).rows;
      const moved: any[] = [];
      for (const s of shelves) {
        const q = await specialLocation(trx, tenantId, s.warehouse_id, 'quarantine', `Quarantine · ${s.warehouse_name}`);
        await InventoryService.recordMovement(trx, tenantId, { actorId: request.user.sub, movementType: 'transfer', itemId: r.item_id, fromLocationId: s.location_id, toLocationId: q,
          enteredQty: Number(s.qty), enteredUom: item.base_uom, batchNo: s.batch_no || null, reasonCode: 'RECALL_QUARANTINE', reference: r.recall_number });
        await trx.insertInto('gereji_recall_actions').values({ tenant_id: tenantId, recall_id: id, kind: 'quarantined', target_type: 'location', target_id: s.location_id, qty: s.qty,
          detail: JSON.stringify({ from: `${s.warehouse_name} · ${s.name}`, batch_no: s.batch_no }), actor_id: request.user.sub }).execute();
        moved.push({ from: `${s.warehouse_name} · ${s.name}`, batch_no: s.batch_no, qty: s.qty });
      }
      return { moved };
    });
  });

  // Outreach, returns, replacements, public notices, notes.
  server.post('/recalls/:id/actions', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ kind: z.enum(['outreach', 'unit_returned', 'unit_replaced', 'public_notice', 'note']),
      target_type: z.enum(['customer', 'vehicle', 'store_order', 'pos_sale', 'job_card', 'anonymous']).optional(), target_id: z.string().max(80).optional(),
      qty: z.number().positive().max(1e7).optional(), note: z.string().trim().min(3).max(2000), channel: z.enum(['phone', 'sms', 'email', 'in_person', 'notice_board', 'radio', 'social']).optional(),
      return_location_id: uuid.optional(), batch_no: z.string().trim().max(100).optional() }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const r = await trx.selectFrom('gereji_recalls').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!r) throw new HttpError(404, 'Recall not found');
      if (r.status === 'closed') throw new HttpError(409, 'This recall is closed');
      // A unit brought back goes into quarantine stock, so the accounting shows it back in hand.
      if (b.kind === 'unit_returned' && b.return_location_id) {
        if (!b.batch_no || !r.batch_nos.includes(b.batch_no)) throw new HttpError(400, 'Say which recalled batch came back');
        if (!b.qty) throw new HttpError(400, 'Say how many came back');
        const loc = await location(trx, tenantId, b.return_location_id);
        const q = await specialLocation(trx, tenantId, loc.warehouse_id, 'quarantine', `Quarantine · ${loc.warehouse_name}`);
        const item = await trx.selectFrom('inventory_items').select(['base_uom']).where('tenant_id', '=', tenantId).where('id', '=', r.item_id).executeTakeFirstOrThrow();
        await InventoryService.recordMovement(trx, tenantId, { actorId: request.user.sub, movementType: 'return', itemId: r.item_id, toLocationId: q, enteredQty: b.qty,
          enteredUom: item.base_uom, batchNo: b.batch_no, reasonCode: 'RECALL_RETURN', reference: `${r.recall_number}${b.target_id ? ` ${b.target_type}:${b.target_id}` : ''}` });
      }
      return trx.insertInto('gereji_recall_actions').values({ tenant_id: tenantId, recall_id: id, kind: b.kind, target_type: b.target_type ?? (b.kind === 'public_notice' ? 'anonymous' : null),
        target_id: b.target_id ?? null, qty: b.qty ?? null, detail: JSON.stringify({ note: b.note, channel: b.channel ?? null, batch_no: b.batch_no ?? null }), actor_id: request.user.sub })
        .returningAll().executeTakeFirstOrThrow();
    });
    reply.status(201);
    return { action: out };
  });

  /** Correct an open recall's description. Item and batches are fixed: they drive the stock holds. */
  server.patch('/recalls/:id', async (request) => {
    if (!isManager(request)) throw new HttpError(403, 'Editing a recall needs a manager');
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ issuer: z.string().trim().min(2).max(200).optional(), issuer_reference: z.string().trim().max(200).nullable().optional(),
      reason: z.string().trim().min(5).max(2000).optional(), severity: z.enum(['safety', 'quality', 'regulatory', 'precautionary']).optional(),
      remedy: z.string().trim().max(2000).nullable().optional() }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const r = await trx.selectFrom('gereji_recalls').select(['id', 'status']).where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!r) throw new HttpError(404, 'Recall not found');
      if (r.status === 'closed') throw new HttpError(409, 'A closed recall is kept as it was closed');
      const changes = Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined));
      if (Object.keys(changes).length === 0) return { recall: r };
      const out = await trx.updateTable('gereji_recalls').set(changes as any).where('tenant_id', '=', tenantId).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await trx.insertInto('gereji_recall_actions').values({ tenant_id: tenantId, recall_id: id, kind: 'note', detail: JSON.stringify({ edited: Object.keys(changes) }), actor_id: request.user.sub }).execute();
      return { recall: out };
    });
  });

  server.post('/recalls/:id/close', async (request) => {
    if (!isManager(request)) throw new HttpError(403, 'Closing a recall needs a manager');
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ note: z.string().trim().min(5).max(2000) }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const r = await trx.selectFrom('gereji_recalls').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!r) throw new HttpError(404, 'Recall not found');
      if (r.status === 'closed') return { status: 'closed', replayed: true };
      const acc = await recallAccounting(trx, tenantId, r.item_id, r.batch_nos);
      if (acc.totals.on_shelf > 0) throw new HttpError(409, `${acc.totals.on_shelf} unit(s) are still on sale shelves; quarantine them first`);
      if (acc.totals.unaccounted !== 0) throw new HttpError(409, `${acc.totals.unaccounted} unit(s) are unaccounted for`);
      // The holds stay: recalled stock must never be sold again, even after the recall is closed.
      await trx.updateTable('gereji_recalls').set({ status: 'closed', closed_by: request.user.sub, closed_at: new Date(), close_note: b.note }).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      await trx.insertInto('gereji_recall_actions').values({ tenant_id: tenantId, recall_id: id, kind: 'closed', detail: JSON.stringify({ note: b.note }), actor_id: request.user.sub }).execute();
      return { status: 'closed', replayed: false };
    });
  });
}
