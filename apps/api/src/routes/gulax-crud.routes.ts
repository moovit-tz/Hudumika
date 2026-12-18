import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant, type Database } from '../db/client.js';
import { sql, type Transaction } from 'kysely';
import { requireEntitlement } from '../middleware/entitlement.js';
import { InventoryService } from '../services/inventory.service.js';
import { prepareIndustryBilling, attachIndustryInvoice, assertInvoicedForDelivery } from '../services/finance-industry-work.service.js';
import { getNextDocNumber, getNextCustomerDocNumber } from '../lib/doc-numbering.js';
import { GLService } from '../services/gl.service.js';
import { NotificationService } from '../services/notification.service.js';
import { defaultTaxCode } from '../services/tax-code.service.js';
import { invoiceGrandTotal, invoiceNetAndTax } from '../services/invoice-totals.js';
import { invoiceJournalLines } from './invoices.routes.js';
import { moneyAccount } from '../services/industry-domains.service.js';
import { lineMetaSchema, applyLineMeta } from '../lib/gulax-job-line-meta.js';
import { yardLinesForVisit, markYardBilled } from '../services/gulax-yard-billing.service.js';
import { industryParam, resolveUnit } from '../lib/gulax-units.js';
import { recordInvoicePayment } from '../services/invoice-payment.service.js';

const WARRANTY_STATUSES = ['submitted', 'under_review', 'approved', 'partially_approved', 'rejected', 'settled', 'withdrawn'] as const;
const JOB_CARD_STATUSES = ['received', 'diagnosing', 'awaiting_parts', 'in_progress', 'quality_check', 'ready', 'delivered', 'cancelled'] as const;
const INSURANCE_CLAIM_STATUSES = ['reported', 'investigating', 'approved', 'denied', 'settled', 'closed'] as const;

const JOB_CARD_TRANSITIONS: Record<string, string[]> = {
  received:       ['diagnosing'],
  diagnosing:     ['awaiting_parts', 'in_progress'],
  awaiting_parts: ['in_progress'],
  in_progress:    ['quality_check'],
  quality_check:  ['ready', 'in_progress'],
  ready:          ['delivered'],
  delivered:      [],
  cancelled:      [],
};
// A car can leave without the work being done at any point before delivery
// (migration 941). Cancelling is refused once anything on the card is billed.
for (const from of Object.keys(JOB_CARD_TRANSITIONS)) {
  if (!['delivered', 'cancelled'].includes(from)) JOB_CARD_TRANSITIONS[from].push('cancelled');
}

const INSURANCE_CLAIM_TRANSITIONS: Record<string, string[]> = {
  reported:      ['investigating', 'denied', 'closed'],   // closed = withdrawn by the workshop
  investigating: ['approved', 'denied', 'closed'],
  approved:      ['settled'],
  denied:        ['closed'],
  settled:       ['closed'],
  closed:        [],
};

/** Maps a Gulax estimate line onto the generic finance_industry_work_lines
 *  shape so an approved estimate's labour/parts can be billed through the
 *  same mechanism every other industry uses (prepareIndustryBilling). */
function lineKindAndUnit(lineType: string): { kind: 'time' | 'material' | 'service' | 'expense'; unit: string } {
  switch (lineType) {
    case 'labour': return { kind: 'time', unit: 'hr' };
    case 'part': return { kind: 'material', unit: 'pc' };
    case 'sublet': return { kind: 'service', unit: 'job' };
    default: return { kind: 'expense', unit: 'misc' };
  }
}

/**
 * Next number in a per-tenant series, MAX-based (never COUNT) and serialised
 * by a transaction-scoped advisory lock so two concurrent creates can't read
 * the same maximum. The lock is released when the transaction ends.
 */
async function nextInSeries(trx: any, tenantId: string, series: 'wo' | 'est'): Promise<string> {
  await sql`select pg_advisory_xact_lock(hashtext(${`gulax:${series}:${tenantId}`}))`.execute(trx);
  if (series === 'wo') {
    const [{ last }] = await trx.selectFrom('finance_industry_work')
      .where('tenant_id', '=', tenantId).where('industry', '=', 'automotive').where('reference', '~', '^WO-[0-9]+$')
      .select(sql<number>`coalesce(max(substring(reference from 4)::int), 0)`.as('last')).execute();
    return `WO-${String(Number(last) + 1).padStart(5, '0')}`;
  }
  const [{ last }] = await trx.selectFrom('gulax_estimates')
    .where('tenant_id', '=', tenantId).where('estimate_number', '~', '^EST-[0-9]+$')
    .select(sql<number>`coalesce(max(substring(estimate_number from 5)::int), 0)`.as('last')).execute();
  return `EST-${String(Number(last) + 1).padStart(5, '0')}`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Estimate totals; `only` limits them to approved lines (the agreed amount). */
function estimateTotals(lines: { line_type: string; quantity: unknown; unit_price: unknown; decision?: string }[], taxPct: number, only?: 'approved') {
  let labour = 0, parts = 0;
  for (const l of lines) {
    if (only === 'approved' && l.decision !== 'approved') continue;
    const t = Number(l.quantity) * Number(l.unit_price);
    if (l.line_type === 'labour') labour += t; else parts += t;
  }
  const tax = round2((labour + parts) * taxPct / 100);
  return { labour_total: round2(labour), parts_total: round2(parts), tax_total: tax, grand_total: round2(labour + parts + tax) };
}

const ESTIMATE_TRANSITIONS: Record<string, string[]> = {
  draft:              ['sent'],
  sent:               ['approved', 'partially_approved', 'rejected', 'expired'],
  approved:           ['converted'],
  partially_approved: ['converted'],
  rejected:           ['draft'],
  expired:            ['draft'],
  converted:          [],
  superseded:         [],
};

const WARRANTY_TRANSITIONS: Record<string, string[]> = {
  submitted:          ['under_review', 'withdrawn'],
  under_review:       ['approved', 'partially_approved', 'rejected', 'withdrawn'],
  approved:           ['settled'],
  partially_approved: ['settled'],
  rejected:           [],
  settled:            [],
  withdrawn:          [],
};

const OPEN_STAGES = ['received', 'diagnosing', 'awaiting_parts', 'in_progress', 'quality_check'];
export const issueSchema = z.object({
  product_id: z.string().min(1).max(64).optional(),
  item_id: z.string().uuid().optional(),
  location_id: z.string().uuid().optional(),
  quantity: z.number().positive().max(1e6),
  uom: z.string().trim().min(1).max(30).optional(),
  batch_no: z.string().trim().max(100).optional(),
  unit_price: z.number().finite().min(0).max(1e12).optional(),
  notes: z.string().max(1000).optional(),
  request_key: z.string().trim().min(8).max(120).optional(),
}).refine(b => b.product_id || b.item_id, 'Choose the part to issue');

async function issueRow(trx: any, tenantId: string, id: string) {
  return trx.selectFrom('gulax_job_part_issues as g')
    .innerJoin('inventory_items as ii', 'ii.id', 'g.inventory_item_id')
    .leftJoin('products as p', (join: any) => join.onRef('p.id', '=', 'g.product_id').on('p.tenant_id', '=', tenantId))
    .selectAll('g').select(['ii.name as item_name', 'ii.sku', 'p.code as part_number', 'p.name as product_name'])
    .where('g.tenant_id', '=', tenantId).where('g.id', '=', id).executeTakeFirstOrThrow();
}

/** Takes a part off the shelf and puts it on an open job card as a billable line. Also used when a marketplace order is fitted. */
export async function issuePartToJob(trx: Transaction<Database>, tenantId: string, user: { sub: string; role?: unknown }, jobCardId: string, body: z.infer<typeof issueSchema>, meta: z.infer<typeof lineMetaSchema> = {}) {
  const isManager = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'].includes(String(user.role));
  if (body.unit_price !== undefined && !isManager) throw { statusCode: 403, message: 'Only a manager can change a part price' };


  if (body.request_key) {
    const prior = await trx.selectFrom('gulax_job_part_issues').select('id').where('tenant_id', '=', tenantId).where('request_key', '=', body.request_key).executeTakeFirst();
    if (prior) { return { issue: await issueRow(trx, tenantId, prior.id), replayed: true }; }
  }
  const jobCard = await trx.selectFrom('finance_job_cards as j')
    .innerJoin('finance_industry_work as w', 'w.id', 'j.work_id')
    .select(['j.id', 'j.work_id', 'j.status', 'j.vehicle_id', 'w.reference', 'w.invoice_id'])
    .where('j.tenant_id', '=', tenantId).where('w.tenant_id', '=', tenantId).where('j.id', '=', jobCardId)
    .forUpdate('j').executeTakeFirst();
  if (!jobCard) throw { statusCode: 404, message: 'Job card not found' };
  if (!OPEN_STAGES.includes(jobCard.status) || jobCard.invoice_id) throw { statusCode: 409, message: 'Parts can only be issued to an open, unbilled job card' };

  // Resolve product ↔ inventory item (same tenant on both sides).
  const product = body.product_id
    ? await trx.selectFrom('products').select(['id', 'code', 'name', 'unit', 'sale_price', 'track_inventory'])
        .where('tenant_id', '=', tenantId).where('id', '=', body.product_id).executeTakeFirst()
    : null;
  if (body.product_id && !product) throw { statusCode: 404, message: 'Part not found in this workspace' };
  if (product && !product.track_inventory) throw { statusCode: 409, message: 'This part is not stock-tracked; add it as a job line instead' };
  const item = await trx.selectFrom('inventory_items').select(['id', 'name', 'base_uom', 'product_id'])
    .where('tenant_id', '=', tenantId)
    .$call(q => body.item_id ? q.where('id', '=', body.item_id) : q.where('product_id', '=', product!.id))
    .executeTakeFirst();
  if (!item) throw { statusCode: 409, message: 'This part has no stock record yet; receive stock first' };
  const linkedProduct = product ?? (item.product_id
    ? await trx.selectFrom('products').select(['id', 'code', 'name', 'unit', 'sale_price', 'track_inventory']).where('tenant_id', '=', tenantId).where('id', '=', item.product_id).executeTakeFirst()
    : null);

  // Location: the one given, else the location holding the most of it.
  let locationId = body.location_id ?? null;
  if (locationId) {
    const loc = await trx.selectFrom('inventory_locations').select('id').where('tenant_id', '=', tenantId).where('id', '=', locationId).executeTakeFirst();
    if (!loc) throw { statusCode: 404, message: 'Stock location not found' };
  } else {
    // Only shelves stock can be taken from: not a transit or quarantine location.
    const best = await trx.selectFrom('inventory_stock_levels as s').innerJoin('inventory_locations as l', join => join.onRef('l.id', '=', 's.location_id').on('l.tenant_id', '=', tenantId))
      .select(['s.location_id', sql<number>`sum(s.qty_on_hand)::float8`.as('q')])
      .where('s.tenant_id', '=', tenantId).where('s.item_id', '=', item.id).where('l.is_pickable', '=', true)
      .groupBy('s.location_id').orderBy(sql`sum(s.qty_on_hand)`, 'desc').executeTakeFirst();
    if (!best || Number(best.q) <= 0) throw { statusCode: 409, message: `No ${item.name} in stock` };
    locationId = best.location_id;
  }

  const uom = body.uom ?? item.base_uom;
  // No batch named: the earliest-expiring eligible one (never expired, never on hold).
  let batchNo: string | null = body.batch_no ?? null;
  if (!batchNo) {
    const baseQty = await InventoryService.toBaseQty(trx, tenantId, item.id, item.base_uom, body.quantity, uom);
    const picked = await InventoryService.pickIssueBatch(trx, tenantId, item.id, locationId!, baseQty);
    if (picked === null) throw { statusCode: 409, message: `Insufficient stock of ${item.name} that can be fitted (some may be expired or on hold)` };
    batchNo = picked || null;
  }
  const movement = await InventoryService.recordMovement(trx, tenantId, {
    actorId: user.sub, movementType: 'issue', itemId: item.id, fromLocationId: locationId,
    enteredQty: body.quantity, enteredUom: uom, batchNo,
    reference: `Job card ${jobCard.reference}`, workId: jobCard.work_id,
  });
  // Cost of what left the shelf: the movement's, else the item's average cost, else the product's buy price.
  const moved = await trx.selectFrom('inventory_movements').select(['unit_cost']).where('tenant_id', '=', tenantId).where('id', '=', movement.id as any).executeTakeFirstOrThrow();
  const avg = await trx.selectFrom('inventory_items').select(['avg_cost']).where('tenant_id', '=', tenantId).where('id', '=', item.id).executeTakeFirst();
  const purchase = linkedProduct ? await trx.selectFrom('products').select('purchase_price').where('tenant_id', '=', tenantId).where('id', '=', linkedProduct.id).executeTakeFirst() : null;
  const unitCost = moved.unit_cost != null ? Number(moved.unit_cost) : avg?.avg_cost != null ? Number(avg.avg_cost) : purchase ? Number(purchase.purchase_price) : null;
  const unitPrice = body.unit_price ?? Number(linkedProduct?.sale_price ?? 0);

  const line = await trx.insertInto('finance_industry_work_lines').values({
    tenant_id: tenantId, work_id: jobCard.work_id, kind: 'material',
    description: `${linkedProduct?.name ?? item.name}${linkedProduct?.code ? ` (${linkedProduct.code})` : ''}`,
    quantity: String(body.quantity), unit: uom, rate: String(unitPrice), cost_rate: String(unitCost ?? 0),
    billable: true, approved: false, work_date: new Date(), created_by: user.sub,
  } as any).returning('id').executeTakeFirstOrThrow();
  const lineMeta = await applyLineMeta(trx, tenantId, jobCard.id, line.id, meta);

  const issue = await trx.insertInto('gulax_job_part_issues').values({
    tenant_id: tenantId, job_card_id: jobCard.id, work_id: jobCard.work_id, product_id: linkedProduct?.id ?? null,
    inventory_item_id: item.id, location_id: locationId!, quantity: body.quantity, uom, batch_no: batchNo,
    unit_price: unitPrice, unit_cost: unitCost, issue_movement_id: movement.id as any, work_line_id: line.id,
    request_key: body.request_key ?? null, notes: body.notes ?? null, created_by: user.sub,
  }).returning('id').executeTakeFirstOrThrow();

  return { issue: await issueRow(trx, tenantId, issue.id), replayed: false, charge_to: lineMeta?.charge_to ?? 'customer', component_id: lineMeta?.component_id ?? null };
}

export async function gulaxCrudRoutes(fastify: FastifyInstance) {
  // Was missing entirely — see the matching fix/comment in gulax.routes.ts.
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('gulax'));

  // index.ts's global error handler only reads `.statusCode` off a real
  // `Error` instance, not a plain object literal — every `throw { statusCode,
  // message }` in this file (including the pre-existing estimate/warranty
  // transition guards) was silently returning HTTP 200 with an error-shaped
  // body instead of the real 404/422. Same gap already found and fixed in
  // ngao-crud.routes.ts/tuma-parcels.routes.ts/legal.routes.ts.
  fastify.setErrorHandler((error: any, _request, reply) => {
    if (error instanceof Error && error.name === 'ZodError') {
      const zodError = error as unknown as { issues: { path: (string | number)[]; message: string }[] };
      return reply.status(400).send({ error: 'Validation failed', details: zodError.issues.map(i => ({ field: i.path.join('.'), message: i.message })) });
    }
    // Stock rules (insufficient unreserved stock, bad location) are the caller's to fix.
    if (error?.name === 'InvalidMovement') return reply.status(409).send({ error: error.message });
    const status = error && typeof error === 'object' && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) fastify.log.error(error);
    return reply.status(status).send({ error: status < 500 ? (error.message ?? 'Request failed.') : 'Unable to process the request.' });
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Estimates — Create, send, approve, convert to job card
  // ═══════════════════════════════════════════════════════════════════

  const estimateLineSchema = z.object({
    line_type: z.enum(['labour', 'part', 'sublet', 'misc']),
    description: z.string().trim().min(1).max(500),
    quantity: z.number().positive().max(1e6).default(1),
    // Omit for a catalogue part to quote its current catalogue price.
    unit_price: z.number().nonnegative().max(1e12).optional(),
    part_number: z.string().trim().max(64).optional(),
    product_id: z.string().min(1).max(64).optional(),
    sort_order: z.number().int().optional(),
  });

  /** Resolve each line's price, keeping the catalogue price and its source as quoted. */
  async function priceLines(trx: any, tenantId: string, lines: z.infer<typeof estimateLineSchema>[]) {
    const ids = [...new Set(lines.map(l => l.product_id).filter(Boolean))] as string[];
    const products = ids.length
      ? await trx.selectFrom('products').select(['id', 'code', 'sale_price', 'purchase_price', 'updated_at']).where('tenant_id', '=', tenantId).where('id', 'in', ids).execute()
      : [];
    const byId = new Map<string, any>(products.map((p: any) => [p.id, p]));
    return lines.map((l, idx) => {
      const p = l.product_id ? byId.get(l.product_id) : null;
      if (l.product_id && !p) throw { statusCode: 404, message: `Part ${l.product_id} is not in this workspace's catalogue` };
      const catalogue = p ? Number(p.sale_price) : null;
      const unitPrice = l.unit_price ?? catalogue;
      if (unitPrice === null || unitPrice === undefined) throw { statusCode: 400, message: `Give a price for "${l.description}"` };
      return {
        line_type: l.line_type, description: l.description, quantity: l.quantity, unit_price: unitPrice,
        total: round2(l.quantity * unitPrice), part_number: l.part_number ?? p?.code ?? null, product_id: p?.id ?? null,
        catalogue_price: catalogue, price_source: p ? 'catalogue' : 'manual', price_effective_at: p ? p.updated_at : null,
        cost_rate: p ? Number(p.purchase_price) : null, sort_order: l.sort_order ?? idx,
      };
    });
  }

  async function loadEstimate(trx: any, tenantId: string, id: string, lock = false) {
    let q = trx.selectFrom('gulax_estimates').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id);
    if (lock) q = q.forUpdate();
    const estimate = await q.executeTakeFirst();
    if (!estimate) throw { statusCode: 404, message: 'Estimate not found' };
    return estimate;
  }
  async function estimateWithLines(trx: any, tenantId: string, id: string) {
    const estimate = await loadEstimate(trx, tenantId, id);
    const lines = await trx.selectFrom('gulax_estimate_lines').selectAll().where('tenant_id', '=', tenantId).where('estimate_id', '=', id).orderBy('sort_order').execute();
    const revisions = await trx.selectFrom('gulax_estimates').select(['id', 'revision', 'status', 'grand_total', 'approved_amount', 'created_at'])
      .where('tenant_id', '=', tenantId).where('estimate_number', '=', estimate.estimate_number).orderBy('revision').execute();
    return { ...estimate, lines, revisions };
  }

  fastify.post('/estimates', async (request, reply) => {
    const input = z.object({
      vehicle_id: z.string().uuid().optional(),
      // Instead of vehicle_id: equipment from the register, which gets its workshop record here.
      asset_id: z.string().uuid().optional(),
      customer_id: z.string().uuid().optional(),
      parent_job_card_id: z.string().uuid().optional(),
      notes: z.string().max(4000).optional(),
      valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      lines: z.array(estimateLineSchema).min(1).max(300),
      request_key: z.string().trim().min(8).max(120).optional(),
    }).parse(request.body);
    const tenantId = request.user.tenant_id;

    return withTenant(tenantId, async (trx) => {
      if (input.request_key) {
        const prior = await trx.selectFrom('gulax_estimates').select('id').where('tenant_id', '=', tenantId).where('request_key', '=', input.request_key).executeTakeFirst();
        if (prior) { reply.status(200); return estimateWithLines(trx, tenantId, prior.id); }
      }
      const body = { ...input, vehicle_id: await resolveUnit(trx, tenantId, input) };
      // Same-tenant checks on every foreign id.
      const vehicle = await trx.selectFrom('finance_vehicle_records').select(['id', 'customer_id']).where('tenant_id', '=', tenantId).where('id', '=', body.vehicle_id).executeTakeFirst();
      if (!vehicle) throw { statusCode: 404, message: 'Vehicle not found' };
      const customerId = body.customer_id ?? vehicle.customer_id ?? null;
      if (customerId) {
        const c = await trx.selectFrom('customers').select('id').where('tenant_id', '=', tenantId).where('id', '=', customerId).executeTakeFirst();
        if (!c) throw { statusCode: 404, message: 'Customer not found' };
      }
      if (body.parent_job_card_id) {
        const jc = await trx.selectFrom('finance_job_cards').select(['id', 'vehicle_id']).where('tenant_id', '=', tenantId).where('id', '=', body.parent_job_card_id).executeTakeFirst();
        if (!jc) throw { statusCode: 404, message: 'Job card not found' };
        if (jc.vehicle_id !== body.vehicle_id) throw { statusCode: 400, message: 'A supplementary estimate must be for the job card’s vehicle' };
      }
      const taxCode = await defaultTaxCode(trx, tenantId, 'SALES');
      const taxPct = taxCode ? Number(taxCode.rate) : 0;
      const lines = await priceLines(trx, tenantId, body.lines);
      const number = await nextInSeries(trx, tenantId, 'est');
      const estimate = await trx.insertInto('gulax_estimates').values({
        tenant_id: tenantId, estimate_number: number, revision: 1, vehicle_id: body.vehicle_id, customer_id: customerId,
        status: 'draft', kind: body.parent_job_card_id ? 'supplementary' : 'estimate', parent_job_card_id: body.parent_job_card_id ?? null,
        tax_code_id: taxCode?.id ?? null, tax_pct: taxPct, ...estimateTotals(lines, taxPct),
        valid_until: body.valid_until ?? null, notes: body.notes ?? null, created_by: request.user.sub, request_key: body.request_key ?? null,
      } as any).returning('id').executeTakeFirstOrThrow();
      await trx.insertInto('gulax_estimate_lines').values(lines.map(l => ({ ...l, tenant_id: tenantId, estimate_id: estimate.id }))).execute();
      reply.status(201);
      return estimateWithLines(trx, tenantId, estimate.id);
    });
  });

  fastify.get('/estimates', async (request) => {
    const q = z.object({
      status: z.string().optional(), vehicle_id: z.string().uuid().optional(), q: z.string().trim().max(100).optional(), industry: industryParam.optional(),
      include_superseded: z.coerce.boolean().default(false),
      limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).max(1e6).default(0),
    }).parse(request.query);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      let query = trx.selectFrom('gulax_estimates as e')
        .innerJoin('finance_vehicle_records as v', join => join.onRef('v.id', '=', 'e.vehicle_id').on('v.tenant_id', '=', tenantId))
        .leftJoin('customers as c', join => join.onRef('c.id', '=', 'e.customer_id').on('c.tenant_id', '=', tenantId))
        .selectAll('e').select(['v.registration', 'v.make', 'v.model', 'v.industry_key', 'c.name as customer_name'])
        .select(eb => eb.selectFrom('gulax_estimate_lines as l').whereRef('l.estimate_id', '=', 'e.id').where('l.tenant_id', '=', tenantId)
          .select(sql<number>`count(*)::int`.as('n')).as('line_count'))
        .where('e.tenant_id', '=', tenantId);
      if (!q.include_superseded) query = query.where('e.status', '!=', 'superseded');
      if (q.status) query = query.where('e.status', 'in', q.status.split(',') as any);
      if (q.vehicle_id) query = query.where('e.vehicle_id', '=', q.vehicle_id);
      if (q.industry) query = query.where('v.industry_key', '=', q.industry);
      if (q.q) {
        const like = `%${q.q.replace(/[%_\\]/g, m => `\\${m}`)}%`;
        query = query.where(eb => eb.or([eb('e.estimate_number', 'ilike', like), eb('v.registration', 'ilike', like), eb('c.name', 'ilike', like)]));
      }
      return { estimates: await query.orderBy('e.created_at', 'desc').limit(q.limit).offset(q.offset).execute() };
    });
  });

  fastify.get('/estimates/:id', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return withTenant(request.user.tenant_id, trx => estimateWithLines(trx, request.user.tenant_id, id));
  });

  /** Replace a draft's lines. Once sent, change it with a revision instead. */
  fastify.put('/estimates/:id', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({
      notes: z.string().max(4000).nullable().optional(),
      valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      lines: z.array(estimateLineSchema).min(1).max(300),
    }).parse(request.body);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const estimate = await loadEstimate(trx, tenantId, id, true);
      if (estimate.status !== 'draft') throw { statusCode: 409, message: 'Only a draft can be edited; revise a sent estimate instead' };
      const lines = await priceLines(trx, tenantId, body.lines);
      await trx.deleteFrom('gulax_estimate_lines').where('tenant_id', '=', tenantId).where('estimate_id', '=', id).execute();
      await trx.insertInto('gulax_estimate_lines').values(lines.map(l => ({ ...l, tenant_id: tenantId, estimate_id: id }))).execute();
      await trx.updateTable('gulax_estimates').set({
        ...estimateTotals(lines, Number(estimate.tax_pct ?? 0)), updated_at: new Date(),
        ...(body.notes !== undefined ? { notes: body.notes } : {}), ...(body.valid_until !== undefined ? { valid_until: body.valid_until } : {}),
      } as any).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      return estimateWithLines(trx, tenantId, id);
    });
  });

  /**
   * Delete a draft that never reached the customer. Anything sent is kept
   * (expire it instead), and a revision draft is kept so its predecessor's
   * history stays readable.
   */
  fastify.delete('/estimates/:id', async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const estimate = await loadEstimate(trx, tenantId, id, true);
      if (estimate.status !== 'draft') throw { statusCode: 409, message: 'Only a draft can be deleted; mark a sent estimate expired instead' };
      if (estimate.supersedes_id) throw { statusCode: 409, message: 'This is a revision of an earlier estimate, so it is kept; mark it expired instead' };
      await trx.deleteFrom('gulax_estimate_lines').where('tenant_id', '=', tenantId).where('estimate_id', '=', id).execute();
      await trx.deleteFrom('gulax_estimates').where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      reply.status(204);
      return null;
    });
  });

  /** New revision of a sent/answered estimate; the old one is kept, superseded. */
  fastify.post('/estimates/:id/revise', async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const old = await loadEstimate(trx, tenantId, id, true);
      if (!['sent', 'rejected', 'expired', 'approved', 'partially_approved'].includes(old.status)) {
        throw { statusCode: 409, message: old.status === 'draft' ? 'Edit the draft directly' : `A ${old.status} estimate can't be revised` };
      }
      const lines = await trx.selectFrom('gulax_estimate_lines').selectAll().where('tenant_id', '=', tenantId).where('estimate_id', '=', id).orderBy('sort_order').execute();
      await trx.updateTable('gulax_estimates').set({ status: 'superseded', updated_at: new Date() } as any).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      const next = await trx.insertInto('gulax_estimates').values({
        tenant_id: tenantId, estimate_number: old.estimate_number, revision: Number(old.revision) + 1, supersedes_id: old.id,
        vehicle_id: old.vehicle_id, customer_id: old.customer_id, status: 'draft', kind: old.kind, parent_job_card_id: old.parent_job_card_id,
        tax_code_id: old.tax_code_id, tax_pct: old.tax_pct, labour_total: old.labour_total, parts_total: old.parts_total,
        tax_total: old.tax_total, grand_total: old.grand_total, currency: old.currency, valid_until: old.valid_until,
        notes: old.notes, created_by: request.user.sub,
      } as any).returning('id').executeTakeFirstOrThrow();
      if (lines.length) {
        await trx.insertInto('gulax_estimate_lines').values(lines.map((l: any) => ({
          tenant_id: tenantId, estimate_id: next.id, line_type: l.line_type, description: l.description, quantity: l.quantity,
          unit_price: l.unit_price, total: l.total, part_number: l.part_number, product_id: l.product_id, sort_order: l.sort_order,
          catalogue_price: l.catalogue_price, price_source: l.price_source, price_effective_at: l.price_effective_at, cost_rate: l.cost_rate,
        }))).execute();
      }
      reply.status(201);
      return estimateWithLines(trx, tenantId, next.id);
    });
  });

  /**
   * The customer's answer, line by line. Records who approved, how, and the
   * approved amount (approved lines + tax). All approved → 'approved'; some →
   * 'partially_approved'; none → 'rejected'.
   */
  fastify.post('/estimates/:id/decision', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({
      lines: z.array(z.object({ id: z.string().uuid(), decision: z.enum(['approved', 'declined']) })).optional(),
      approve_all: z.boolean().optional(),
      approved_by_name: z.string().trim().min(1).max(200),
      approval_channel: z.enum(['in_person', 'phone', 'email', 'whatsapp', 'portal', 'fleet_requisition']),
      note: z.string().max(2000).optional(),
    }).refine(b => b.approve_all || (b.lines && b.lines.length > 0), 'Decide at least one line').parse(request.body);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const estimate = await loadEstimate(trx, tenantId, id, true);
      if (estimate.status !== 'sent') throw { statusCode: 409, message: estimate.status === 'draft' ? 'Send the estimate before recording the customer’s answer' : `This estimate is already ${estimate.status}` };
      const lines = await trx.selectFrom('gulax_estimate_lines').selectAll().where('tenant_id', '=', tenantId).where('estimate_id', '=', id).execute();
      const decided = new Map<string, string>((body.lines ?? []).map(l => [l.id, l.decision]));
      for (const lid of decided.keys()) if (!lines.some((l: any) => l.id === lid)) throw { statusCode: 400, message: 'A decided line is not on this estimate' };
      for (const l of lines as any[]) {
        const decision = body.approve_all ? 'approved' : (decided.get(l.id) ?? 'declined');
        l.decision = decision;
        await trx.updateTable('gulax_estimate_lines').set({ decision } as any).where('tenant_id', '=', tenantId).where('id', '=', l.id).execute();
      }
      const approvedCount = (lines as any[]).filter(l => l.decision === 'approved').length;
      const status = approvedCount === 0 ? 'rejected' : approvedCount === lines.length ? 'approved' : 'partially_approved';
      const agreed = estimateTotals(lines as any, Number(estimate.tax_pct ?? 0), 'approved');
      await trx.updateTable('gulax_estimates').set({
        status, approved_amount: agreed.grand_total, approved_by: request.user.sub, approved_at: new Date(),
        approved_by_name: body.approved_by_name, approval_channel: body.approval_channel, approval_note: body.note ?? null, updated_at: new Date(),
      } as any).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      return estimateWithLines(trx, tenantId, id);
    });
  });

  fastify.patch('/estimates/:id/status', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ status: z.enum(['draft', 'sent', 'approved', 'rejected', 'expired']) }).parse(request.body);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const current = await loadEstimate(trx, tenantId, id, true);
      if (!ESTIMATE_TRANSITIONS[current.status]?.includes(body.status)) {
        throw { statusCode: 422, message: `Cannot move a ${current.status} estimate to ${body.status}` };
      }
      const updates: Record<string, unknown> = { status: body.status, updated_at: new Date() };
      if (body.status === 'sent') updates.sent_at = new Date();
      if (body.status === 'approved') {
        // Approving the whole estimate here = every line approved, by staff.
        await trx.updateTable('gulax_estimate_lines').set({ decision: 'approved' } as any).where('tenant_id', '=', tenantId).where('estimate_id', '=', id).execute();
        updates.approved_by = request.user.sub; updates.approved_at = new Date();
        updates.approved_amount = current.grand_total; updates.approval_channel = 'in_person';
      }
      if (body.status === 'rejected') {
        await trx.updateTable('gulax_estimate_lines').set({ decision: 'declined' } as any).where('tenant_id', '=', tenantId).where('estimate_id', '=', id).execute();
      }
      await trx.updateTable('gulax_estimates').set(updates as any).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      return estimateWithLines(trx, tenantId, id);
    });
  });

  /**
   * Approved lines → work-order lines at the agreed price (approved, billable).
   * A normal estimate opens a new job card; a supplementary one adds to its
   * open job card. Locked, so a double tap converts once.
   */
  fastify.post('/estimates/:id/convert', async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const estimate = await loadEstimate(trx, tenantId, id, true);
      if (estimate.status === 'converted' && estimate.job_card_id) {
        reply.status(200);
        return { estimate_id: id, job_card: await trx.selectFrom('finance_job_cards').selectAll().where('tenant_id', '=', tenantId).where('id', '=', estimate.job_card_id).executeTakeFirst(), replayed: true };
      }
      if (!['approved', 'partially_approved'].includes(estimate.status)) throw { statusCode: 422, message: 'Only an approved estimate can be converted' };
      const lines = (await trx.selectFrom('gulax_estimate_lines').selectAll().where('tenant_id', '=', tenantId).where('estimate_id', '=', id).orderBy('sort_order').execute())
        .filter((l: any) => l.decision === 'approved');
      if (lines.length === 0) throw { statusCode: 422, message: 'No approved lines to convert' };

      let jobCard: any;
      let workId: string;
      if (estimate.kind === 'supplementary' && estimate.parent_job_card_id) {
        jobCard = await trx.selectFrom('finance_job_cards as j').innerJoin('finance_industry_work as w', 'w.id', 'j.work_id')
          .selectAll('j').select(['w.invoice_id'])
          .where('j.tenant_id', '=', tenantId).where('j.id', '=', estimate.parent_job_card_id).forUpdate('j').executeTakeFirst();
        if (!jobCard) throw { statusCode: 404, message: 'Job card not found' };
        if (jobCard.invoice_id || ['delivered', 'cancelled'].includes(jobCard.status)) throw { statusCode: 409, message: 'That job card is closed; raise a new estimate' };
        workId = jobCard.work_id;
      } else {
        if (!estimate.customer_id) throw { statusCode: 422, message: 'Link the estimate to a customer before converting it to a job card.' };
        const ref = await nextInSeries(trx, tenantId, 'wo');
        const work = await trx.insertInto('finance_industry_work').values({
          tenant_id: tenantId, industry: 'automotive' as any, reference: ref, name: `Job from estimate ${estimate.estimate_number}`,
          customer_id: estimate.customer_id, currency: estimate.currency, budget: estimate.approved_amount ?? estimate.grand_total, due_date: null,
          specifications: JSON.stringify({ source_estimate: estimate.estimate_number, source_estimate_id: estimate.id, revision: estimate.revision }) as any,
          status: 'active' as any, created_by: request.user.sub,
        }).returningAll().executeTakeFirstOrThrow();
        jobCard = await trx.insertInto('finance_job_cards').values({
          tenant_id: tenantId, work_id: work.id, vehicle_id: estimate.vehicle_id,
          reported_fault: `From estimate ${estimate.estimate_number} rev ${estimate.revision}`, estimated_hours: null,
        }).returningAll().executeTakeFirstOrThrow();
        workId = work.id;
      }

      // The agreed price, approved by the customer: it never re-reads the catalogue.
      for (const line of lines as any[]) {
        const { kind, unit } = lineKindAndUnit(line.line_type);
        const wl = await trx.insertInto('finance_industry_work_lines').values({
          tenant_id: tenantId, work_id: workId, kind, unit, description: line.description, quantity: line.quantity, rate: line.unit_price,
          cost_rate: line.cost_rate ?? 0, billable: true, approved: true, work_date: new Date().toISOString().slice(0, 10),
          created_by: request.user.sub, approved_by: estimate.approved_by ?? request.user.sub, approved_at: estimate.approved_at ?? new Date(),
        } as any).returning('id').executeTakeFirstOrThrow();
        await trx.updateTable('gulax_estimate_lines').set({ work_line_id: wl.id } as any).where('tenant_id', '=', tenantId).where('id', '=', line.id).execute();
      }
      await trx.updateTable('gulax_estimates').set({ status: 'converted', job_card_id: jobCard.id, updated_at: new Date() } as any)
        .where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      reply.status(201);
      return { estimate_id: id, job_card: jobCard, replayed: false };
    });
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Vehicles
  // ═══════════════════════════════════════════════════════════════════

  fastify.post('/vehicles', async (request, reply) => {
    const schema = z.object({
      registration: z.string().trim().min(1),
      customer_id: z.string().uuid().optional(),
      make: z.string().optional(),
      model: z.string().optional(),
      year: z.number().int().optional(),
      vin: z.string().optional(),
      mileage: z.number().int().nonnegative().optional(),
      color: z.string().optional(),
      notes: z.string().optional(),
      fuel_type: z.string().max(40).optional(),
      engine_size: z.string().max(40).optional(),
      model_code: z.string().max(60).optional(),
      body_type: z.string().max(40).optional(),
      transmission: z.string().max(40).optional(),
      steering: z.string().max(20).optional(),
      drive_type: z.string().max(20).optional(),
      manufacture_month: z.number().int().min(1).max(12).optional(),
      origin_country: z.string().max(60).optional(),
      industry_key: industryParam.optional(),
    });
    const body = schema.parse(request.body);
    return withTenant(request.user.tenant_id, async trx => {
      const taken = await trx.selectFrom('finance_vehicle_records').select('id')
        .where('tenant_id', '=', request.user.tenant_id).where('registration', '=', body.registration).executeTakeFirst();
      if (taken) throw Object.assign(new Error(`A vehicle with registration ${body.registration} is already on file`), { statusCode: 409 });
      const [vehicle] = await trx.insertInto('finance_vehicle_records')
        .values({
          tenant_id: request.user.tenant_id,
          customer_id: body.customer_id ?? null,
          registration: body.registration,
          make: body.make ?? null, model: body.model ?? null, year: body.year ?? null,
          vin: body.vin ?? null, mileage: body.mileage ?? null, color: body.color ?? null, notes: body.notes ?? null,
          fuel_type: body.fuel_type ?? null, engine_size: body.engine_size ?? null,
          model_code: body.model_code ?? null, body_type: body.body_type ?? null,
          transmission: body.transmission ?? null, steering: body.steering ?? null,
          drive_type: body.drive_type ?? null, manufacture_month: body.manufacture_month ?? null,
          origin_country: body.origin_country ?? null,
          industry_key: body.industry_key ?? 'cars',
        })
        .returningAll()
        .execute();
      reply.status(201);
      return vehicle;
    });
  });

  fastify.patch('/vehicles/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const schema = z.object({
      registration: z.string().trim().min(1).optional(),
      customer_id: z.string().uuid().nullable().optional(),
      make: z.string().nullable().optional(),
      model: z.string().nullable().optional(),
      year: z.number().int().nullable().optional(),
      vin: z.string().nullable().optional(),
      mileage: z.number().int().nonnegative().nullable().optional(),
      color: z.string().nullable().optional(),
      notes: z.string().nullable().optional(),
      fuel_type: z.string().max(40).nullable().optional(),
      engine_size: z.string().max(40).nullable().optional(),
      model_code: z.string().max(60).nullable().optional(),
      body_type: z.string().max(40).nullable().optional(),
      transmission: z.string().max(40).nullable().optional(),
      steering: z.string().max(20).nullable().optional(),
      drive_type: z.string().max(20).nullable().optional(),
      manufacture_month: z.number().int().min(1).max(12).nullable().optional(),
      origin_country: z.string().max(60).nullable().optional(),
      industry_key: industryParam.optional(),
    });
    const body = schema.parse(request.body);
    return withTenant(request.user.tenant_id, async trx => {
      if (body.industry_key) {
        // Equipment keeps the industry on its passport; both must say the same.
        const passport = (await sql<{ industry_key: string | null }>`select industry_key from gulax_assets where tenant_id = ${request.user.tenant_id} and vehicle_record_id = ${id}`.execute(trx)).rows[0];
        if (passport && passport.industry_key !== body.industry_key) throw Object.assign(new Error('This unit has an equipment record, so its industry is set there'), { statusCode: 409 });
      }
      const [updated] = await trx.updateTable('finance_vehicle_records')
        .set({ ...body, updated_at: new Date() } as any)
        .where('id', '=', id).where('tenant_id', '=', request.user.tenant_id)
        .returningAll().execute();
      if (!updated) throw { statusCode: 404, message: 'Vehicle not found' };
      return updated;
    });
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Job Cards — direct creation and lifecycle, independent of estimates
  // ═══════════════════════════════════════════════════════════════════

  fastify.post('/job-cards', async (request, reply) => {
    const schema = z.object({
      vehicle_id: z.string().uuid().optional(),
      // Instead of vehicle_id: equipment from the register, which gets its workshop record here.
      asset_id: z.string().uuid().optional(),
      // Defaults to the vehicle's owner; one of the two is required.
      customer_id: z.string().uuid().optional(),
      reported_fault: z.string().trim().min(1),
      mileage_in: z.number().int().nonnegative().optional(),
      bay_number: z.string().optional(),
      technician_id: z.string().uuid().optional(),
      estimated_hours: z.number().nonnegative().optional(),
      currency: z.string().length(3).default('TZS'),
      // What the standalone Gulax check-in records (migration 941).
      diagnosis: z.string().optional(),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
      fuel_level: z.number().int().min(0).max(100).optional(),
      checkin_items: z.unknown().optional(),
      scratch_map: z.unknown().optional(),
      inspection: z.unknown().optional(),
      insurance_company: z.string().optional(),
      insurance_policy_no: z.string().optional(),
      insurance_cover: z.string().optional(),
      insurance_expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    });
    const input = schema.parse(request.body);
    return withTenant(request.user.tenant_id, async trx => {
      const body = { ...input, vehicle_id: await resolveUnit(trx, request.user.tenant_id, input) };
      const vehicle = await trx.selectFrom('finance_vehicle_records').select(['id', 'registration', 'customer_id'])
        .where('id', '=', body.vehicle_id).where('tenant_id', '=', request.user.tenant_id).executeTakeFirst();
      if (!vehicle) throw { statusCode: 404, message: 'Vehicle not found' };
      const customerId = body.customer_id ?? vehicle.customer_id;
      if (!customerId) throw Object.assign(new Error('Choose the customer this job is for (the vehicle has no owner on file).'), { statusCode: 400 });

      // MAX, not COUNT: a deleted or concurrent work order must never hand out
      // a number twice (the GL entry-number collision had the same cause).
      const ref = await nextInSeries(trx, request.user.tenant_id, 'wo');

      const [work] = await trx.insertInto('finance_industry_work')
        .values({
          tenant_id: request.user.tenant_id, industry: 'automotive' as any, reference: ref,
          name: `Job card for ${vehicle.registration}`, customer_id: customerId, currency: body.currency,
          budget: 0, due_date: null, specifications: JSON.stringify({}) as any,
          status: 'active' as any, created_by: request.user.sub,
        })
        .returningAll().execute();

      const [jobCard] = await trx.insertInto('finance_job_cards')
        .values({
          tenant_id: request.user.tenant_id, work_id: work.id, vehicle_id: body.vehicle_id,
          mileage_in: body.mileage_in ?? null, reported_fault: body.reported_fault,
          bay_number: body.bay_number ?? null, technician_id: body.technician_id ?? null,
          estimated_hours: body.estimated_hours ?? null,
          diagnosis: body.diagnosis ?? null, priority: body.priority ?? 'normal', fuel_level: body.fuel_level ?? null,
          checkin_items: body.checkin_items === undefined ? null : JSON.stringify(body.checkin_items),
          scratch_map: body.scratch_map === undefined ? null : JSON.stringify(body.scratch_map),
          inspection: body.inspection === undefined ? null : JSON.stringify(body.inspection),
          insurance_company: body.insurance_company ?? null, insurance_policy_no: body.insurance_policy_no ?? null,
          insurance_cover: body.insurance_cover ?? null, insurance_expiry: body.insurance_expiry ?? null,
        } as any)
        .returningAll().execute();

      reply.status(201);
      return jobCard;
    });
  });

  fastify.patch('/job-cards/:id/status', async (request) => {
    const { id } = request.params as { id: string };
    const schema = z.object({ status: z.enum(JOB_CARD_STATUSES), mileage_out: z.number().int().nonnegative().optional() });
    const body = schema.parse(request.body);
    return withTenant(request.user.tenant_id, async trx => {
      const current = await trx.selectFrom('finance_job_cards').select(['status', 'work_id'])
        .where('id', '=', id).where('tenant_id', '=', request.user.tenant_id).forUpdate().executeTakeFirst();
      if (!current) throw { statusCode: 404, message: 'Job card not found' };
      if (!JOB_CARD_TRANSITIONS[current.status]?.includes(body.status)) {
        throw Object.assign(new Error(`Cannot transition from ${current.status} to ${body.status}`), { statusCode: 422 });
      }
      if (body.status === 'cancelled') {
        const billed = await trx.selectFrom('finance_industry_work_lines').select('id')
          .where('tenant_id', '=', request.user.tenant_id).where('work_id', '=', current.work_id).where('invoice_id', 'is not', null).executeTakeFirst();
        if (billed) throw Object.assign(new Error('Part of this job is already invoiced; credit the invoice instead of cancelling.'), { statusCode: 409 });
      }
      if (body.status === 'delivered') await assertInvoicedForDelivery(trx, request.user.tenant_id, current.work_id);
      const updates: Record<string, unknown> = { status: body.status, updated_at: new Date() };
      if (body.status === 'ready') updates.completed_at = new Date();
      if (body.status === 'delivered') updates.delivered_at = new Date();
      if (body.status === 'cancelled') updates.cancelled_at = new Date();
      if (body.mileage_out !== undefined) updates.mileage_out = body.mileage_out;

      const [updated] = await trx.updateTable('finance_job_cards')
        .set(updates as any)
        .where('id', '=', id).where('tenant_id', '=', request.user.tenant_id)
        .returningAll().execute();
      // The technician on the card hears when someone else moves it — a card
      // sent back to "diagnosing" or cleared to "in progress" is their cue.
      if (updated?.technician_id && updated.technician_id !== request.user.sub) {
        const stage = String(body.status).replace(/_/g, ' ');
        await NotificationService.createNotificationInTrx(trx, {
          tenantId: request.user.tenant_id, userId: updated.technician_id, app: 'gulax', type: 'task',
          title: `Job card moved to ${stage}`,
          message: updated.reported_fault ? String(updated.reported_fault).slice(0, 160) : undefined,
          link: '/gulax/job-cards', entityType: 'job_card', entityId: updated.id,
        });
      }
      return updated;
    });
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Billing — invoice a job card's approved work lines (labour + parts)
  // ═══════════════════════════════════════════════════════════════════

  fastify.post('/job-cards/:id/bill', async (request, reply) => {
    const { id } = request.params as { id: string };
    // The Gulax workshop flow is "add labour and parts, then invoice": with
    // approve_open_lines the billing user approves the card's open lines as
    // part of invoicing, recorded as their approval (approved_by/approved_at).
    // include_yard: a yard visit linked to this job card adds its parking so far and completed washes,
    // and is marked billed on this invoice (so the yard never bills it again).
    const opts = z.object({ approve_open_lines: z.boolean().default(false), include_yard: z.boolean().default(true) }).parse(request.body ?? {});
    return withTenant(request.user.tenant_id, async trx => {
      // Row lock: two "Create invoice" clicks (or a client retry after a
      // timeout) are serialised here, and the second finds no unbilled lines
      // left (prepareIndustryBilling) instead of raising a second invoice.
      const jobCard = await trx.selectFrom('finance_job_cards')
        .where('id', '=', id).where('tenant_id', '=', request.user.tenant_id)
        .select(['id', 'work_id', 'status']).forUpdate().executeTakeFirst();
      if (!jobCard) throw { statusCode: 404, message: 'Job card not found' };
      if (jobCard.status === 'cancelled') throw Object.assign(new Error('A cancelled job card cannot be invoiced.'), { statusCode: 409 });
      if (opts.approve_open_lines) {
        await trx.updateTable('finance_industry_work_lines')
          .set({ approved: true, approved_by: request.user.sub, approved_at: new Date() })
          .where('tenant_id', '=', request.user.tenant_id).where('work_id', '=', jobCard.work_id)
          .where('approved', '=', false).where('invoice_id', 'is', null).execute();
      }

      // The yard visit is read first, so a job whose only charges are parking and washes can still be invoiced.
      const work = await trx.selectFrom('finance_industry_work').select(['currency'])
        .where('tenant_id', '=', request.user.tenant_id).where('id', '=', jobCard.work_id).executeTakeFirst();
      const workCurrency = work?.currency ?? 'TZS';

      // The linked yard visit (same currency only), locked so the yard's own settle can't bill it at the same time.
      let yard: { visitId: string; washIds: string[]; items: { name: string; unit: string; rate: number; qty: number; line_group: string; currency: string }[] } | null = null;
      if (opts.include_yard) {
        const v = (await sql<any>`select * from gulax_visits where tenant_id = ${request.user.tenant_id} and job_card_id = ${id}
          and invoice_id is null and status <> 'cancelled' order by created_at desc limit 1 for update`.execute(trx)).rows[0];
        if (v) {
          const own = await yardLinesForVisit(trx, request.user.tenant_id, v);
          const cur = own.tariff?.currency ?? workCurrency;
          if (own.lines.length && cur === workCurrency) {
            yard = { visitId: v.id, washIds: own.washIds, items: own.lines.map(l => ({ name: l.name, unit: l.unit ?? 'item', rate: l.rate, qty: l.qty, line_group: l.line_group ?? v.visit_number, currency: workCurrency })) };
          }
        }
      }
      const billing = await prepareIndustryBilling(trx, request.user.tenant_id, jobCard.work_id, { allowEmpty: true });
      if (!billing.items.length && !yard) {
        throw Object.assign(new Error('Nothing to invoice: this job card has no labour or parts lines left to bill.'), { statusCode: 409 });
      }
      const items = [...billing.items, ...(yard?.items ?? [])];

      const invoiceNumber = (await getNextCustomerDocNumber(trx, request.user.tenant_id, billing.customer.id))
        || await getNextDocNumber(trx, request.user.tenant_id, 'invoice');
      const inv = await trx.insertInto('sales_invoices').values({
        tenant_id: request.user.tenant_id, invoice_number: invoiceNumber,
        customer_id: billing.customer.id, client_address: JSON.stringify([]),
        currency: billing.work.currency, exchange_rate: 1, status: 'Unpaid', received: 0, version: 1,
        notes: `Job card for ${billing.work.reference}.`, created_by: request.user.sub,
      }).returningAll().executeTakeFirstOrThrow();

      // The workspace's default sales tax treatment, as POST /v1/invoices
      // applies it. Job-card invoices used to be written at a hard-coded 0%
      // with no treatment, and their journal credited the gross to revenue
      // with nothing to VAT output: a VAT-registered garage under-charged
      // and under-declared on every job. A workspace with no default code
      // still gets 0% (and no treatment), exactly as before.
      const taxCode = await defaultTaxCode(trx, request.user.tenant_id, 'SALES');
      const taxPct = taxCode ? Number(taxCode.rate) : 0;
      const lineRows = items.map((item, idx) => ({
        invoice_id: inv.id, name: item.name.slice(0, 300), unit: item.unit, rate: item.rate,
        qty: item.qty, tax_pct: taxPct, tax_code_id: taxCode?.id ?? null,
        line_group: item.line_group, currency: item.currency, sort_order: idx,
      }));
      await trx.insertInto('sales_invoice_lines').values(lineRows).execute();

      const grandTotal = invoiceGrandTotal(lineRows, billing.work.currency, 1);
      if (grandTotal > 0) {
        await GLService.post(request.user.tenant_id, {
          entryDate: new Date().toISOString(),
          description: `Job card invoice: ${billing.work.reference}`,
          reference: invoiceNumber, sourceModule: 'AR', sourceId: inv.id, createdBy: request.user.sub,
          // Same key as an invoice issued from FinOps, so it can never post twice.
          postingKey: `ar.invoice:${inv.id}`,
          lines: invoiceJournalLines(grandTotal, invoiceNetAndTax(lineRows, billing.work.currency, 1), null, jobCard.work_id, billing.work.currency, 1),
        }, trx);
      }

      await attachIndustryInvoice(trx, request.user.tenant_id, jobCard.work_id, billing.lines.map(line => line.id), inv.id);
      if (yard) {
        // Wash deposits already taken count as payments on this invoice (once each), as the yard's own settle does.
        for (const d of await markYardBilled(trx, request.user.tenant_id, yard.visitId, yard.washIds, inv.id)) {
          await recordInvoicePayment(trx, request.user.tenant_id, inv.id, { amount: d.amount, method: 'deposit', paymentDate: new Date().toISOString().slice(0, 10), note: `Wash deposit ${d.id}`, requestKey: `wash-deposit-${d.id}`, actorId: request.user.sub, actorName: 'Gulax' } as any);
        }
      }

      reply.status(201);
      return { invoice: inv, job_card_id: id, yard_lines: yard?.items.length ?? 0 };
    });
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Insurance — policies and claims (reuses the generic finance_insurance_*
  //  tables with policy_type = 'motor', the same way estimates/warranty
  //  reuse finance_industry_work rather than a Gulax-only schema)
  // ═══════════════════════════════════════════════════════════════════

  fastify.post('/insurance/policies', async (request, reply) => {
    const schema = z.object({
      vehicle_id: z.string().uuid(),
      // Defaults to the vehicle's owner (migration 943 stores both on the policy).
      customer_id: z.string().uuid().optional(),
      policy_number: z.string().trim().min(1),
      // Defaults to the customer's name.
      holder_name: z.string().trim().min(1).optional(),
      insurer_name: z.string().trim().min(1).max(200).optional(),
      cover_type: z.enum(['comprehensive', 'tpft', 'tpo', 'act_only']).default('comprehensive'),
      addons: z.array(z.string().max(60)).max(30).default([]),
      holder_contact: z.string().optional(),
      coverage_start: z.string(),
      coverage_end: z.string(),
      sum_insured: z.number().nonnegative(),
      premium_amount: z.number().nonnegative(),
      premium_frequency: z.enum(['monthly', 'quarterly', 'semi_annual', 'annual', 'single']).default('annual'),
      currency: z.string().length(3).default('TZS'),
      deductible: z.number().nonnegative().optional(),
      underwriter_notes: z.string().optional(),
    });
    const body = schema.parse(request.body);
    return withTenant(request.user.tenant_id, async trx => {
      const vehicle = await trx.selectFrom('finance_vehicle_records').select(['id', 'customer_id'])
        .where('id', '=', body.vehicle_id).where('tenant_id', '=', request.user.tenant_id).executeTakeFirst();
      if (!vehicle) throw { statusCode: 404, message: 'Vehicle not found' };
      const customerId = body.customer_id ?? vehicle.customer_id;
      if (!customerId) throw Object.assign(new Error('Choose the policy holder (the vehicle has no owner on file).'), { statusCode: 400 });
      const customer = await trx.selectFrom('customers').select(['id', 'name'])
        .where('id', '=', customerId).where('tenant_id', '=', request.user.tenant_id).executeTakeFirst();
      if (!customer) throw { statusCode: 404, message: 'Customer not found' };

      // A policy needs a finance_industry_work parent the same way a job
      // card does; it doesn't correspond to an active repair job, so it
      // gets its own lightweight header rather than piggybacking a real job.
      // MAX, not COUNT (see the job-card numbering note).
      const [{ last }] = await trx.selectFrom('finance_industry_work')
        .where('tenant_id', '=', request.user.tenant_id).where('industry', '=', 'automotive' as any)
        .where('reference', '~', '^INS-[0-9]+$')
        .select(sql<number>`coalesce(max(substring(reference from 5)::int), 0)`.as('last')).execute();
      const [work] = await trx.insertInto('finance_industry_work')
        .values({
          tenant_id: request.user.tenant_id, industry: 'automotive' as any,
          reference: `INS-${String(Number(last) + 1).padStart(5, '0')}`,
          name: `Insurance policy ${body.policy_number}`, customer_id: customerId,
          currency: body.currency, budget: 0, due_date: null, specifications: JSON.stringify({ vehicle_id: body.vehicle_id }) as any,
          status: 'active' as any, created_by: request.user.sub,
        })
        .returningAll().execute();

      const [policy] = await trx.insertInto('finance_insurance_policies')
        .values({
          tenant_id: request.user.tenant_id, work_id: work.id,
          policy_number: body.policy_number, policy_type: 'motor',
          holder_name: body.holder_name ?? customer.name, holder_contact: body.holder_contact ?? null,
          vehicle_id: vehicle.id, customer_id: customerId, insurer_name: body.insurer_name ?? null,
          cover_type: body.cover_type, addons: JSON.stringify(body.addons) as any,
          coverage_start: body.coverage_start, coverage_end: body.coverage_end,
          sum_insured: body.sum_insured, premium_amount: body.premium_amount,
          premium_frequency: body.premium_frequency as any, currency: body.currency,
          deductible: body.deductible ?? 0, status: 'active' as any,
          underwriter_notes: body.underwriter_notes ?? null,
        })
        .returningAll().execute();
      reply.status(201);
      return policy;
    });
  });

  fastify.post('/insurance/claims', async (request, reply) => {
    const schema = z.object({
      policy_id: z.string().uuid(),
      incident_date: z.string(),
      description: z.string().trim().min(1),
      // The workshop's estimate when the claim is lodged; 0 until assessed.
      claim_amount: z.number().nonnegative().default(0),
      // Migration 943: the workshop's view of the claim.
      vehicle_id: z.string().uuid().optional(),
      job_card_id: z.string().uuid().optional(),
      incident_type: z.string().trim().max(60).default('accident'),
      adjuster_name: z.string().trim().max(200).optional(),
      notes: z.string().max(5000).optional(),
    });
    const body = schema.parse(request.body);
    return withTenant(request.user.tenant_id, async trx => {
      const tenantId = request.user.tenant_id;
      const policy = await trx.selectFrom('finance_insurance_policies').select(['id', 'vehicle_id'])
        .where('id', '=', body.policy_id).where('tenant_id', '=', tenantId).executeTakeFirst();
      if (!policy) throw { statusCode: 404, message: 'Policy not found' };
      const vehicleId = body.vehicle_id ?? policy.vehicle_id;
      if (body.vehicle_id) {
        const v = await trx.selectFrom('finance_vehicle_records').select('id').where('id', '=', body.vehicle_id).where('tenant_id', '=', tenantId).executeTakeFirst();
        if (!v) throw { statusCode: 404, message: 'Vehicle not found' };
      }
      if (body.job_card_id) {
        const j = await trx.selectFrom('finance_job_cards').select('id').where('id', '=', body.job_card_id).where('tenant_id', '=', tenantId).executeTakeFirst();
        if (!j) throw { statusCode: 404, message: 'Job card not found' };
      }

      const [{ last }] = await trx.selectFrom('finance_insurance_claims')
        .where('tenant_id', '=', tenantId).where('claim_number', '~', '^CLM-[0-9]+$')
        .select(sql<number>`coalesce(max(substring(claim_number from 5)::int), 0)`.as('last')).execute();
      const [claim] = await trx.insertInto('finance_insurance_claims')
        .values({
          tenant_id: tenantId, policy_id: body.policy_id,
          claim_number: `CLM-${String(Number(last) + 1).padStart(5, '0')}`,
          incident_date: body.incident_date, description: body.description,
          claim_amount: body.claim_amount, status: 'reported' as any,
          vehicle_id: vehicleId ?? null, job_card_id: body.job_card_id ?? null,
          incident_type: body.incident_type, adjuster_name: body.adjuster_name ?? null, notes: body.notes ?? null,
        })
        .returningAll().execute();
      reply.status(201);
      return claim;
    });
  });

  fastify.patch('/insurance/claims/:id/review', async (request) => {
    const { id } = request.params as { id: string };
    const schema = z.object({
      status: z.enum(INSURANCE_CLAIM_STATUSES),
      approved_amount: z.number().nonnegative().optional(),
      denial_reason: z.string().optional(),
      adjuster_name: z.string().trim().max(200).optional(),
      notes: z.string().max(5000).optional(),
    });
    const body = schema.parse(request.body);
    return withTenant(request.user.tenant_id, async trx => {
      const current = await trx.selectFrom('finance_insurance_claims').select('status')
        .where('id', '=', id).where('tenant_id', '=', request.user.tenant_id).executeTakeFirst();
      if (!current) throw { statusCode: 404, message: 'Claim not found' };
      if (!INSURANCE_CLAIM_TRANSITIONS[current.status]?.includes(body.status)) {
        throw { statusCode: 422, message: `Cannot transition from ${current.status} to ${body.status}` };
      }
      const updates: Record<string, unknown> = { status: body.status };
      if (body.approved_amount !== undefined) {
        updates.approved_amount = body.approved_amount;
        updates.net_payable_amount = body.approved_amount;
      }
      if (body.denial_reason) updates.denial_reason = body.denial_reason;
      if (body.adjuster_name) updates.adjuster_name = body.adjuster_name;
      if (body.notes !== undefined) updates.notes = body.notes;
      if (body.status === 'investigating') updates.inspected_at = new Date();
      if (body.status === 'settled') updates.settlement_date = new Date().toISOString().slice(0, 10);
      updates.updated_at = new Date();

      const [updated] = await trx.updateTable('finance_insurance_claims')
        .set(updates as any)
        .where('id', '=', id).where('tenant_id', '=', request.user.tenant_id)
        .returningAll().execute();
      return updated;
    });
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Warranty Claims
  // ═══════════════════════════════════════════════════════════════════

  fastify.post('/warranty', async (request, reply) => {
    const schema = z.object({
      vehicle_id: z.string().uuid().optional(),
      // Instead of vehicle_id: equipment from the register, which gets its workshop record here.
      asset_id: z.string().uuid().optional(),
      job_card_id: z.string().uuid().optional(),
      claim_type: z.enum(['parts', 'labour', 'both']).default('both'),
      description: z.string().trim().min(1),
      claimed_amount: z.number().positive(),
      supplier_name: z.string().optional(),
      supplier_ref: z.string().optional(),
      warranty_start: z.string().optional(),
      warranty_end: z.string().optional(),
      notes: z.string().optional(),
    });
    const input = schema.parse(request.body);

    return withTenant(request.user.tenant_id, async (trx) => {
      const body = { ...input, vehicle_id: await resolveUnit(trx, request.user.tenant_id, input) };
      // Foreign keys don't see row-level security: check ownership explicitly.
      const veh = await trx.selectFrom('finance_vehicle_records').select('id').where('tenant_id', '=', request.user.tenant_id).where('id', '=', body.vehicle_id).executeTakeFirst();
      if (!veh) throw { statusCode: 404, message: 'Vehicle not found' };
      if (body.job_card_id) {
        const jc = await trx.selectFrom('finance_job_cards').select('id').where('tenant_id', '=', request.user.tenant_id).where('id', '=', body.job_card_id).executeTakeFirst();
        if (!jc) throw { statusCode: 404, message: 'Job card not found' };
      }
      // MAX-based under a lock (a count-based number repeats after any gap).
      await sql`select pg_advisory_xact_lock(hashtext(${'gulax_wc_no:' + request.user.tenant_id}))`.execute(trx);
      const { n } = (await sql<{ n: number }>`select coalesce(max(substring(claim_number from ${4}::int)::int), 0) + 1 as n from gulax_warranty_claims
        where tenant_id = ${request.user.tenant_id} and claim_number ~ '^WC-[0-9]+$'`.execute(trx)).rows[0];
      const claimNumber = `WC-${String(n).padStart(5, '0')}`;

      const [claim] = await trx.insertInto('gulax_warranty_claims')
        .values({
          tenant_id: request.user.tenant_id,
          claim_number: claimNumber,
          vehicle_id: body.vehicle_id,
          job_card_id: body.job_card_id ?? null,
          claim_type: body.claim_type as any,
          status: 'submitted' as any,
          description: body.description,
          claimed_amount: body.claimed_amount,
          supplier_name: body.supplier_name ?? null,
          supplier_ref: body.supplier_ref ?? null,
          warranty_start: body.warranty_start ?? null,
          warranty_end: body.warranty_end ?? null,
          notes: body.notes ?? null,
          submitted_by: request.user.sub,
        })
        .returningAll()
        .execute();
      reply.status(201);
      return claim;
    });
  });

  fastify.get('/warranty/:id', async (request) => {
    const { id } = request.params as { id: string };
    return withTenant(request.user.tenant_id, async (trx) => {
      const row = await trx.selectFrom('gulax_warranty_claims')
        .where('id', '=', id)
        .where('tenant_id', '=', request.user.tenant_id)
        .selectAll()
        .executeTakeFirst();
      if (!row) throw { statusCode: 404, message: 'Warranty claim not found' };
      return row;
    });
  });

  fastify.patch('/warranty/:id/review', async (request) => {
    const { id } = request.params as { id: string };
    const schema = z.object({
      status: z.enum(WARRANTY_STATUSES),
      approved_amount: z.number().nonnegative().optional(),
      notes: z.string().optional(),
    });
    const body = schema.parse(request.body);

    return withTenant(request.user.tenant_id, async (trx) => {
      const current = await trx.selectFrom('gulax_warranty_claims')
        .where('id', '=', id)
        .where('tenant_id', '=', request.user.tenant_id)
        .select(['status'])
        .executeTakeFirst();
      if (!current) throw { statusCode: 404, message: 'Warranty claim not found' };
      if (body.status === 'settled') {
        throw { statusCode: 422, message: 'Record what was actually recovered with POST /warranty/:id/settle; it posts the money and updates the asset passport' };
      }
      if (!WARRANTY_TRANSITIONS[current.status]?.includes(body.status)) {
        throw { statusCode: 422, message: `Cannot transition from ${current.status} to ${body.status}` };
      }

      const updates: Record<string, unknown> = {
        status: body.status,
        updated_at: new Date(),
      };
      if (body.approved_amount !== undefined) updates.approved_amount = body.approved_amount;
      if (body.notes) updates.notes = body.notes;

      if (['approved', 'partially_approved', 'rejected'].includes(body.status)) {
        updates.reviewed_by = request.user.sub;
        updates.reviewed_at = new Date();
      }
      // 'settled' is only set by POST /warranty/:id/settle, with the money (migration 963).

      const [updated] = await trx.updateTable('gulax_warranty_claims')
        .set(updates as any)
        .where('id', '=', id)
        .where('tenant_id', '=', request.user.tenant_id)
        .returningAll()
        .execute();
      return updated;
    });
  });

  /**
   * Warranty recovery (migration 963): the supplier or manufacturer paid. Posts Dr the cash/bank
   * account, Cr 5000 Direct Purchase & Service Costs, and when the vehicle's passport belongs to
   * this workspace (no owner customer), adds a 'recovery' line that lowers its lifetime cost.
   * Once per claim; a retry returns the settled claim.
   */
  fastify.post('/warranty/:id/settle', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({
      recovered_amount: z.number().positive().max(1e12),
      received_into: z.string().regex(/^\d{4}$/).optional(),
      recovered_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      reference: z.string().trim().max(120).optional(),
    }).parse(request.body);
    if (!['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN', 'FINANCE'].includes(String(request.user.role))) {
      throw { statusCode: 403, message: 'Settling a warranty recovery needs finance rights or a manager' };
    }
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const claim = await trx.selectFrom('gulax_warranty_claims').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!claim) throw { statusCode: 404, message: 'Warranty claim not found' };
      if (claim.status === 'settled' && claim.recovery_journal_id) return { claim, replayed: true };
      if (!['approved', 'partially_approved'].includes(claim.status)) throw { statusCode: 409, message: `Only an approved claim can be settled (this one is ${claim.status})` };
      const cap = Number(claim.approved_amount ?? claim.claimed_amount);
      if (body.recovered_amount > cap + 0.005) throw { statusCode: 400, message: `More than the approved amount (${cap}) can't be recovered on this claim` };
      const into = await moneyAccount(trx, tenantId, body.received_into, 'The account the recovery went into');
      const on = body.recovered_on ?? new Date().toISOString().slice(0, 10);
      const journal = await GLService.post(tenantId, {
        entryDate: new Date(`${on}T12:00:00Z`).toISOString(), description: `Warranty recovery ${claim.claim_number}${claim.supplier_name ? ` from ${claim.supplier_name}` : ''}`,
        reference: body.reference ?? claim.supplier_ref ?? claim.claim_number, sourceModule: 'EXPENSE', sourceId: claim.id, createdBy: request.user.sub,
        postingKey: `warranty.recovery:${claim.id}`,
        lines: [
          { accountCode: into, debit: body.recovered_amount, credit: 0, description: `Recovered ${claim.claim_number}`, dimensions: { warranty_claim_id: claim.id } },
          { accountCode: '5000', debit: 0, credit: body.recovered_amount, description: `Warranty recovery ${claim.claim_number}`, dimensions: { warranty_claim_id: claim.id } },
        ],
      }, trx);
      // The workspace's own passport for this vehicle, if any (a customer's vehicle isn't our cost).
      const passport = (await sql<any>`select id from gulax_assets where tenant_id = ${tenantId} and vehicle_record_id = ${claim.vehicle_id} and owner_customer_id is null limit 1`.execute(trx)).rows[0];
      let costId: string | null = null;
      if (passport) {
        const raw = (await sql<any>`select settings from tenant_settings where tenant_id = ${tenantId}`.execute(trx)).rows[0]?.settings;
        const st = typeof raw === 'string' ? JSON.parse(raw) : raw ?? {};
        const home = String(st?.company?.currency ?? claim.currency ?? 'TZS').toUpperCase();
        costId = (await sql<any>`insert into gulax_asset_costs (tenant_id, asset_id, cost_date, category, amount, currency, fx_rate, excludes_from_tco, source_doc_type, source_doc_id, notes, created_by)
          values (${tenantId}, ${passport.id}, ${on}::date, 'recovery', ${body.recovered_amount}, ${home}, 1, false, 'warranty_claim', ${claim.id},
            ${`Warranty recovery ${claim.claim_number}`}, ${request.user.sub}) returning id`.execute(trx)).rows[0].id;
      }
      const updated = await trx.updateTable('gulax_warranty_claims').set({
        status: 'settled', settled_at: new Date(), updated_at: new Date(), recovered_amount: body.recovered_amount, recovered_on: on, recovered_into: into,
        recovery_reference: body.reference ?? null, recovery_journal_id: journal, recovery_asset_cost_id: costId,
      } as any).where('tenant_id', '=', tenantId).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      return { claim: updated, replayed: false, passport_credited: Boolean(passport) };
    });
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Parts issue — bridge Gulax job cards to Inventory stock movements
  // ═══════════════════════════════════════════════════════════════════

  // An issue = stock out + a billable material line + the link row (migration
  // 946), in one transaction. request_key replays return the first issue.
  fastify.post('/job-cards/:jobCardId/issue-part', async (request, reply) => {
    const { jobCardId } = z.object({ jobCardId: z.string().uuid() }).parse(request.params);
    const body = issueSchema.parse(request.body);
    const meta = lineMetaSchema.parse(request.body ?? {});
    const out = await withTenant(request.user.tenant_id, trx => issuePartToJob(trx, request.user.tenant_id, request.user, jobCardId, body, meta));
    reply.status(out.replayed ? 200 : 201);
    return out;
  });

  /** Return an issued part to stock; its not-yet-invoiced line is removed. */
  fastify.post('/job-cards/:jobCardId/issue-part/:issueId/return', async (request) => {
    const { jobCardId, issueId } = z.object({ jobCardId: z.string().uuid(), issueId: z.string().uuid() }).parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const issue = await trx.selectFrom('gulax_job_part_issues').selectAll()
        .where('tenant_id', '=', tenantId).where('id', '=', issueId).where('job_card_id', '=', jobCardId).forUpdate().executeTakeFirst();
      if (!issue) throw { statusCode: 404, message: 'Issued part not found' };
      if (issue.returned_at) return { issue: await issueRow(trx, tenantId, issue.id), replayed: true };
      if (issue.work_line_id) {
        const line = await trx.selectFrom('finance_industry_work_lines').select(['invoice_id']).where('tenant_id', '=', tenantId).where('id', '=', issue.work_line_id).executeTakeFirst();
        if (line?.invoice_id) throw { statusCode: 409, message: 'This part is already invoiced; raise a credit note instead' };
      }
      const ret = await InventoryService.recordMovement(trx, tenantId, {
        actorId: request.user.sub, movementType: 'return', itemId: issue.inventory_item_id, toLocationId: issue.location_id,
        enteredQty: Number(issue.quantity), enteredUom: issue.uom, batchNo: issue.batch_no,
        reference: `Returned from job card`, workId: issue.work_id,
      });
      if (issue.work_line_id) await trx.deleteFrom('finance_industry_work_lines').where('tenant_id', '=', tenantId).where('id', '=', issue.work_line_id).where('invoice_id', 'is', null).execute();
      await trx.updateTable('gulax_job_part_issues').set({ return_movement_id: ret.id as any, returned_at: new Date(), work_line_id: null })
        .where('tenant_id', '=', tenantId).where('id', '=', issue.id).execute();
      return { issue: await issueRow(trx, tenantId, issue.id), replayed: false };
    });
  });

  fastify.get('/job-cards/:jobCardId/parts', async (request) => {
    const { jobCardId } = z.object({ jobCardId: z.string().uuid() }).parse(request.params);
    const tenantId = request.user.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const jc = await trx.selectFrom('finance_job_cards').select('id').where('tenant_id', '=', tenantId).where('id', '=', jobCardId).executeTakeFirst();
      if (!jc) throw { statusCode: 404, message: 'Job card not found' };
      const parts = await trx.selectFrom('gulax_job_part_issues as g')
        .innerJoin('inventory_items as ii', 'ii.id', 'g.inventory_item_id')
        .leftJoin('products as p', join => join.onRef('p.id', '=', 'g.product_id').on('p.tenant_id', '=', tenantId))
        .selectAll('g').select(['ii.name as item_name', 'ii.sku', 'p.code as part_number', 'p.name as product_name'])
        .where('g.tenant_id', '=', tenantId).where('g.job_card_id', '=', jobCardId).orderBy('g.created_at', 'desc').limit(500).execute();
      return { parts };
    });
  });
}
