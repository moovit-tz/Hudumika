import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant, type Database } from '../db/client.js';
import type { Transaction } from 'kysely';
import { requireEntitlement } from '../middleware/entitlement.js';
import { validateSealReferences } from '../middleware/seal-references.js';
import { rateBandsSchema } from '../lib/tiered-rate.js';
import { pendingCharges, billConsignmentCharges } from '../services/seal-charges.service.js';

// Customer contract tariffs (migration 925) and per-lift service charges.
//
// A tariff is never edited in place once it may have priced an invoice: a
// revision closes the old version the day before the new one starts and
// inserts version + 1, so every draft line can name the exact version it used.
// Lift charges are idempotent through seal_billed_events' unique key: a move
// that has been charged once can never reach a second invoice.

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');
const tariffSchema = z.object({
  compartmentId: uuid,
  ownerId: uuid,
  name: z.string().trim().min(2).max(200),
  billingMethod: z.enum(['flat_per_lot', 'per_cbm', 'per_container']),
  freeDays: z.number().int().min(0).max(365),
  rateBands: rateBandsSchema,
  contractRef: z.string().trim().max(100).nullable().optional(),
  paymentTermsDays: z.number().int().min(0).max(365).nullable().optional(),
  minContainersPerMonth: z.number().int().min(0).nullable().optional(),
  noticeDaysBeforeEta: z.number().int().min(0).max(365).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
  charges: z.array(z.object({
    code: z.string().regex(/^[a-z0-9_]{2,40}$/, 'Use lower-case letters, digits and _'),
    name: z.string().trim().min(2).max(200),
    trigger: z.enum(['gate_in', 'gate_out', 'lift', 'examination', 'dg_container', 'manual']),
    unit: z.enum(['per_container', 'per_consignment']).default('per_container'),
    rate20: z.number().min(0),
    rate40: z.number().min(0).nullable().optional(),
    currency: z.string().regex(/^[A-Z]{3}$/),
  })).max(60).default([]).superRefine((rows, ctx) => {
    const seen = new Set<string>();
    for (const r of rows) { if (seen.has(r.code)) ctx.addIssue({ code: 'custom', message: `Charge code "${r.code}" is used twice.` }); seen.add(r.code); }
  }),
  handlingFeeFlat: z.number().min(0).default(0),
  liftFee: z.number().min(0).default(0),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code.'),
  effectiveFrom: day,
  effectiveTo: day.nullable().optional(),
});
const reviseSchema = tariffSchema.omit({ compartmentId: true, ownerId: true });

function bad(reply: any, err: any) {
  if (err instanceof z.ZodError) return reply.status(400).send({ error: err.issues.map(i => `${i.path.join('.') || 'Request'}: ${i.message}`).join(' ') });
  if (err?.statusCode) return reply.status(err.statusCode).send({ error: err.message });
  if (err?.code === '23505') return reply.status(409).send({ error: 'These moves were billed by another request a moment ago. Reload to see the invoice.' });
  return reply.status(500).send({ error: err?.message ?? 'Unexpected error' });
}
const httpError = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

async function insertCharges(trx: Transaction<Database>, tenantId: string, tariffId: string, charges: z.infer<typeof tariffSchema>['charges']) {
  if (!charges.length) return;
  await trx.insertInto('seal_tariff_charges').values(charges.map((c, i) => ({
    tenant_id: tenantId, tariff_id: tariffId, code: c.code, name: c.name, trigger: c.trigger, unit: c.unit,
    rate_20: String(c.rate20), rate_40: c.rate40 == null ? null : String(c.rate40), currency: c.currency, sort_order: i,
  }))).execute();
}

function contractCols(b: any) {
  return {
    contract_ref: b.contractRef ?? null, payment_terms_days: b.paymentTermsDays ?? null,
    min_containers_per_month: b.minContainersPerMonth ?? null, notice_days_before_eta: b.noticeDaysBeforeEta ?? null, notes: b.notes ?? null,
  };
}

function mapTariff(t: any, charges: any[] = []) {
  return {
    contractRef: t.contract_ref ?? null, paymentTermsDays: t.payment_terms_days ?? null,
    minContainersPerMonth: t.min_containers_per_month ?? null, noticeDaysBeforeEta: t.notice_days_before_eta ?? null, notes: t.notes ?? null,
    charges: charges.filter(c => c.tariff_id === t.id).map(c => ({
      id: c.id, code: c.code, name: c.name, trigger: c.trigger, unit: c.unit,
      rate20: Number(c.rate_20), rate40: c.rate_40 == null ? null : Number(c.rate_40), currency: c.currency,
    })),
    id: t.id, compartmentId: t.compartment_id, compartmentName: t.compartment_name, ownerId: t.owner_id,
    ownerName: t.owner_name, ownerLogoUrl: t.owner_logo_url ?? null, name: t.name, billingMethod: t.billing_method,
    freeDays: t.free_days, rateBands: typeof t.rate_bands === 'string' ? JSON.parse(t.rate_bands) : t.rate_bands,
    handlingFeeFlat: Number(t.handling_fee_flat), liftFee: Number(t.lift_fee), currency: t.currency,
    effectiveFrom: t.effective_from, effectiveTo: t.effective_to, version: t.version, active: t.active,
  };
}

export async function sealTariffRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', validateSealReferences);
  fastify.addHook('preHandler', requireEntitlement('seal'));
  fastify.addHook('preHandler', async (request: any, reply) => {
    if (request.user.role === 'CUSTOMER') return reply.status(403).send({ error: 'Not available for this account type.' });
  });

  fastify.get('/tariffs', async (request: any, reply) => {
    const q = request.query as { compartment_id?: string; owner_id?: string; include_inactive?: string };
    try {
      const rows = await withTenant(request.user.tenant_id, async trx => {
        let query = trx.selectFrom('seal_customer_tariffs as t')
          .innerJoin('customers as o', 'o.id', 't.owner_id')
          .innerJoin('seal_compartments as w', 'w.id', 't.compartment_id')
          .selectAll('t').select(['o.name as owner_name', 'w.name as compartment_name'])
          .where('t.tenant_id', '=', request.user.tenant_id);
        if (q.compartment_id) query = query.where('t.compartment_id', '=', q.compartment_id);
        if (q.owner_id) query = query.where('t.owner_id', '=', q.owner_id);
        if (q.include_inactive !== '1') query = query.where('t.active', '=', true);
        const list = await query.orderBy('o.name').orderBy('t.effective_from', 'desc').execute();
        const charges = list.length ? await trx.selectFrom('seal_tariff_charges').selectAll()
          .where('tenant_id', '=', request.user.tenant_id).where('tariff_id', 'in', list.map(t => t.id)).orderBy('sort_order').execute() : [];
        return list.map(t => mapTariff(t, charges));
      });
      return rows;
    } catch (err) { return bad(reply, err); }
  });

  fastify.post('/tariffs', async (request: any, reply) => {
    try {
      const b = tariffSchema.parse(request.body ?? {});
      if (b.effectiveTo && b.effectiveTo < b.effectiveFrom) throw httpError(400, 'The end date is before the start date.');
      const row = await withTenant(request.user.tenant_id, async trx => {
        const tenantId = request.user.tenant_id;
        const [w, o] = await Promise.all([
          trx.selectFrom('seal_compartments').select('id').where('tenant_id', '=', tenantId).where('id', '=', b.compartmentId).executeTakeFirst(),
          trx.selectFrom('customers').select('id').where('tenant_id', '=', tenantId).where('id', '=', b.ownerId).executeTakeFirst(),
        ]);
        if (!w) throw httpError(404, 'Warehouse not found.');
        if (!o) throw httpError(404, 'Customer not found.');
        const overlap = await trx.selectFrom('seal_customer_tariffs').select(['name', 'effective_from'])
          .where('tenant_id', '=', tenantId).where('compartment_id', '=', b.compartmentId).where('owner_id', '=', b.ownerId).where('active', '=', true)
          .where(eb => eb.or([eb('effective_to', 'is', null), eb('effective_to', '>=', b.effectiveFrom as any)]))
          .where('effective_from', '<=', (b.effectiveTo ?? '9999-12-31') as any)
          .executeTakeFirst();
        if (overlap) throw httpError(409, `"${overlap.name}" already covers part of these dates. Revise that tariff instead.`);
        const created = await trx.insertInto('seal_customer_tariffs').values({
          tenant_id: tenantId, compartment_id: b.compartmentId, owner_id: b.ownerId, name: b.name,
          billing_method: b.billingMethod, free_days: b.freeDays, rate_bands: JSON.stringify(b.rateBands),
          handling_fee_flat: String(b.handlingFeeFlat), lift_fee: String(b.liftFee), currency: b.currency,
          effective_from: b.effectiveFrom as any, effective_to: (b.effectiveTo ?? null) as any, created_by: request.user.sub,
          ...contractCols(b),
        }).returningAll().executeTakeFirstOrThrow();
        await insertCharges(trx, tenantId, created.id, b.charges);
        const charges = await trx.selectFrom('seal_tariff_charges').selectAll().where('tenant_id', '=', tenantId).where('tariff_id', '=', created.id).orderBy('sort_order').execute();
        return mapTariff(created, charges);
      });
      return reply.status(201).send(row);
    } catch (err) { return bad(reply, err); }
  });

  // New version from a date: the old version ends the day before.
  fastify.post('/tariffs/:id/revise', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) throw httpError(404, 'Tariff not found.');
      const b = reviseSchema.parse(request.body ?? {});
      const row = await withTenant(request.user.tenant_id, async trx => {
        const tenantId = request.user.tenant_id;
        const old = await trx.selectFrom('seal_customer_tariffs').selectAll().where('tenant_id', '=', tenantId).where('id', '=', request.params.id).forUpdate().executeTakeFirst();
        if (!old || !old.active) throw httpError(404, 'Tariff not found or no longer active.');
        const oldFrom = new Date(old.effective_from as any).toISOString().slice(0, 10);
        if (b.effectiveFrom <= oldFrom) throw httpError(400, `A revision must start after ${oldFrom}, when this version began.`);
        const dayBefore = new Date(new Date(b.effectiveFrom).getTime() - 86400000).toISOString().slice(0, 10);
        await trx.updateTable('seal_customer_tariffs').set({ effective_to: dayBefore as any, updated_at: new Date() })
          .where('tenant_id', '=', tenantId).where('id', '=', old.id).execute();
        const created = await trx.insertInto('seal_customer_tariffs').values({
          tenant_id: tenantId, compartment_id: old.compartment_id, owner_id: old.owner_id, name: b.name,
          billing_method: b.billingMethod, free_days: b.freeDays, rate_bands: JSON.stringify(b.rateBands),
          handling_fee_flat: String(b.handlingFeeFlat), lift_fee: String(b.liftFee), currency: b.currency,
          effective_from: b.effectiveFrom as any, effective_to: (b.effectiveTo ?? null) as any,
          version: old.version + 1, created_by: request.user.sub, ...contractCols(b),
        }).returningAll().executeTakeFirstOrThrow();
        await insertCharges(trx, tenantId, created.id, b.charges);
        const charges = await trx.selectFrom('seal_tariff_charges').selectAll().where('tenant_id', '=', tenantId).where('tariff_id', '=', created.id).orderBy('sort_order').execute();
        return mapTariff(created, charges);
      });
      return reply.status(201).send(row);
    } catch (err) { return bad(reply, err); }
  });

  fastify.post('/tariffs/:id/deactivate', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) throw httpError(404, 'Tariff not found.');
      const row = await withTenant(request.user.tenant_id, trx => trx.updateTable('seal_customer_tariffs')
        .set({ active: false, updated_at: new Date() })
        .where('tenant_id', '=', request.user.tenant_id).where('id', '=', request.params.id).returningAll().executeTakeFirst());
      if (!row) throw httpError(404, 'Tariff not found.');
      return mapTariff(row);
    } catch (err) { return bad(reply, err); }
  });

  // ── Charges for a consignment (storage, events, lifts, manual) ───────
  fastify.get('/consignments/:id/service-charges', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) throw httpError(404, 'Consignment not found.');
      return await withTenant(request.user.tenant_id, async trx => {
        const tenantId = request.user.tenant_id;
        const { tariff, charges, pending } = await pendingCharges(trx, tenantId, request.params.id);
        const billed = await trx.selectFrom('seal_billed_events as b')
          .leftJoin('seal_containers as c', 'c.id', 'b.container_id')
          .leftJoin('sales_invoices as i', 'i.id', 'b.invoice_id')
          .select(['b.invoice_id', 'i.invoice_number', 'b.amount', 'b.currency', 'b.charge_code', 'b.created_at', 'c.container_number'])
          .where('b.tenant_id', '=', tenantId)
          .where((eb: any) => eb.or([eb('c.consignment_id', '=', request.params.id),
            eb('b.source_id', 'in', eb.selectFrom('seal_consignment_charges').select('id').where('consignment_id', '=', request.params.id))]))
          .orderBy('b.created_at', 'desc').execute();
        const totals = new Map<string, number>();
        for (const p of pending) totals.set(p.currency, Math.round(((totals.get(p.currency) ?? 0) + p.amount) * 100) / 100);
        return {
          tariff: tariff ? { id: tariff.id, name: tariff.name, version: tariff.version, billingMethod: tariff.billing_method, freeDays: tariff.free_days, currency: tariff.currency } : null,
          manualCharges: charges.filter(c => c.trigger === 'manual').map(c => ({ id: c.id, code: c.code, name: c.name, unit: c.unit, rate20: Number(c.rate_20), rate40: c.rate_40 == null ? null : Number(c.rate_40), currency: c.currency })),
          pending, totals: [...totals].map(([currency, amount]) => ({ currency, amount })),
          billed: billed.map(r => ({ ...r, amount: Number(r.amount) })),
        };
      });
    } catch (err) { return bad(reply, err); }
  });

  fastify.post('/consignments/:id/charges', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) throw httpError(404, 'Consignment not found.');
      const b = z.object({ chargeId: uuid, containerId: uuid.nullable().optional(), qty: z.number().positive().max(10000).default(1), note: z.string().trim().max(500).nullable().optional() }).parse(request.body ?? {});
      const row = await withTenant(request.user.tenant_id, async trx => {
        const tenantId = request.user.tenant_id;
        const k = await trx.selectFrom('seal_consignments').select(['id', 'owner_id', 'compartment_id']).where('tenant_id', '=', tenantId).where('id', '=', request.params.id).executeTakeFirst();
        if (!k) throw httpError(404, 'Consignment not found.');
        const ch = await trx.selectFrom('seal_tariff_charges as ch').innerJoin('seal_customer_tariffs as t', 't.id', 'ch.tariff_id')
          .select(['ch.id', 'ch.trigger', 't.owner_id', 't.compartment_id']).where('ch.tenant_id', '=', tenantId).where('ch.id', '=', b.chargeId).executeTakeFirst();
        if (!ch || ch.owner_id !== k.owner_id || ch.compartment_id !== k.compartment_id) throw httpError(404, "That charge isn't in this customer's tariff for this warehouse.");
        if (ch.trigger !== 'manual') throw httpError(400, 'Only manual charges can be added by hand; the others are added from their events.');
        if (b.containerId && !await trx.selectFrom('seal_containers').select('id').where('tenant_id', '=', tenantId).where('id', '=', b.containerId).where('consignment_id', '=', k.id).executeTakeFirst()) {
          throw httpError(404, 'Container not found on this consignment.');
        }
        return trx.insertInto('seal_consignment_charges').values({
          tenant_id: tenantId, consignment_id: k.id, container_id: b.containerId ?? null, charge_id: b.chargeId, qty: String(b.qty), note: b.note ?? null, created_by: request.user.sub,
        }).returningAll().executeTakeFirstOrThrow();
      });
      return reply.status(201).send(row);
    } catch (err) { return bad(reply, err); }
  });

  fastify.delete('/consignments/:id/charges/:chargeRowId', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.chargeRowId).success) throw httpError(404, 'Charge not found.');
      await withTenant(request.user.tenant_id, async trx => {
        const tenantId = request.user.tenant_id;
        const done = await trx.selectFrom('seal_billed_events').select('id').where('tenant_id', '=', tenantId).where('source_type', '=', 'manual_charge').where('source_id', '=', request.params.chargeRowId).executeTakeFirst();
        if (done) throw httpError(409, 'This charge is already on an invoice. Credit it in Finance instead.');
        const r = await trx.deleteFrom('seal_consignment_charges').where('tenant_id', '=', tenantId).where('id', '=', request.params.chargeRowId).where('consignment_id', '=', request.params.id).executeTakeFirst();
        if (!Number(r.numDeletedRows)) throw httpError(404, 'Charge not found.');
      });
      return reply.status(204).send();
    } catch (err) { return bad(reply, err); }
  });

  fastify.post('/consignments/:id/bill-services', async (request: any, reply) => {
    try {
      if (!uuid.safeParse(request.params.id).success) throw httpError(404, 'Consignment not found.');
      const invoices = await withTenant(request.user.tenant_id, trx => billConsignmentCharges(trx, request.user.tenant_id, request.user.sub, request.params.id));
      return reply.status(201).send({ invoices });
    } catch (err) { return bad(reply, err); }
  });
}
