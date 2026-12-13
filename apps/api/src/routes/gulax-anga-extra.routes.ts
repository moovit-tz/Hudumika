import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql, type Transaction } from 'kysely';
import { withTenant, type Database } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { assertCanTransitionAvailability, type Availability } from '../lib/anga-stock-availability.js';
import { assertCanTransitionCondition, type Condition } from '../lib/anga-stock-condition.js';
import { assertCertifiedForShipment } from '../lib/anga-certificate-gate.js';

/**
 * ANGA endpoints the Gulax app needs that the first port (744/745 routes)
 * didn't have: single-record reads/edits/deletes, stock-unit create/edit, and
 * the full four-axis stock transition with the Gulax gates:
 *   - QUARANTINE → AVAILABLE needs quality sign-off (ADMIN and above);
 *   - a prohibited part can never be shipped (no override exists);
 *   - a part that needs a certificate can't ship without one unless quality
 *     overrides it with a written reason (audited ':override').
 * Writes need MANAGER and above (Gulax's manage:anga); every write is audited
 * in gereji_anga_audit_events. Deletes refuse while anything references the row.
 */

const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const QUALITY = ['ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const isQuality = (r: FastifyRequest) => QUALITY.includes(String(r.user.role));

const OWNERSHIP = ['OWNED', 'CONSIGNMENT', 'CUSTOMER_OWNED', 'LOANED_IN', 'POOL'] as const;
const CUSTOMS = ['DUTY_PAID', 'BONDED', 'FREE_ZONE', 'TEMPORARY_IMPORT', 'IN_TRANSIT', 'EXPORTED', 'DUTY_SUSPENDED_AIRWORTHINESS'] as const;
const CONDITIONS = ['NE', 'NS', 'OH', 'SV', 'IN', 'RP', 'AR', 'US', 'SCRAP'] as const;
const AVAILABILITY = ['AVAILABLE', 'RESERVED', 'ALLOCATED', 'ON_LOAN', 'IN_REPAIR', 'QUARANTINE', 'SOLD', 'SCRAPPED'] as const;

const QUOTE_TRANSITIONS: Record<string, string[]> = {
  draft: ['sent'], sent: ['accepted', 'rejected', 'expired'], accepted: ['converted'],
  rejected: [], expired: [], superseded: [], converted: [],
};
const RFQ_TRANSITIONS: Record<string, string[]> = {
  new: ['sourcing', 'quoted', 'lost', 'expired', 'cancelled'], sourcing: ['quoted', 'lost', 'expired', 'cancelled'],
  quoted: ['won', 'lost', 'expired', 'closed'], won: ['closed'], lost: [], expired: [], closed: [], cancelled: [],
};

const uuid = z.string().uuid();
const idParams = z.object({ id: uuid });
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}(T.*)?$/).nullable().optional();
const toDate = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(v));

async function audit(trx: Transaction<Database>, req: FastifyRequest, entityType: string, entityId: string, action: string, before: unknown, after: unknown, reason?: string | null) {
  await trx.insertInto('gereji_anga_audit_events').values({
    tenant_id: req.user.tenant_id, actor_id: req.user.sub, entity_type: entityType, entity_id: entityId, action,
    before: before == null ? null : JSON.stringify(before), after: after == null ? null : JSON.stringify(after), reason: reason ?? null,
  } as any).execute();
}

async function getOr404<T>(p: Promise<T | undefined>, what: string): Promise<T> {
  const row = await p;
  if (!row) throw { statusCode: 404, message: `${what} not found` };
  return row;
}

/** Throws 409 naming the first table that still points at the row. */
async function assertUnreferenced(trx: Transaction<Database>, tenantId: string, refs: [string, string, string, string][]) {
  for (const [table, column, id, label] of refs) {
    const hit = await sql<{ one: number }>`select 1 as one from ${sql.table(table)} where tenant_id = ${tenantId} and ${sql.ref(column)} = ${id} limit 1`.execute(trx);
    if (hit.rows.length) throw { statusCode: 409, message: `Can't delete: ${label} still refer to it` };
  }
}

export async function gerejiAngaExtraRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireEntitlement('gereji.anga'));
  fastify.addHook('preHandler', async (request, reply) => {
    if (request.method !== 'GET' && !MANAGE.includes(String(request.user.role))) {
      return reply.status(403).send({ error: 'Changing ANGA records needs a manager or above' });
    }
  });
  fastify.setErrorHandler((error: any, _request, reply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: 'Validation failed', details: error.issues });
    if (/^Invalid(Condition|Availability)TransitionError$|^MissingCertificateError$/.test(error?.name ?? '')) return reply.status(409).send({ error: error.message });
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) fastify.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to process the request.' });
  });

  const T = (r: FastifyRequest) => r.user.tenant_id;

  // ── Parts ─────────────────────────────────────────────────────────────
  fastify.get('/parts/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), trx => getOr404(trx.selectFrom('gereji_anga_parts').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst(), 'Part'));
  });
  fastify.delete('/parts/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_parts').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst(), 'Part');
      await assertUnreferenced(trx, T(request), [
        ['gereji_anga_stock_units', 'part_id', id, 'stock units'], ['gereji_anga_quote_items', 'part_id', id, 'quote lines'],
        ['gereji_anga_rfq_items', 'part_id', id, 'RFQ lines'], ['gereji_anga_goods_receipt_lines', 'part_id', id, 'goods receipts'],
      ]);
      await trx.deleteFrom('gereji_anga_part_alternates').where('tenant_id', '=', T(request)).where(eb => eb.or([eb('part_id', '=', id), eb('alternate_part_id', '=', id)])).execute();
      await trx.deleteFrom('gereji_anga_parts').where('tenant_id', '=', T(request)).where('id', '=', id).execute();
      await audit(trx, request, 'anga_part', id, 'delete', before, null);
      return { ok: true };
    });
  });

  // ── Customers ─────────────────────────────────────────────────────────
  fastify.get('/customers/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), trx => getOr404(trx.selectFrom('gereji_anga_customers').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst(), 'Customer'));
  });
  fastify.delete('/customers/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_customers').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst(), 'Customer');
      await assertUnreferenced(trx, T(request), [
        ['gereji_anga_rfqs', 'customer_id', id, 'RFQs'], ['gereji_anga_quotes', 'customer_id', id, 'quotes'],
        ['gereji_anga_aog_cases', 'customer_id', id, 'AOG cases'], ['gereji_anga_aircraft', 'customer_id', id, 'aircraft'],
        ['gereji_anga_hire_reservations', 'customer_id', id, 'hire reservations'],
      ]);
      await trx.deleteFrom('gereji_anga_customers').where('tenant_id', '=', T(request)).where('id', '=', id).execute();
      await audit(trx, request, 'anga_customer', id, 'delete', before, null);
      return { ok: true };
    });
  });

  // ── Suppliers ─────────────────────────────────────────────────────────
  fastify.get('/suppliers/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), async trx => {
      const supplier = await getOr404(trx.selectFrom('gereji_anga_suppliers').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst(), 'Supplier');
      const certifications = await trx.selectFrom('gereji_anga_supplier_certifications').selectAll().where('tenant_id', '=', T(request)).where('supplier_id', '=', id).execute();
      return { ...supplier, certifications };
    });
  });
  fastify.patch('/suppliers/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const body = z.object({
      name: z.string().trim().min(1).max(300).optional(), contact_email: z.string().email().nullable().optional(), contact_phone: z.string().max(60).nullable().optional(),
      approval_status: z.enum(['pending', 'approved', 'suspended', 'rejected', 'expired']).optional(), approval_scope: z.string().max(500).nullable().optional(),
      approval_expiry: optDate, notes: z.string().max(4000).nullable().optional(),
    }).parse(request.body);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_suppliers').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).forUpdate().executeTakeFirst(), 'Supplier');
      // Approving a supplier is a quality decision, like releasing stock.
      if (body.approval_status === 'approved' && before.approval_status !== 'approved' && !isQuality(request)) throw { statusCode: 403, message: 'Approving a supplier needs quality sign-off' };
      const { approval_expiry, ...rest } = body;
      const after = await trx.updateTable('gereji_anga_suppliers').set({ ...rest, ...(approval_expiry !== undefined ? { approval_expiry: toDate(approval_expiry) } : {}), updated_at: new Date() } as any)
        .where('tenant_id', '=', T(request)).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await audit(trx, request, 'anga_supplier', id, 'update', before, after);
      return after;
    });
  });
  fastify.delete('/suppliers/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_suppliers').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst(), 'Supplier');
      await assertUnreferenced(trx, T(request), [['gereji_anga_goods_receipts', 'supplier_id', id, 'goods receipts']]);
      await trx.deleteFrom('gereji_anga_supplier_certifications').where('tenant_id', '=', T(request)).where('supplier_id', '=', id).execute();
      await trx.deleteFrom('gereji_anga_suppliers').where('tenant_id', '=', T(request)).where('id', '=', id).execute();
      await audit(trx, request, 'anga_supplier', id, 'delete', before, null);
      return { ok: true };
    });
  });

  // ── Locations ─────────────────────────────────────────────────────────
  fastify.patch('/locations/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const body = z.object({
      warehouse: z.string().trim().min(1).max(120).optional(), zone: z.string().max(60).nullable().optional(), rack: z.string().max(60).nullable().optional(),
      shelf: z.string().max(60).nullable().optional(), bin: z.string().max(60).nullable().optional(), customs_zone: z.string().max(60).nullable().optional(),
      is_active: z.boolean().optional(),
    }).parse(request.body);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_locations').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst(), 'Location');
      const after = await trx.updateTable('gereji_anga_locations').set({ ...body, updated_at: new Date() } as any).where('tenant_id', '=', T(request)).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await audit(trx, request, 'anga_location', id, 'update', before, after);
      return after;
    });
  });
  fastify.delete('/locations/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_locations').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst(), 'Location');
      await assertUnreferenced(trx, T(request), [['gereji_anga_stock_units', 'location_id', id, 'stock units'], ['gereji_anga_goods_receipt_lines', 'putaway_location_id', id, 'goods receipt lines']]);
      await trx.deleteFrom('gereji_anga_locations').where('tenant_id', '=', T(request)).where('id', '=', id).execute();
      await audit(trx, request, 'anga_location', id, 'delete', before, null);
      return { ok: true };
    });
  });

  // ── Quotes (fields while draft; status by the transition table) ───────
  fastify.patch('/quotes/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const body = z.object({
      status: z.enum(['draft', 'sent', 'accepted', 'rejected', 'expired']).optional(),
      notes: z.string().max(4000).nullable().optional(), valid_until: optDate,
      currency: z.string().length(3).optional(), fx_rate: z.number().positive().optional(), fx_buffer_percent: z.number().min(0).max(100).optional(),
    }).parse(request.body);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_quotes').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).forUpdate().executeTakeFirst(), 'Quote');
      const { status, valid_until, ...fields } = body;
      if (Object.keys(fields).length && before.status !== 'draft') throw { statusCode: 409, message: 'Only a draft quote can be edited; version it instead' };
      if (status && status !== before.status && !QUOTE_TRANSITIONS[before.status]?.includes(status)) throw { statusCode: 422, message: `Cannot move a ${before.status} quote to ${status}` };
      const after = await trx.updateTable('gereji_anga_quotes').set({
        ...fields, ...(valid_until !== undefined ? { valid_until: toDate(valid_until) } : {}), ...(status ? { status } : {}), updated_at: new Date(),
      } as any).where('tenant_id', '=', T(request)).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await audit(trx, request, 'anga_quote', id, status && status !== before.status ? `status:${status}` : 'update', before, after);
      return after;
    });
  });
  fastify.delete('/quotes/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_quotes').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).forUpdate().executeTakeFirst(), 'Quote');
      if (before.status !== 'draft') throw { statusCode: 409, message: 'Only draft quotes can be deleted' };
      await trx.deleteFrom('gereji_anga_quote_items').where('tenant_id', '=', T(request)).where('quote_id', '=', id).execute();
      await trx.deleteFrom('gereji_anga_quotes').where('tenant_id', '=', T(request)).where('id', '=', id).execute();
      await audit(trx, request, 'anga_quote', id, 'delete', before, null);
      return { ok: true };
    });
  });

  // ── RFQs ──────────────────────────────────────────────────────────────
  fastify.patch('/rfqs/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const body = z.object({
      status: z.enum(['new', 'sourcing', 'quoted', 'won', 'lost', 'expired', 'closed', 'cancelled']).optional(),
      customer_id: uuid.nullable().optional(), aircraft_reg: z.string().max(40).nullable().optional(), required_by: optDate,
      aog_flag: z.boolean().optional(), notes: z.string().max(4000).nullable().optional(),
    }).parse(request.body);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_rfqs').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).forUpdate().executeTakeFirst(), 'RFQ');
      if (body.customer_id) await getOr404(trx.selectFrom('gereji_anga_customers').select('id').where('tenant_id', '=', T(request)).where('id', '=', body.customer_id).executeTakeFirst(), 'Customer');
      if (body.status && body.status !== before.status && !RFQ_TRANSITIONS[before.status]?.includes(body.status)) throw { statusCode: 422, message: `Cannot move a ${before.status} RFQ to ${body.status}` };
      const { required_by, ...rest } = body;
      const after = await trx.updateTable('gereji_anga_rfqs').set({ ...rest, ...(required_by !== undefined ? { required_by: toDate(required_by) } : {}), updated_at: new Date() } as any)
        .where('tenant_id', '=', T(request)).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await audit(trx, request, 'anga_rfq', id, body.status && body.status !== before.status ? `status:${body.status}` : 'update', before, after);
      return after;
    });
  });
  fastify.delete('/rfqs/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_rfqs').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst(), 'RFQ');
      await assertUnreferenced(trx, T(request), [['gereji_anga_quotes', 'rfq_id', id, 'quotes'], ['gereji_anga_aog_cases', 'rfq_id', id, 'AOG cases']]);
      await trx.deleteFrom('gereji_anga_rfq_items').where('tenant_id', '=', T(request)).where('rfq_id', '=', id).execute();
      await trx.deleteFrom('gereji_anga_rfqs').where('tenant_id', '=', T(request)).where('id', '=', id).execute();
      await audit(trx, request, 'anga_rfq', id, 'delete', before, null);
      return { ok: true };
    });
  });

  // ── AOG case details (milestones move only by /advance) ───────────────
  fastify.patch('/aog-cases/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const body = z.object({
      aircraft_reg: z.string().max(40).optional(), aircraft_type: z.string().max(80).nullable().optional(), operator: z.string().max(200).nullable().optional(),
      station: z.string().max(60).nullable().optional(), pn_required: z.string().max(200).nullable().optional(),
      criticality: z.enum(['low', 'medium', 'high', 'critical']).optional(), assigned_officer_id: uuid.nullable().optional(),
      target_resolution_at: optDate, notes: z.string().max(4000).nullable().optional(),
    }).strict().parse(request.body);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_aog_cases').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).forUpdate().executeTakeFirst(), 'AOG case');
      if (body.assigned_officer_id) await getOr404(trx.selectFrom('users').select('id').where('tenant_id', '=', T(request)).where('id', '=', body.assigned_officer_id).executeTakeFirst(), 'Officer');
      const { target_resolution_at, ...rest } = body;
      const after = await trx.updateTable('gereji_anga_aog_cases').set({ ...rest, ...(target_resolution_at !== undefined ? { target_resolution_at: toDate(target_resolution_at) } : {}), updated_at: new Date() } as any)
        .where('tenant_id', '=', T(request)).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await audit(trx, request, 'anga_aog_case', id, 'update', before, after);
      return after;
    });
  });

  // ── Stock units ───────────────────────────────────────────────────────
  const lifeFields = {
    tsn_hours: z.number().min(0).nullable().optional(), csn_cycles: z.number().int().min(0).nullable().optional(),
    tso_hours: z.number().min(0).nullable().optional(), cso_cycles: z.number().int().min(0).nullable().optional(),
    last_shop_visit_at: optDate, warranty_expires_at: optDate, shelf_life_expiry: optDate,
  };
  const dateKeys = ['last_shop_visit_at', 'warranty_expires_at', 'shelf_life_expiry'] as const;
  const withDates = (b: Record<string, unknown>) => {
    const out: Record<string, unknown> = { ...b };
    for (const k of dateKeys) if (k in out) out[k] = toDate(out[k] as string | null | undefined);
    return out;
  };

  fastify.post('/stock-units', async (request, reply) => {
    const body = z.object({
      part_id: uuid, serial: z.string().trim().max(120).nullable().optional(), lot_number: z.string().trim().max(120).nullable().optional(),
      quantity: z.number().int().positive().default(1), location_id: uuid.nullable().optional(),
      condition: z.enum(CONDITIONS).default('NE'), ownership: z.enum(OWNERSHIP).default('OWNED'), customs_status: z.enum(CUSTOMS).default('DUTY_PAID'),
      // New stock lands in quarantine until inspected, unless said otherwise.
      availability: z.enum(AVAILABILITY).default('QUARANTINE'), notes: z.string().max(4000).nullable().optional(), ...lifeFields,
    }).parse(request.body);
    return withTenant(T(request), async trx => {
      const part = await getOr404(trx.selectFrom('gereji_anga_parts').select(['id', 'serialised']).where('tenant_id', '=', T(request)).where('id', '=', body.part_id).executeTakeFirst(), 'Part');
      if (part.serialised && !body.serial) throw { statusCode: 400, message: 'This part is serialised: give the serial number' };
      if (part.serialised && body.quantity !== 1) throw { statusCode: 400, message: 'A serialised unit has quantity 1' };
      if (body.location_id) await getOr404(trx.selectFrom('gereji_anga_locations').select('id').where('tenant_id', '=', T(request)).where('id', '=', body.location_id).executeTakeFirst(), 'Location');
      if (body.availability === 'AVAILABLE' && !isQuality(request)) throw { statusCode: 403, message: 'Booking stock straight in as available needs quality sign-off; leave it in quarantine for inspection' };
      if (body.serial) {
        const dup = await trx.selectFrom('gereji_anga_stock_units').select('id').where('tenant_id', '=', T(request)).where('part_id', '=', body.part_id).where('serial', '=', body.serial)
          .where('availability', 'not in', ['SOLD', 'SCRAPPED']).executeTakeFirst();
        if (dup) throw { statusCode: 409, message: `Serial ${body.serial} is already in stock for this part` };
      }
      const unit = await trx.insertInto('gereji_anga_stock_units').values({ tenant_id: T(request), ...withDates(body) } as any).returningAll().executeTakeFirstOrThrow();
      await audit(trx, request, 'anga_stock_unit', unit.id, 'create', null, unit);
      reply.status(201);
      return unit;
    });
  });

  /** Details only: the four status axes move through /transition. */
  fastify.patch('/stock-units/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const raw = (request.body ?? {}) as Record<string, unknown>;
    for (const axis of ['condition', 'ownership', 'customs_status', 'availability']) {
      if (axis in raw) throw { statusCode: 400, message: `${axis} changes through /stock-units/${id}/transition, not an edit` };
    }
    const body = z.object({ location_id: uuid.nullable().optional(), lot_number: z.string().max(120).nullable().optional(), notes: z.string().max(4000).nullable().optional(), ...lifeFields }).strict().parse(raw);
    return withTenant(T(request), async trx => {
      const before = await getOr404(trx.selectFrom('gereji_anga_stock_units').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).forUpdate().executeTakeFirst(), 'Stock unit');
      if (body.location_id) await getOr404(trx.selectFrom('gereji_anga_locations').select('id').where('tenant_id', '=', T(request)).where('id', '=', body.location_id).executeTakeFirst(), 'Location');
      const after = await trx.updateTable('gereji_anga_stock_units').set({ ...withDates(body), updated_at: new Date() } as any).where('tenant_id', '=', T(request)).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await audit(trx, request, 'anga_stock_unit', id, 'update', before, after);
      return after;
    });
  });

  fastify.post('/stock-units/:id/transition', async (request) => {
    const { id } = idParams.parse(request.params);
    const body = z.object({
      axis: z.enum(['condition', 'ownership', 'customs_status', 'availability']),
      to: z.string().min(1).max(60),
      reason: z.string().trim().max(1000).optional(),
      override: z.object({ reason: z.string().trim().min(10, 'Give a written reason of at least 10 characters').max(2000) }).optional(),
    }).parse(request.body);
    return withTenant(T(request), async trx => {
      const unit = await getOr404(trx.selectFrom('gereji_anga_stock_units').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).forUpdate().executeTakeFirst(), 'Stock unit');
      let action = `transition:${body.axis}:${body.to}`;
      let reason = body.reason ?? null;

      if (body.axis === 'condition') {
        if (!(CONDITIONS as readonly string[]).includes(body.to)) throw { statusCode: 400, message: `"${body.to}" is not a declared condition` };
        assertCanTransitionCondition(unit.condition as Condition, body.to as Condition);
      } else if (body.axis === 'ownership') {
        if (!(OWNERSHIP as readonly string[]).includes(body.to)) throw { statusCode: 400, message: `"${body.to}" is not a declared ownership value` };
      } else if (body.axis === 'customs_status') {
        if (!(CUSTOMS as readonly string[]).includes(body.to)) throw { statusCode: 400, message: `"${body.to}" is not a declared customs status` };
      } else {
        if (!(AVAILABILITY as readonly string[]).includes(body.to)) throw { statusCode: 400, message: `"${body.to}" is not a declared availability state` };
        // Nothing leaves quarantine without quality sign-off.
        if (unit.availability === 'QUARANTINE' && body.to === 'AVAILABLE' && !isQuality(request)) throw { statusCode: 403, message: 'Releasing a unit from quarantine needs quality sign-off' };
        assertCanTransitionAvailability(unit.availability as Availability, body.to as Availability);
        if (body.to === 'SOLD') {
          const part = await getOr404(trx.selectFrom('gereji_anga_parts').select(['prohibited', 'certificate_required']).where('tenant_id', '=', T(request)).where('id', '=', unit.part_id).executeTakeFirst(), 'Part');
          // Prohibited items: hard block, no override exists.
          if (part.prohibited) throw { statusCode: 409, message: 'This part is prohibited and cannot ship. No override exists.' };
          if (part.certificate_required) {
            const certs = await trx.selectFrom('gereji_anga_certificates').select(['type', 'expiry_date']).where('tenant_id', '=', T(request)).where('stock_unit_id', '=', id).execute();
            try {
              assertCertifiedForShipment({ certificateRequired: true, certificates: certs.map(c => ({ type: c.type, expiryDate: c.expiry_date })) });
            } catch (e: any) {
              if (e?.name !== 'MissingCertificateError') throw e;
              if (!body.override) throw { statusCode: 409, message: e.message };
              if (!isQuality(request)) throw { statusCode: 403, message: 'Overriding a missing certificate needs quality sign-off' };
              action += ':override';
              reason = body.override.reason;
            }
          }
        }
      }
      const column = body.axis;
      const after = await trx.updateTable('gereji_anga_stock_units').set({ [column]: body.to, updated_at: new Date() } as any)
        .where('tenant_id', '=', T(request)).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      await audit(trx, request, 'anga_stock_unit', id, action, { [column]: (unit as any)[column] }, { [column]: body.to }, reason);
      return after;
    });
  });

  fastify.get('/stock-units/:id/certificates', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), async trx => {
      await getOr404(trx.selectFrom('gereji_anga_stock_units').select('id').where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst(), 'Stock unit');
      return { certificates: await trx.selectFrom('gereji_anga_certificates').selectAll().where('tenant_id', '=', T(request)).where('stock_unit_id', '=', id).orderBy('created_at').execute() };
    });
  });
  fastify.get('/stock-units/:id/trace-chain', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), async trx => {
      await getOr404(trx.selectFrom('gereji_anga_stock_units').select('id').where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst(), 'Stock unit');
      return { links: await trx.selectFrom('gereji_anga_trace_chain_links').selectAll().where('tenant_id', '=', T(request)).where('stock_unit_id', '=', id).orderBy('sequence').execute() };
    });
  });
  fastify.get('/stock-units/:id/audit', async (request) => {
    const { id } = idParams.parse(request.params);
    return withTenant(T(request), async trx => ({
      events: await trx.selectFrom('gereji_anga_audit_events').selectAll().where('tenant_id', '=', T(request)).where('entity_id', '=', id).orderBy('created_at', 'desc').limit(200).execute(),
    }));
  });

  // ── Bulk child lists for the board screens (bounded, newest first) ────
  const bulk = (path: string, table: string, order = 'created_at') => fastify.get(path, async (request) => {
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(5000).default(2000) }).parse(request.query);
    return withTenant(T(request), async trx => ({
      rows: await trx.selectFrom(table as any).selectAll().where('tenant_id', '=', T(request)).orderBy(order as any, 'desc').limit(limit).execute(),
    }));
  });
  bulk('/quote-items', 'gereji_anga_quote_items');
  bulk('/rfq-items', 'gereji_anga_rfq_items');
  bulk('/goods-receipt-lines', 'gereji_anga_goods_receipt_lines');
  bulk('/aog-milestone-events', 'gereji_anga_aog_milestone_events', 'reached_at');
  bulk('/aog-pause-events', 'gereji_anga_aog_pause_events', 'paused_at');
  bulk('/supplier-certifications', 'gereji_anga_supplier_certifications');
  bulk('/certificates', 'gereji_anga_certificates');

  /** People an AOG case can be assigned to (this workspace's active users). */
  fastify.get('/officers', async (request) => withTenant(T(request), async trx => ({
    officers: await trx.selectFrom('users').select(['id', 'name']).where('tenant_id', '=', T(request))
      .where('active', '=', true).orderBy('name').limit(500).execute(),
  })));
}
