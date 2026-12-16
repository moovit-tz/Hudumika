import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { industryParam } from '../lib/gulax-units.js';
import { sql, type Transaction } from 'kysely';
import { withTenant, type Database } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { GLService } from '../services/gl.service.js';
import { moneyAccount } from '../services/industry-domains.service.js';
import { recordInvoicePayment } from '../services/invoice-payment.service.js';
import { issueGulaxInvoice } from '../lib/gulax-invoice.js';
import { priceHire, HirePricingError, type HireTerms } from '../lib/gulax-hire-pricing.js';
import { notifyHire } from '../lib/gulax-hire-notify.js';
import {
  commitUnitInTrx,
  findUnitIdForAsset,
  transitionUnitByReferenceInTrx,
  UnitCommitmentError,
} from '../services/gulax-unit-commitment.service.js';

/**
 * Gulax hire, /v1/gulax/hire (migration 962).
 *
 * Any asset passport can be hired out (a replacement generator, a tool, a component) on a rate
 * card by elapsed hour, meter hour or day. A contract copies the terms; the database refuses two
 * live contracts for one asset over overlapping periods. Lifecycle:
 *   reserve → (deposit) → out → returned → (damage assessed) → settled, or cancelled.
 *
 * Money (all through Hudumika's ledger, never a parallel one):
 *   deposit received   Dr cash/bank           Cr 2180 Customer Deposits Held
 *   settlement         one FinOps invoice: hire + late + charged damage (normal AR journal)
 *                      deposit applied as a payment out of 2180 (Dr 2180, Cr 1100)
 *                      remainder refunded       Dr 2180, Cr cash/bank
 *   cancellation       a held deposit is refunded in full
 * Whatever the deposit doesn't cover stays on the invoice and is paid like any invoice, in parts
 * if needed. Hire income is revenue on the invoice; deposits never appear as a cost or income.
 */

type Trx = Transaction<Database>;
const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const isManager = (r: FastifyRequest) => MANAGE.includes(String(r.user.role));
const canTakeMoney = (r: FastifyRequest) => [...MANAGE, 'FINANCE', 'SALES', 'OFFICER'].includes(String(r.user.role));
const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
const code = z.string().regex(/^\d{4}$/);
const when = z.string().datetime({ offset: true });
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (v == null ? null : Number(v));

function termsOf(c: Record<string, any>): HireTerms {
  return { basis: c.basis as HireTerms['basis'], rate: Number(c.rate), minimum_units: Number(c.minimum_units), rounding: c.rounding as HireTerms['rounding'],
    grace_minutes: Number(c.grace_minutes), late_rate: Number(c.late_rate) };
}

async function lockContract(trx: Trx, tenantId: string, id: string) {
  const c = await trx.selectFrom('gulax_hire_contracts').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst();
  if (!c) throw new HttpError(404, 'Hire contract not found');
  return c;
}

async function event(trx: Trx, tenantId: string, contractId: string, actor: string, kind: Database['gulax_hire_events']['kind'],
  detail: Record<string, unknown> = {}, amount: number | null = null, journal: string | null = null, requestKey: string | null = null) {
  await trx.insertInto('gulax_hire_events').values({ tenant_id: tenantId, contract_id: contractId, kind, detail: JSON.stringify(detail), amount, journal_id: journal, request_key: requestKey, actor_id: actor }).execute();
}

/** The charge for a returned contract: priced lines plus charged damage. */
async function quote(trx: Trx, tenantId: string, c: Record<string, any>) {
  const damage = await trx.selectFrom('gulax_hire_damage').selectAll().where('tenant_id', '=', tenantId).where('contract_id', '=', c.id).orderBy('created_at').execute();
  if (!c.out_at || !c.returned_at) return { lines: [], damage, total: null as number | null };
  const p = priceHire(termsOf(c), { agreed_start: new Date(c.agreed_start), agreed_end: new Date(c.agreed_end), out_at: new Date(c.out_at), returned_at: new Date(c.returned_at),
    out_meter: num(c.out_meter), return_meter: num(c.return_meter) });
  const charged = damage.filter(d => d.decision === 'charge');
  const total = r2(p.total + charged.reduce((s, d) => s + Number(d.amount), 0));
  return { lines: p.lines, damage, total };
}

export async function gulaxHireRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));
  server.setErrorHandler((error: any, _req, reply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: error.issues?.[0]?.message ?? 'Validation failed', details: error.issues });
    if (error instanceof HirePricingError) return reply.status(400).send({ error: error.message });
    if (error?.code === '23P01') return reply.status(409).send({ error: 'That unit is already booked for part of this period.' });
    if (error?.code === '23505') return reply.status(409).send({ error: 'This was already recorded.' });
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) server.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to process the request.' });
  });

  // ── Rate cards ──────────────────────────────────────────────────────────────
  server.get('/rates', async (request) => {
    const q = z.object({ asset_id: uuid.optional(), industry: industryParam.optional() }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => ({
      rates: (await sql<any>`select r.*, r.rate::float8 as rate, r.late_rate::float8 as late_rate, r.minimum_units::float8 as minimum_units, r.deposit_amount::float8 as deposit_amount,
          a.name as asset_name, a.permanent_code, a.asset_class, a.industry_key, a.meter_type
        from gulax_hire_rates r join gulax_assets a on a.id = r.asset_id and a.tenant_id = r.tenant_id
        where r.tenant_id = ${tenantId} and r.is_active and (${q.asset_id ?? null}::uuid is null or r.asset_id = ${q.asset_id ?? null}::uuid)
          and (${q.industry ?? null}::text is null or a.industry_key = ${q.industry ?? null})
        order by a.name, r.basis`.execute(trx)).rows,
    }));
  });

  // Set (or replace) an asset's rate for one basis. The old card stays for the contracts that used it.
  server.post('/rates', async (request, reply) => {
    if (!isManager(request)) throw new HttpError(403, 'Setting hire rates needs a manager');
    const b = z.object({ asset_id: uuid, basis: z.enum(['elapsed_hour', 'meter_hour', 'day']), rate: z.number().nonnegative().max(1e12),
      currency: z.string().length(3).toUpperCase(), minimum_units: z.number().min(0).max(10000).default(0), rounding: z.enum(['up', 'half_up', 'exact']).default('up'),
      grace_minutes: z.number().int().min(0).max(1440).default(0), late_rate: z.number().nonnegative().max(1e12).optional(),
      deposit_amount: z.number().min(0).max(1e12).default(0) }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const a = (await sql<any>`select id, meter_type from gulax_assets where tenant_id = ${tenantId} and id = ${b.asset_id}`.execute(trx)).rows[0];
      if (!a) throw new HttpError(400, 'Choose an asset in this workspace');
      if (b.basis === 'meter_hour' && !['engine_hours', 'hydraulic_hours', 'flight_hours'].includes(a.meter_type)) throw new HttpError(400, 'Meter-hour hire needs an asset whose meter counts hours');
      await trx.updateTable('gulax_hire_rates').set({ is_active: false }).where('tenant_id', '=', tenantId).where('asset_id', '=', b.asset_id).where('basis', '=', b.basis).where('is_active', '=', true).execute();
      return trx.insertInto('gulax_hire_rates').values({ tenant_id: tenantId, asset_id: b.asset_id, basis: b.basis, rate: b.rate, currency: b.currency,
        minimum_units: b.minimum_units, rounding: b.rounding, grace_minutes: b.grace_minutes, late_rate: b.late_rate ?? b.rate, deposit_amount: b.deposit_amount,
        created_by: request.user.sub }).returningAll().executeTakeFirstOrThrow();
    });
    reply.status(201);
    return { rate: out };
  });

  // Retire a rate card. It is only switched off: contracts that used it still price from it.
  server.delete('/rates/:id', async (request, reply) => {
    if (!isManager(request)) throw new HttpError(403, 'Removing hire rates needs a manager');
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    const done = await withTenant(tenantId, trx => trx.updateTable('gulax_hire_rates').set({ is_active: false })
      .where('tenant_id', '=', tenantId).where('id', '=', id).where('is_active', '=', true).returning('id').executeTakeFirst());
    if (!done) throw new HttpError(404, 'Rate not found');
    reply.status(204);
    return null;
  });

  // ── Contracts ───────────────────────────────────────────────────────────────
  server.get('/contracts', async (request) => {
    const q = z.object({ status: z.enum(['reserved', 'out', 'returned', 'settled', 'cancelled']).optional(), asset_id: uuid.optional(), industry: industryParam.optional() }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => ({
      contracts: (await sql<any>`select c.id, c.contract_number, c.status, c.basis, c.rate::float8 as rate, c.currency, c.agreed_start, c.agreed_end, c.out_at, c.returned_at,
          c.deposit_required::float8 as deposit_required, c.deposit_held::float8 as deposit_held, c.charge_total::float8 as charge_total, c.invoice_id,
          a.id as asset_id, a.name as asset_name, a.permanent_code, a.industry_key, a.asset_class, cu.id as customer_id, cu.name as customer_name, cu.phone as customer_phone, cu.email as customer_email,
          (c.status = 'out' and c.agreed_end < now()) as overdue
        from gulax_hire_contracts c join gulax_assets a on a.id = c.asset_id and a.tenant_id = c.tenant_id
        join customers cu on cu.id = c.customer_id and cu.tenant_id = c.tenant_id
        where c.tenant_id = ${tenantId} and (${q.status ?? null}::text is null or c.status = ${q.status ?? null})
          and (${q.asset_id ?? null}::uuid is null or c.asset_id = ${q.asset_id ?? null}::uuid)
          and (${q.industry ?? null}::text is null or a.industry_key = ${q.industry ?? null})
        order by c.agreed_start desc limit 500`.execute(trx)).rows,
    }));
  });

  server.get('/contracts/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const c = await trx.selectFrom('gulax_hire_contracts').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirst();
      if (!c) throw new HttpError(404, 'Hire contract not found');
      const asset = (await sql<any>`select id, permanent_code, name, asset_class, meter_type, current_meter::float8 as current_meter from gulax_assets where tenant_id = ${tenantId} and id = ${c.asset_id}`.execute(trx)).rows[0];
      const customer = (await sql<any>`select id, name, phone from customers where tenant_id = ${tenantId} and id = ${c.customer_id}`.execute(trx)).rows[0];
      const events = (await sql<any>`select e.kind, e.detail, e.amount::float8 as amount, e.journal_id, e.created_at, u.name as actor_name
        from gulax_hire_events e left join users u on u.id = e.actor_id where e.tenant_id = ${tenantId} and e.contract_id = ${id} order by e.created_at`.execute(trx)).rows;
      const invoice = c.invoice_id ? (await sql<any>`select id, invoice_number, status, received::float8 as received from sales_invoices where tenant_id = ${tenantId} and id = ${c.invoice_id}`.execute(trx)).rows[0] ?? null : null;
      let charges: any = null;
      try { charges = await quote(trx, tenantId, c); } catch (e) { if (!(e instanceof HirePricingError)) throw e; charges = { error: (e as Error).message }; }
      const nums = Object.fromEntries(['rate', 'minimum_units', 'late_rate', 'deposit_required', 'deposit_held', 'deposit_applied', 'deposit_refunded', 'charge_total', 'out_meter', 'return_meter']
        .map(k => [k, num((c as any)[k])]));
      return { contract: { ...c, ...nums, booked: undefined }, asset, customer, events, invoice, charges };
    });
  });

  server.post('/contracts', async (request, reply) => {
    const b = z.object({ asset_id: uuid, unit_id: uuid.optional().nullable(), customer_id: uuid, basis: z.enum(['elapsed_hour', 'meter_hour', 'day']), agreed_start: when, agreed_end: when,
      notes: z.string().trim().max(2000).optional(), request_key: z.string().uuid() }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const again = await trx.selectFrom('gulax_hire_contracts').select('id').where('tenant_id', '=', tenantId).where('request_key', '=', b.request_key).executeTakeFirst();
      if (again) return { id: again.id, replayed: true };
      const start = new Date(b.agreed_start), end = new Date(b.agreed_end);
      if (end <= start) throw new HttpError(400, 'The end must be after the start');
      const cust = (await sql<any>`select id from customers where tenant_id = ${tenantId} and id = ${b.customer_id}`.execute(trx)).rows[0];
      if (!cust) throw new HttpError(400, 'Choose a customer in this workspace');
      const rate = await trx.selectFrom('gulax_hire_rates').selectAll().where('tenant_id', '=', tenantId).where('asset_id', '=', b.asset_id).where('basis', '=', b.basis).where('is_active', '=', true).executeTakeFirst();
      if (!rate) throw new HttpError(400, 'This asset has no hire rate for that basis yet');
      await sql`select pg_advisory_xact_lock(hashtext(${'gulax_hire_no:' + tenantId}))`.execute(trx);
      const n = (await sql<{ n: number }>`select coalesce(max(substring(contract_number from ${4}::int)::int), 0) + 1 as n from gulax_hire_contracts
        where tenant_id = ${tenantId} and contract_number ~ '^HC-[0-9]+$'`.execute(trx)).rows[0].n;
      const contractNo = `HC-${String(n).padStart(5, '0')}`;
      const c = await trx.insertInto('gulax_hire_contracts').values({
        tenant_id: tenantId, contract_number: contractNo, asset_id: b.asset_id, customer_id: b.customer_id, rate_id: rate.id,
        basis: rate.basis, rate: rate.rate, currency: rate.currency, minimum_units: rate.minimum_units, rounding: rate.rounding, grace_minutes: rate.grace_minutes,
        late_rate: rate.late_rate, deposit_required: rate.deposit_amount, agreed_start: start, agreed_end: end,
        booked: sql`tstzrange(${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz, '[)')` as any,
        request_key: b.request_key, notes: b.notes ?? null, created_by: request.user.sub,
      }).returning(['id']).executeTakeFirstOrThrow();

      const targetUnitId = b.unit_id ?? await findUnitIdForAsset(trx, tenantId, b.asset_id);
      if (targetUnitId) {
        try {
          await commitUnitInTrx(trx, tenantId, targetUnitId, {
            commitmentType: 'rental_reservation',
            referenceId: c.id,
            referenceNumber: contractNo,
            actorId: request.user.sub,
            requestKey: b.request_key,
            startsAt: start.toISOString(),
            endsAt: end.toISOString(),
            notes: b.notes ?? contractNo,
            initialState: 'reserved',
          });
        } catch (err) {
          if (err instanceof UnitCommitmentError) throw new HttpError(err.statusCode, err.message);
          throw err;
        }
      }

      await event(trx, tenantId, c.id, request.user.sub, 'reserved', { agreed_start: start, agreed_end: end, basis: rate.basis, rate: Number(rate.rate) });
      await notifyHire(trx, tenantId, c.id, 'reserved');
      return { id: c.id, replayed: false };
    });
    reply.status(out.replayed ? 200 : 201);
    return out;
  });

  /** Correct a reservation before it goes out: dates, notes, and the customer while no deposit is held. */
  server.patch('/contracts/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ agreed_start: when.optional(), agreed_end: when.optional(), notes: z.string().trim().max(2000).nullable().optional(), customer_id: uuid.optional() })
      .parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const c = await lockContract(trx, tenantId, id);
      if (c.status !== 'reserved') throw new HttpError(409, 'Only a reservation can be changed; once out, extend it instead');
      const start = b.agreed_start ? new Date(b.agreed_start) : new Date(c.agreed_start);
      const end = b.agreed_end ? new Date(b.agreed_end) : new Date(c.agreed_end);
      if (end <= start) throw new HttpError(400, 'The end must be after the start');
      if (b.customer_id && b.customer_id !== c.customer_id) {
        if (Number(c.deposit_held ?? 0) > 0) throw new HttpError(409, 'A deposit is held for this customer; refund it or cancel the reservation instead');
        const cust = (await sql<any>`select id from customers where tenant_id = ${tenantId} and id = ${b.customer_id}`.execute(trx)).rows[0];
        if (!cust) throw new HttpError(400, 'Choose a customer in this workspace');
      }
      const changed: Record<string, unknown> = {};
      if (b.agreed_start && start.getTime() !== new Date(c.agreed_start).getTime()) changed.agreed_start = { from: c.agreed_start, to: start };
      if (b.agreed_end && end.getTime() !== new Date(c.agreed_end).getTime()) changed.agreed_end = { from: c.agreed_end, to: end };
      if (b.notes !== undefined && (b.notes ?? null) !== (c.notes ?? null)) changed.notes = true;
      if (b.customer_id && b.customer_id !== c.customer_id) changed.customer_id = { from: c.customer_id, to: b.customer_id };
      if (!Object.keys(changed).length) return { contract: { id, changed: [] } };
      await trx.updateTable('gulax_hire_contracts').set({
        agreed_start: start, agreed_end: end, booked: sql`tstzrange(${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz, '[)')` as any,
        ...(b.notes !== undefined ? { notes: b.notes } : {}), ...(b.customer_id ? { customer_id: b.customer_id } : {}), updated_at: new Date(),
      }).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      await event(trx, tenantId, id, request.user.sub, 'amended', changed);
      return { contract: { id, changed: Object.keys(changed) } };
    });
  });

  // Extend (or shorten before it starts). The overlap rule still applies.
  server.post('/contracts/:id/extend', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ agreed_end: when, reason: z.string().trim().min(3).max(500) }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const c = await lockContract(trx, tenantId, id);
      if (!['reserved', 'out'].includes(c.status)) throw new HttpError(409, 'Only a reserved or out contract can be extended');
      const end = new Date(b.agreed_end);
      if (end <= new Date(c.agreed_start)) throw new HttpError(400, 'The end must be after the start');
      await trx.updateTable('gulax_hire_contracts').set({ agreed_end: end, booked: sql`tstzrange(agreed_start, ${end.toISOString()}::timestamptz, '[)')` as any, updated_at: new Date() })
        .where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      await event(trx, tenantId, id, request.user.sub, 'extended', { from: c.agreed_end, to: end, reason: b.reason });
      await notifyHire(trx, tenantId, id, 'extended', { reason: b.reason });
      return { agreed_end: end };
    });
  });

  server.post('/contracts/:id/deposit', async (request, reply) => {
    if (!canTakeMoney(request)) throw new HttpError(403, 'Taking a deposit needs counter or finance rights');
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ amount: z.number().positive().max(1e12), received_into: code.optional(), reference: z.string().trim().max(100).optional(), request_key: z.string().uuid() }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const c = await lockContract(trx, tenantId, id);
      const prior = await trx.selectFrom('gulax_hire_events').select(['amount']).where('tenant_id', '=', tenantId).where('contract_id', '=', id).where('request_key', '=', b.request_key).executeTakeFirst();
      if (prior) return { deposit_held: Number(c.deposit_held), replayed: true };
      if (!['reserved', 'out'].includes(c.status)) throw new HttpError(409, 'A deposit is taken before or during the hire');
      const into = await moneyAccount(trx, tenantId, b.received_into, 'The account the deposit went into');
      const journal = await GLService.post(tenantId, {
        entryDate: new Date().toISOString(), description: `Hire deposit received: ${c.contract_number}`, reference: b.reference ?? c.contract_number,
        sourceModule: 'AR', sourceId: c.id, createdBy: request.user.sub, postingKey: `hire.deposit:${c.id}:${b.request_key}`,
        lines: [
          { accountCode: into, debit: b.amount, credit: 0, description: `Deposit ${c.contract_number}`, dimensions: { hire_contract_id: c.id } },
          { accountCode: '2180', debit: 0, credit: b.amount, description: `Deposit held ${c.contract_number}`, dimensions: { hire_contract_id: c.id } },
        ],
      }, trx);
      const held = r2(Number(c.deposit_held) + b.amount);
      await trx.updateTable('gulax_hire_contracts').set({ deposit_held: held, updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      await event(trx, tenantId, id, request.user.sub, 'deposit_received', { into, reference: b.reference ?? null }, b.amount, journal, b.request_key);
      await notifyHire(trx, tenantId, id, 'deposit', { amount: b.amount });
      return { deposit_held: held, replayed: false };
    });
    reply.status(out.replayed ? 200 : 201);
    return out;
  });

  server.post('/contracts/:id/out', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ out_at: when.optional(), out_meter: z.number().min(0).max(1e9).optional(), without_deposit_reason: z.string().trim().min(3).max(500).optional() }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const c = await lockContract(trx, tenantId, id);
      if (c.status !== 'reserved') throw new HttpError(409, `Only a reserved contract can go out (this one is ${c.status})`);
      if (Number(c.deposit_held) < Number(c.deposit_required)) {
        if (!b.without_deposit_reason) throw new HttpError(409, `The deposit of ${Number(c.deposit_required)} ${c.currency} hasn't been taken in full (${Number(c.deposit_held)} held)`);
        if (!isManager(request)) throw new HttpError(403, 'Only a manager can release a unit without its full deposit');
      }
      if (c.basis === 'meter_hour' && b.out_meter == null) throw new HttpError(400, 'Read the hour meter as it goes out');
      // A previous hire returned late isn't covered by its booked period; it must be back first.
      const stillOut = await trx.selectFrom('gulax_hire_contracts').select('contract_number').where('tenant_id', '=', tenantId).where('asset_id', '=', c.asset_id)
        .where('status', '=', 'out').where('id', '!=', c.id).executeTakeFirst();
      if (stillOut) throw new HttpError(409, `This unit is still out on ${stillOut.contract_number}`);
      const outAt = b.out_at ? new Date(b.out_at) : new Date();
      await trx.updateTable('gulax_hire_contracts').set({ status: 'out', out_at: outAt, out_meter: b.out_meter ?? null, out_by: request.user.sub, updated_at: new Date() })
        .where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      await transitionUnitByReferenceInTrx(trx, tenantId, id, 'rented', { notes: `Hire out ${c.contract_number}` });
      await event(trx, tenantId, id, request.user.sub, 'out', { out_at: outAt, out_meter: b.out_meter ?? null, without_deposit_reason: b.without_deposit_reason ?? null });
      await notifyHire(trx, tenantId, id, 'out');
      return { status: 'out', out_at: outAt };
    });
  });

  server.post('/contracts/:id/return', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ returned_at: when.optional(), return_meter: z.number().min(0).max(1e9).optional(), condition: z.string().trim().max(2000).optional() }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const c = await lockContract(trx, tenantId, id);
      if (c.status !== 'out') throw new HttpError(409, 'Only a unit that is out can be returned');
      const at = b.returned_at ? new Date(b.returned_at) : new Date();
      if (c.out_at && at < new Date(c.out_at)) throw new HttpError(400, 'The return is before it went out');
      if (c.basis === 'meter_hour') {
        if (b.return_meter == null) throw new HttpError(400, 'Read the hour meter on return');
        if (b.return_meter < Number(c.out_meter)) throw new HttpError(400, 'The return reading is lower than the out reading; record a meter replacement on the passport first');
      }
      // Once returned the contract no longer holds the booking (the overlap rule covers reserved/out only).
      await trx.updateTable('gulax_hire_contracts').set({ status: 'returned', returned_at: at, return_meter: b.return_meter ?? null, returned_by: request.user.sub,
        return_condition: b.condition ?? null, updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      await transitionUnitByReferenceInTrx(trx, tenantId, id, 'available', { notes: b.condition ?? `Returned ${c.contract_number}` });
      await event(trx, tenantId, id, request.user.sub, 'returned', { returned_at: at, return_meter: b.return_meter ?? null, condition: b.condition ?? null });
      await notifyHire(trx, tenantId, id, 'returned');
      const fresh = await trx.selectFrom('gulax_hire_contracts').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).executeTakeFirstOrThrow();
      const q = await quote(trx, tenantId, fresh);
      return { status: 'returned', charges: q };
    });
  });

  server.post('/contracts/:id/damage', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ description: z.string().trim().min(3).max(1000), amount: z.number().min(0).max(1e12), decision: z.enum(['charge', 'waive']),
      reason: z.string().trim().max(500).optional() }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const c = await lockContract(trx, tenantId, id);
      if (!['out', 'returned'].includes(c.status)) throw new HttpError(409, 'Damage is assessed while out or on return, before settlement');
      if (b.decision === 'waive' && b.amount > 0 && !isManager(request)) throw new HttpError(403, 'Only a manager can waive a damage charge');
      if (b.decision === 'waive' && !b.reason) throw new HttpError(400, 'Say why the damage is waived');
      const d = await trx.insertInto('gulax_hire_damage').values({ tenant_id: tenantId, contract_id: id, description: b.description, amount: b.amount,
        decision: b.decision, reason: b.reason ?? null, assessed_by: request.user.sub }).returningAll().executeTakeFirstOrThrow();
      await event(trx, tenantId, id, request.user.sub, 'damage_assessed', { description: b.description, decision: b.decision, reason: b.reason ?? null }, b.amount);
      return { ...d, amount: Number(d.amount) };
    });
    reply.status(201);
    return { damage: out };
  });

  /**
   * Settle a returned contract: one invoice for hire + late + charged damage; the deposit is applied
   * to it (out of 2180) and any remainder refunded to `refund_to`. Idempotent per contract.
   */
  server.post('/contracts/:id/settle', async (request) => {
    if (!canTakeMoney(request)) throw new HttpError(403, 'Settling a hire needs counter or finance rights');
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ refund_to: code.optional() }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const c = await lockContract(trx, tenantId, id);
      if (c.status === 'settled') return { replayed: true, invoice_id: c.invoice_id };
      if (c.status !== 'returned') throw new HttpError(409, 'Only a returned unit can be settled');
      const q = await quote(trx, tenantId, c);
      if (q.total == null) throw new HttpError(409, 'This contract has no out and return times to price');
      const asset = (await sql<any>`select name, permanent_code from gulax_assets where tenant_id = ${tenantId} and id = ${c.asset_id}`.execute(trx)).rows[0];
      const lines = [
        ...q.lines.filter(l => l.amount > 0 || l.kind === 'hire').map(l => ({ name: `${l.kind === 'late' ? 'Late return' : 'Hire'}: ${asset.name} (${asset.permanent_code}) — ${l.explanation}`,
          qty: l.units, rate: l.rate, unit: l.unit, line_group: 'hire' })),
        ...q.damage.filter(d => d.decision === 'charge' && Number(d.amount) > 0).map(d => ({ name: `Damage: ${d.description}`, qty: 1, rate: Number(d.amount), unit: 'item', line_group: 'damage' })),
      ];
      const inv = await issueGulaxInvoice(trx, tenantId, request.user.sub, { customerId: c.customer_id, currency: c.currency,
        notes: `Hire ${c.contract_number}`, lines, description: `Hire ${c.contract_number}` });
      await event(trx, tenantId, id, request.user.sub, 'invoiced', { invoice_id: inv.invoice.id, invoice_number: inv.invoice.invoice_number }, inv.grand);

      // Apply the held deposit to the invoice (it includes tax, so use the invoice's own total).
      const held = r2(Number(c.deposit_held) - Number(c.deposit_applied) - Number(c.deposit_refunded));
      const apply = r2(Math.min(held, inv.grand));
      if (apply > 0) {
        const pay = await recordInvoicePayment(trx, tenantId, inv.invoice.id, { amount: apply, method: 'deposit', paymentDate: new Date().toISOString().slice(0, 10),
          note: `Deposit applied from hire ${c.contract_number}`, requestKey: `hire-deposit-${c.id}`, actorId: request.user.sub, actorName: 'Gulax', debitAccount: '2180' });
        if (pay.outcome !== 'recorded' && pay.outcome !== 'replayed') throw new HttpError(409, `The deposit couldn't be applied (${pay.outcome})`);
        await event(trx, tenantId, id, request.user.sub, 'deposit_applied', { invoice_id: inv.invoice.id }, apply);
      }
      const refund = r2(held - apply);
      let refundJournal: string | null = null;
      if (refund > 0) {
        const to = await moneyAccount(trx, tenantId, b.refund_to, 'The account the deposit refund is paid from');
        refundJournal = await GLService.post(tenantId, {
          entryDate: new Date().toISOString(), description: `Hire deposit refunded: ${c.contract_number}`, reference: c.contract_number, sourceModule: 'AR', sourceId: c.id,
          createdBy: request.user.sub, postingKey: `hire.deposit-refund:${c.id}`,
          lines: [
            { accountCode: '2180', debit: refund, credit: 0, description: `Deposit returned ${c.contract_number}`, dimensions: { hire_contract_id: c.id } },
            { accountCode: to, debit: 0, credit: refund, description: `Paid back ${c.contract_number}`, dimensions: { hire_contract_id: c.id } },
          ],
        }, trx);
        await event(trx, tenantId, id, request.user.sub, 'deposit_refunded', { from: to }, refund, refundJournal);
      }
      await trx.updateTable('gulax_hire_contracts').set({ status: 'settled', invoice_id: inv.invoice.id, charge_total: inv.grand,
        deposit_applied: r2(Number(c.deposit_applied) + apply), deposit_refunded: r2(Number(c.deposit_refunded) + refund),
        settled_at: new Date(), settled_by: request.user.sub, updated_at: new Date() }).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      const after = await trx.selectFrom('sales_invoices').select(['invoice_number', 'status', 'received']).where('tenant_id', '=', tenantId).where('id', '=', inv.invoice.id).executeTakeFirstOrThrow();
      await notifyHire(trx, tenantId, id, 'settled', { invoiceNumber: after.invoice_number, invoiceTotal: inv.grand, depositApplied: apply, depositRefunded: refund,
        balanceDue: r2(inv.grand - Number(after.received)) });
      return { invoice_id: inv.invoice.id, invoice_number: after.invoice_number, invoice_total: inv.grand, deposit_applied: apply, deposit_refunded: refund,
        balance_due: r2(inv.grand - Number(after.received)), invoice_status: after.status };
    });
  });

  // Cancel before it goes out; a held deposit is refunded in full.
  server.post('/contracts/:id/cancel', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ reason: z.string().trim().min(3).max(500), refund_to: code.optional() }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const c = await lockContract(trx, tenantId, id);
      if (c.status !== 'reserved') throw new HttpError(409, 'Only a reserved contract can be cancelled; a unit that is out must be returned');
      const held = r2(Number(c.deposit_held) - Number(c.deposit_applied) - Number(c.deposit_refunded));
      if (held > 0) {
        if (!canTakeMoney(request)) throw new HttpError(403, 'Refunding the deposit needs counter or finance rights');
        const to = await moneyAccount(trx, tenantId, b.refund_to, 'The account the deposit refund is paid from');
        const j = await GLService.post(tenantId, {
          entryDate: new Date().toISOString(), description: `Hire cancelled, deposit refunded: ${c.contract_number}`, reference: c.contract_number, sourceModule: 'AR', sourceId: c.id,
          createdBy: request.user.sub, postingKey: `hire.deposit-refund:${c.id}`,
          lines: [
            { accountCode: '2180', debit: held, credit: 0, description: `Deposit returned ${c.contract_number}`, dimensions: { hire_contract_id: c.id } },
            { accountCode: to, debit: 0, credit: held, description: `Paid back ${c.contract_number}`, dimensions: { hire_contract_id: c.id } },
          ],
        }, trx);
        await event(trx, tenantId, id, request.user.sub, 'deposit_refunded', { from: to }, held, j);
      }
      await trx.updateTable('gulax_hire_contracts').set({ status: 'cancelled', deposit_refunded: r2(Number(c.deposit_refunded) + held), updated_at: new Date() })
        .where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      await transitionUnitByReferenceInTrx(trx, tenantId, id, 'available', { notes: b.reason });
      await event(trx, tenantId, id, request.user.sub, 'cancelled', { reason: b.reason });
      await notifyHire(trx, tenantId, id, 'cancelled', { reason: b.reason, depositRefunded: held });
      return { status: 'cancelled', deposit_refunded: held };
    });
  });

  // ── Customer messages ───────────────────────────────────────────────────────
  /** Every SMS / email sent for one contract (the hire page's Messages). */
  server.get('/contracts/:id/messages', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => ({
      messages: (await sql<any>`select id, channel, recipient, subject, body, action_links->>'notice' as notice, captured_at
        from gulax_local_comms_capture where tenant_id = ${tenantId} and action_links->>'contract_id' = ${id}
        order by captured_at desc limit 100`.execute(trx)).rows,
    }));
  });

  /** Remind the customer that a unit is due back (or overdue). At most one of each kind a day. */
  server.post('/contracts/:id/remind', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const c = await lockContract(trx, tenantId, id);
      if (c.status !== 'out') throw new HttpError(409, 'Only a unit that is out can be reminded about its return');
      const kind = new Date(c.agreed_end) < new Date() ? 'overdue' : 'due_soon';
      const r = await notifyHire(trx, tenantId, id, kind, { dedupeKey: `hire:${id}:${kind}:${new Date().toISOString().slice(0, 10)}` });
      return { kind, ...r };
    });
  });

  /** Remind every customer whose unit is due back within the next day or is overdue. */
  server.post('/reminders/run', async (request) => {
    const b = z.object({ within_hours: z.number().int().min(1).max(168).default(24) }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const due = (await sql<any>`select id, agreed_end from gulax_hire_contracts where tenant_id = ${tenantId} and status = 'out'
        and agreed_end < now() + make_interval(hours => ${b.within_hours}) order by agreed_end`.execute(trx)).rows;
      const today = new Date().toISOString().slice(0, 10);
      let reminded = 0, deduplicated = 0, nobodyToTell = 0;
      for (const c of due) {
        const kind = new Date(c.agreed_end) < new Date() ? 'overdue' : 'due_soon';
        const r = await notifyHire(trx, tenantId, c.id, kind, { dedupeKey: `hire:${c.id}:${kind}:${today}` });
        if (r.deduplicated) deduplicated++; else if (r.sent.length) reminded++; else nobodyToTell++;
      }
      return { checked: due.length, reminded, deduplicated, no_contact: nobodyToTell };
    });
  });
}
