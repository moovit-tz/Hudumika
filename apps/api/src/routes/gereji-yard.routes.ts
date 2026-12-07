import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { computeParkingCharge, type Tariff } from '../lib/gereji-parking-fee.js';
import { issueGerejiInvoice, type GerejiInvoiceLine } from '../lib/gereji-invoice.js';
import { prepareIndustryBilling, attachIndustryInvoice } from '../services/finance-industry-work.service.js';
import { recordInvoicePayment } from '../services/invoice-payment.service.js';

/**
 * Gereji yard, parking, wash and visits (migration 951), /v1/gereji/yard.
 *
 * A visit follows one vehicle through a branch: arrival (booking or walk-in,
 * photos, keys, driver), every move between spaces, holds, and collection.
 * It settles into ONE FinOps invoice: the parking charge computed here from
 * the movement log and the branch tariff, completed washes not covered by a
 * prepaid package, and the linked job card's unbilled lines (which are then
 * marked invoiced, so the job can never be billed again). The database, not
 * a read-then-write check, refuses a second vehicle in a space, overlapping
 * reservations of a space and overlapping bookings of a wash lane.
 */

const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const isManager = (r: FastifyRequest) => MANAGE.includes(String(r.user.role));
const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
const SIZE_ORDER = ['small', 'medium', 'large', 'heavy'];
const SPACE_TYPES = ['parking', 'wash_lane', 'reception', 'inspection', 'workshop_bay', 'secure_storage', 'collection', 'berth', 'dry_dock'] as const;
const NEXT_ACTION: Record<string, string> = {
  reception: 'Check in and park', parking: 'Waiting', secure_storage: 'In secure storage', inspection: 'Inspect',
  workshop_bay: 'Repair in progress', wash_lane: 'Wash in progress', collection: 'Ready for collection',
};
const imageUrl = z.string().max(2000).refine(v => /^https:\/\//.test(v) || /^\/uploads\/[A-Za-z0-9._-]+$/.test(v), 'Photo must be an uploaded file or an https link');

async function tenantTz(trx: any, tenantId: string): Promise<string> {
  const r = await sql<{ tz: string | null }>`select prefs->>'timezone' as tz from gereji_workspace_settings where tenant_id = ${tenantId}`.execute(trx);
  const tz = r.rows[0]?.tz;
  return tz && /^[A-Za-z]+(\/[A-Za-z_+-]+){0,2}$/.test(tz) ? tz : 'Africa/Dar_es_Salaam';
}
const currencyFor = (country: string | null) => ({ TZ: 'TZS', KE: 'KES', UG: 'UGX', RW: 'RWF', BI: 'BIF', ZM: 'ZMW', MW: 'MWK', CD: 'CDF' } as Record<string, string>)[(country ?? '').toUpperCase()] ?? 'TZS';

export async function gerejiYardRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gereji'));
  server.setErrorHandler((error: any, _req, reply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: 'Validation failed', details: error.issues });
    if (error?.code === '23P01') return reply.status(409).send({ error: 'That time overlaps another booking for the same lane or space' });
    if (error?.code === '23505') {
      const c = String(error.constraint ?? '');
      const msg = c.includes('space_occupied') ? 'That space already has a vehicle in it'
        : c.includes('open_reg') ? 'This vehicle already has an open visit at this branch'
        : c.includes('space_code') ? 'A space with that code already exists at this branch' : 'That already exists';
      return reply.status(409).send({ error: msg });
    }
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) server.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to process the request.' });
  });
  const managers = async (request: FastifyRequest) => { if (!isManager(request)) throw new HttpError(403, 'This needs a manager or above'); };

  async function branch(trx: any, tenantId: string, id: string) {
    const r = await sql<any>`select id, name, country from locations where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
    if (!r.rows[0]) throw new HttpError(404, 'Branch not found');
    return r.rows[0];
  }
  async function space(trx: any, tenantId: string, id: string) {
    const r = await sql<any>`select * from gereji_yard_spaces where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
    if (!r.rows[0]) throw new HttpError(404, 'Space not found');
    return r.rows[0];
  }
  async function visit(trx: any, tenantId: string, id: string, lock = false) {
    const r = await sql<any>`select * from gereji_visits where tenant_id = ${tenantId} and id = ${id} ${lock ? sql`for update` : sql``}`.execute(trx);
    if (!r.rows[0]) throw new HttpError(404, 'Visit not found');
    return r.rows[0];
  }
  async function tariffFor(trx: any, tenantId: string, branchId: string, at: Date) {
    const r = await sql<any>`select * from gereji_parking_tariffs where tenant_id = ${tenantId} and branch_id = ${branchId}
      and effective_from <= ${at.toISOString().slice(0, 10)}::date and (effective_to is null or effective_to >= ${at.toISOString().slice(0, 10)}::date)
      order by effective_from desc, created_at desc limit 1`.execute(trx);
    return r.rows[0] ?? null;
  }

  /** The visit's stay as intervals per space, from its movement log. */
  async function intervals(trx: any, tenantId: string, v: any, now: Date) {
    const mv = await sql<any>`select m.moved_at, m.to_space_id, s.space_type from gereji_visit_movements m left join gereji_yard_spaces s on s.id = m.to_space_id
      where m.tenant_id = ${tenantId} and m.visit_id = ${v.id} order by m.moved_at, m.id`.execute(trx);
    const out: { start: Date; end: Date | null; spaceType: string | null }[] = [];
    mv.rows.forEach((m: any, i: number) => {
      if (!m.to_space_id) return;
      const next = mv.rows[i + 1];
      out.push({ start: new Date(m.moved_at), end: next ? new Date(next.moved_at) : v.collected_at ? new Date(v.collected_at) : now, spaceType: m.space_type });
    });
    return out;
  }

  async function chargeFor(trx: any, tenantId: string, v: any, now = new Date()) {
    const t = v.tariff_id ? (await sql<any>`select * from gereji_parking_tariffs where tenant_id = ${tenantId} and id = ${v.tariff_id}`.execute(trx)).rows[0] : null;
    if (!t) return { tariff: null, charge: null };
    const tariff: Tariff = {
      grace_minutes: Number(t.grace_minutes), hourly_rate: Number(t.hourly_rate), daily_cap: t.daily_cap == null ? null : Number(t.daily_cap),
      overnight_fee: Number(t.overnight_fee), overnight_cutoff: String(t.overnight_cutoff).slice(0, 5), lost_ticket_fee: Number(t.lost_ticket_fee),
      charge_during_service: !!t.charge_during_service, currency: t.currency,
    };
    const charge = computeParkingCharge({ intervals: await intervals(trx, tenantId, v, now), tariff, now, tz: await tenantTz(trx, tenantId), waived: v.parking_waived, lostTicket: v.lost_ticket });
    return { tariff: t, charge };
  }

  async function nextVisitNumber(trx: any, tenantId: string) {
    await sql`select pg_advisory_xact_lock(hashtext(${`gereji:visit:${tenantId}`}))`.execute(trx);
    const r = await sql<{ n: number }>`select coalesce(max(substring(visit_number from 5)::int), 0)::int as n from gereji_visits where tenant_id = ${tenantId} and visit_number ~ '^VIS-[0-9]+$'`.execute(trx);
    return `VIS-${String(Number(r.rows[0].n) + 1).padStart(6, '0')}`;
  }

  async function moveInto(trx: any, tenantId: string, request: FastifyRequest, v: any, toSpaceId: string | null, notes?: string | null) {
    let s: any = null;
    if (toSpaceId) {
      s = await space(trx, tenantId, toSpaceId);
      if (s.branch_id !== v.branch_id) throw new HttpError(400, 'That space is at another branch');
      if (!s.active || s.blocked_reason) throw new HttpError(409, `Space ${s.code} is blocked${s.blocked_reason ? `: ${s.blocked_reason}` : ''}`);
      if (SIZE_ORDER.indexOf(v.size_class) > SIZE_ORDER.indexOf(s.size_class)) throw new HttpError(409, `Space ${s.code} takes ${s.size_class} vehicles at most`);
      const held = await sql<any>`select registration from gereji_space_reservations where tenant_id = ${tenantId} and space_id = ${toSpaceId} and status = 'active'
        and period @> now() and (visit_id is distinct from ${v.id})`.execute(trx);
      if (held.rows[0]) throw new HttpError(409, `Space ${s.code} is reserved for ${held.rows[0].registration} right now`);
    }
    const ready = s?.space_type === 'collection';
    await sql`update gereji_visits set current_space_id = ${toSpaceId}, next_action = ${s ? NEXT_ACTION[s.space_type] ?? null : null},
      status = case when ${ready} then 'ready_collection' when status = 'ready_collection' then 'on_site' else status end, updated_at = now()
      where tenant_id = ${tenantId} and id = ${v.id}`.execute(trx);
    await sql`insert into gereji_visit_movements (tenant_id, visit_id, from_space_id, to_space_id, moved_by, notes)
      values (${tenantId}, ${v.id}, ${v.current_space_id}, ${toSpaceId}, ${request.user.sub}, ${notes ?? null})`.execute(trx);
  }

  // ── Setup ─────────────────────────────────────────────────────────────
  server.get('/spaces', async (request) => {
    const { branch_id } = z.object({ branch_id: uuid }).parse(request.query);
    return withTenant(T(request), async trx => ({
      spaces: (await sql<any>`select s.*, v.id as visit_id, v.registration as occupant, v.visit_number,
          (select r.registration from gereji_space_reservations r where r.tenant_id = s.tenant_id and r.space_id = s.id and r.status = 'active' and r.period @> now() limit 1) as reserved_for,
          (select min(lower(r.period)) from gereji_space_reservations r where r.tenant_id = s.tenant_id and r.space_id = s.id and r.status = 'active' and lower(r.period) > now()) as next_reservation_at
        from gereji_yard_spaces s left join gereji_visits v on v.tenant_id = s.tenant_id and v.current_space_id = s.id and v.status in ('on_site', 'ready_collection')
        where s.tenant_id = ${T(request)} and s.branch_id = ${branch_id} order by s.zone, s.code`.execute(trx)).rows,
    }));
  });

  server.post('/spaces', { preHandler: managers }, async (request, reply) => {
    const b = z.object({
      branch_id: uuid, zone: z.string().trim().min(1).max(60), code: z.string().trim().min(1).max(30), space_type: z.enum(SPACE_TYPES),
      size_class: z.enum(['small', 'medium', 'large', 'heavy']).default('large'), max_length_m: z.number().positive().max(60).nullable().optional(),
      plan: z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), w: z.number().min(0.5).max(100), h: z.number().min(0.5).max(100) }).optional(),
    }).parse(request.body);
    return withTenant(T(request), async trx => {
      await branch(trx, T(request), b.branch_id);
      const r = await sql<any>`insert into gereji_yard_spaces (tenant_id, branch_id, zone, code, space_type, size_class, max_length_m, plan_x, plan_y, plan_w, plan_h)
        values (${T(request)}, ${b.branch_id}, ${b.zone}, ${b.code}, ${b.space_type}, ${b.size_class}, ${b.max_length_m ?? null}, ${b.plan?.x ?? null}, ${b.plan?.y ?? null}, ${b.plan?.w ?? null}, ${b.plan?.h ?? null}) returning *`.execute(trx);
      reply.status(201);
      return { space: r.rows[0] };
    });
  });

  server.patch('/spaces/:id', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ active: z.boolean().optional(), blocked_reason: z.string().trim().max(200).nullable().optional(), size_class: z.enum(['small', 'medium', 'large', 'heavy']).optional(),
      zone: z.string().trim().min(1).max(60).optional() }).parse(request.body);
    return withTenant(T(request), async trx => {
      await space(trx, T(request), id);
      const sets = Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => sql`${sql.ref(k)} = ${v}`);
      if (sets.length) await sql`update gereji_yard_spaces set ${sql.join(sets)} where tenant_id = ${T(request)} and id = ${id}`.execute(trx);
      return { space: await space(trx, T(request), id) };
    });
  });

  server.get('/tariffs', async (request) => {
    const { branch_id } = z.object({ branch_id: uuid }).parse(request.query);
    return withTenant(T(request), async trx => ({ tariffs: (await sql<any>`select * from gereji_parking_tariffs where tenant_id = ${T(request)} and branch_id = ${branch_id} order by effective_from desc`.execute(trx)).rows }));
  });

  server.post('/tariffs', { preHandler: managers }, async (request, reply) => {
    const b = z.object({
      branch_id: uuid, name: z.string().trim().min(2).max(120), grace_minutes: z.number().int().min(0).max(1440), hourly_rate: z.number().min(0).max(1e9),
      daily_cap: z.number().min(0).max(1e10).nullable().optional(), overnight_fee: z.number().min(0).max(1e10).default(0),
      overnight_cutoff: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('22:00'), lost_ticket_fee: z.number().min(0).max(1e10).default(0),
      charge_during_service: z.boolean().default(false), effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    }).parse(request.body);
    return withTenant(T(request), async trx => {
      const br = await branch(trx, T(request), b.branch_id);
      const r = await sql<any>`insert into gereji_parking_tariffs (tenant_id, branch_id, name, currency, grace_minutes, hourly_rate, daily_cap, overnight_fee, overnight_cutoff, lost_ticket_fee, charge_during_service, effective_from, effective_to, created_by)
        values (${T(request)}, ${b.branch_id}, ${b.name}, ${currencyFor(br.country)}, ${b.grace_minutes}, ${b.hourly_rate}, ${b.daily_cap ?? null}, ${b.overnight_fee}, ${b.overnight_cutoff}::time,
          ${b.lost_ticket_fee}, ${b.charge_during_service}, ${b.effective_from}::date, ${b.effective_to ?? null}::date, ${request.user.sub}) returning *`.execute(trx);
      reply.status(201);
      return { tariff: r.rows[0] };
    });
  });

  server.get('/wash/services', async (request) => {
    const { branch_id } = z.object({ branch_id: uuid.optional() }).parse(request.query);
    return withTenant(T(request), async trx => ({ services: (await sql<any>`select * from gereji_wash_services where tenant_id = ${T(request)} and active
      and (${branch_id ?? null}::uuid is null or branch_id is null or branch_id = ${branch_id ?? null}::uuid) order by name, size_class`.execute(trx)).rows }));
  });

  server.post('/wash/services', { preHandler: managers }, async (request, reply) => {
    const b = z.object({ branch_id: uuid.nullable().optional(), name: z.string().trim().min(2).max(120), size_class: z.enum(['small', 'medium', 'large', 'heavy']),
      duration_minutes: z.number().int().min(5).max(600), price: z.number().min(0).max(1e10), currency: z.string().length(3).default('TZS') }).parse(request.body);
    return withTenant(T(request), async trx => {
      if (b.branch_id) await branch(trx, T(request), b.branch_id);
      const r = await sql<any>`insert into gereji_wash_services (tenant_id, branch_id, name, size_class, duration_minutes, price, currency)
        values (${T(request)}, ${b.branch_id ?? null}, ${b.name}, ${b.size_class}, ${b.duration_minutes}, ${b.price}, ${b.currency.toUpperCase()}) returning *`.execute(trx);
      reply.status(201);
      return { service: r.rows[0] };
    });
  });

  // ── Board ────────────────────────────────────────────────────────────
  server.get('/board', async (request) => {
    const q = z.object({ branch_id: uuid, overstay_hours: z.coerce.number().min(1).max(720).default(24) }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const tz = await tenantTz(trx, tenantId);
      const occupancy = await sql<any>`select s.space_type, count(*)::int as total,
          count(*) filter (where v.id is not null)::int as occupied,
          count(*) filter (where not s.active or s.blocked_reason is not null)::int as blocked,
          count(*) filter (where v.id is null and exists (select 1 from gereji_space_reservations r where r.tenant_id = s.tenant_id and r.space_id = s.id and r.status = 'active' and r.period @> now()))::int as reserved
        from gereji_yard_spaces s left join gereji_visits v on v.tenant_id = s.tenant_id and v.current_space_id = s.id and v.status in ('on_site', 'ready_collection')
        where s.tenant_id = ${tenantId} and s.branch_id = ${q.branch_id} group by 1 order by 1`.execute(trx);
      const onSite = await sql<any>`select v.id, v.visit_number, v.registration, v.status, v.next_action, v.arrived_at, v.keys_holder, v.job_card_id, s.code as space_code, s.space_type,
          c.name as customer_name, extract(epoch from (now() - v.arrived_at))/3600 as hours_on_site,
          (select count(*)::int from gereji_visit_holds h where h.tenant_id = v.tenant_id and h.visit_id = v.id and h.cleared_at is null) as open_holds
        from gereji_visits v left join gereji_yard_spaces s on s.id = v.current_space_id left join customers c on c.id = v.customer_id and c.tenant_id = v.tenant_id
        where v.tenant_id = ${tenantId} and v.branch_id = ${q.branch_id} and v.status in ('on_site', 'ready_collection') order by v.arrived_at`.execute(trx);
      const arrivals = await sql<any>`select v.id, v.visit_number, v.registration, v.expected_at, v.arrival_type, c.name as customer_name
        from gereji_visits v left join customers c on c.id = v.customer_id and c.tenant_id = v.tenant_id
        where v.tenant_id = ${tenantId} and v.branch_id = ${q.branch_id} and v.status = 'expected'
          and (v.expected_at is null or (v.expected_at at time zone ${tz})::date <= (now() at time zone ${tz})::date) order by v.expected_at nulls last`.execute(trx);
      const washes = await sql<any>`select b.id, b.registration, lower(b.slot) as starts, upper(b.slot) as ends, b.status, w.name as service, s.code as lane
        from gereji_wash_bookings b join gereji_wash_services w on w.id = b.service_id join gereji_yard_spaces s on s.id = b.lane_space_id
        where b.tenant_id = ${tenantId} and b.branch_id = ${q.branch_id} and (lower(b.slot) at time zone ${tz})::date = (now() at time zone ${tz})::date and b.status <> 'cancelled' order by lower(b.slot)`.execute(trx);
      const rows = onSite.rows.map((r: any) => ({ ...r, hours_on_site: Math.round(Number(r.hours_on_site) * 10) / 10 }));
      return {
        occupancy: occupancy.rows, on_site: rows, arrivals: arrivals.rows, washes_today: washes.rows,
        overstays: rows.filter((r: any) => r.status === 'on_site' && r.hours_on_site >= q.overstay_hours),
        uncollected: rows.filter((r: any) => r.status === 'ready_collection' && r.hours_on_site >= q.overstay_hours),
      };
    });
  });

  /** Head office: every branch's occupancy and today's throughput (managers). */
  server.get('/branches/summary', { preHandler: managers }, async (request) => withTenant(T(request), async trx => ({
    branches: (await sql<any>`select l.id, l.name,
        (select count(*)::int from gereji_yard_spaces s where s.tenant_id = l.tenant_id and s.branch_id = l.id and s.active) as spaces,
        (select count(*)::int from gereji_visits v where v.tenant_id = l.tenant_id and v.branch_id = l.id and v.status in ('on_site', 'ready_collection')) as on_site,
        (select count(*)::int from gereji_visits v where v.tenant_id = l.tenant_id and v.branch_id = l.id and v.collected_at >= date_trunc('day', now())) as collected_today,
        (select count(*)::int from gereji_wash_bookings b where b.tenant_id = l.tenant_id and b.branch_id = l.id and b.status = 'completed' and upper(b.slot) >= date_trunc('day', now())) as washes_today
      from locations l where l.tenant_id = ${T(request)} order by l.name`.execute(trx)).rows,
  })));

  // ── Visits ───────────────────────────────────────────────────────────
  server.post('/visits', async (request, reply) => {
    const b = z.object({
      branch_id: uuid, registration: z.string().trim().min(2).max(30), vehicle_id: uuid.optional(), customer_id: uuid.optional(),
      size_class: z.enum(['small', 'medium', 'large', 'heavy']).default('medium'), driver_name: z.string().trim().max(120).optional(), driver_phone: z.string().trim().max(40).optional(),
      arrival_type: z.enum(['booking', 'walk_in', 'tow', 'fleet_requisition']), booking_ref: z.string().trim().max(60).optional(), job_card_id: uuid.optional(),
      expected_at: z.string().datetime({ offset: true }).optional(), arrive_now: z.boolean().default(true), space_id: uuid.optional(),
      keys: z.object({ holder: z.string().trim().min(1).max(120), key_tag: z.string().trim().max(40).optional() }).optional(),
      handover_acknowledged: z.boolean().default(false), request_key: z.string().trim().min(8).max(120).optional(),
    }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      if (b.request_key) {
        const prior = await sql<any>`select id from gereji_visits where tenant_id = ${tenantId} and request_key = ${b.request_key}`.execute(trx);
        if (prior.rows[0]) { reply.status(200); return { visit: await visit(trx, tenantId, prior.rows[0].id), replayed: true }; }
      }
      await branch(trx, tenantId, b.branch_id);
      let customerId = b.customer_id ?? null;
      if (b.vehicle_id) {
        const veh = await sql<any>`select id, customer_id, registration from finance_vehicle_records where tenant_id = ${tenantId} and id = ${b.vehicle_id}`.execute(trx);
        if (!veh.rows[0]) throw new HttpError(404, 'Vehicle not found');
        customerId = customerId ?? veh.rows[0].customer_id;
      }
      if (customerId && !(await sql`select 1 from customers where tenant_id = ${tenantId} and id = ${customerId}`.execute(trx)).rows.length) throw new HttpError(404, 'Customer not found');
      if (b.job_card_id && !(await sql`select 1 from finance_job_cards where tenant_id = ${tenantId} and id = ${b.job_card_id}`.execute(trx)).rows.length) throw new HttpError(404, 'Job card not found');
      const tariff = await tariffFor(trx, tenantId, b.branch_id, new Date());
      const number = await nextVisitNumber(trx, tenantId);
      const ins = await sql<any>`insert into gereji_visits (tenant_id, visit_number, branch_id, customer_id, vehicle_id, registration, size_class, driver_name, driver_phone, arrival_type,
          booking_ref, job_card_id, status, expected_at, arrived_at, tariff_id, keys_holder, handover_acknowledged, request_key, created_by)
        values (${tenantId}, ${number}, ${b.branch_id}, ${customerId}, ${b.vehicle_id ?? null}, ${b.registration.toUpperCase()}, ${b.size_class}, ${b.driver_name ?? null}, ${b.driver_phone ?? null},
          ${b.arrival_type}, ${b.booking_ref ?? null}, ${b.job_card_id ?? null}, ${b.arrive_now ? 'on_site' : 'expected'}, ${b.expected_at ?? null}, ${b.arrive_now ? new Date() : null},
          ${tariff?.id ?? null}, ${b.keys?.holder ?? null}, ${b.handover_acknowledged}, ${b.request_key ?? null}, ${request.user.sub}) returning *`.execute(trx);
      const v = ins.rows[0];
      if (b.keys) await sql`insert into gereji_visit_keys (tenant_id, visit_id, action, holder, key_tag, recorded_by) values (${tenantId}, ${v.id}, 'received', ${b.keys.holder}, ${b.keys.key_tag ?? null}, ${request.user.sub})`.execute(trx);
      if (b.arrive_now) await moveInto(trx, tenantId, request, v, b.space_id ?? null, 'Arrival');
      reply.status(201);
      return { visit: await visit(trx, tenantId, v.id), replayed: false, tariff_missing: !tariff };
    });
  });

  server.get('/visits', async (request) => {
    const q = z.object({ branch_id: uuid, status: z.string().optional(), q: z.string().trim().max(40).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(request.query);
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, m => `\\${m}`)}%` : null;
    return withTenant(T(request), async trx => ({
      visits: (await sql<any>`select v.*, s.code as space_code, c.name as customer_name from gereji_visits v left join gereji_yard_spaces s on s.id = v.current_space_id
          left join customers c on c.id = v.customer_id and c.tenant_id = v.tenant_id
        where v.tenant_id = ${T(request)} and v.branch_id = ${q.branch_id} and (${q.status ?? null}::text is null or v.status = any(string_to_array(${q.status ?? ''}, ',')))
          and (${like}::text is null or v.registration ilike ${like} or v.visit_number ilike ${like}) order by v.created_at desc limit ${q.limit}`.execute(trx)).rows,
    }));
  });

  server.get('/visits/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const v = await visit(trx, tenantId, id);
      const [movements, keys, photos, holds, washes, job, customer, br] = await Promise.all([
        sql<any>`select m.*, f.code as from_code, t.code as to_code, t.space_type as to_type, u.name as moved_by_name from gereji_visit_movements m
          left join gereji_yard_spaces f on f.id = m.from_space_id left join gereji_yard_spaces t on t.id = m.to_space_id left join users u on u.id = m.moved_by and u.tenant_id = m.tenant_id
          where m.tenant_id = ${tenantId} and m.visit_id = ${id} order by m.moved_at, m.id`.execute(trx),
        sql<any>`select k.*, u.name as recorded_by_name from gereji_visit_keys k left join users u on u.id = k.recorded_by and u.tenant_id = k.tenant_id where k.tenant_id = ${tenantId} and k.visit_id = ${id} order by k.at`.execute(trx),
        sql<any>`select * from gereji_visit_photos where tenant_id = ${tenantId} and visit_id = ${id} order by at`.execute(trx),
        sql<any>`select * from gereji_visit_holds where tenant_id = ${tenantId} and visit_id = ${id} order by placed_at`.execute(trx),
        sql<any>`select b.*, lower(b.slot) as starts, upper(b.slot) as ends, w.name as service, (select package_id from gereji_wash_redemptions r where r.booking_id = b.id) as package_id
          from gereji_wash_bookings b join gereji_wash_services w on w.id = b.service_id where b.tenant_id = ${tenantId} and b.visit_id = ${id} order by lower(b.slot)`.execute(trx),
        v.job_card_id ? sql<any>`select j.id, j.status, w.reference, w.invoice_id from finance_job_cards j join finance_industry_work w on w.id = j.work_id where j.tenant_id = ${tenantId} and j.id = ${v.job_card_id}`.execute(trx) : Promise.resolve({ rows: [] }),
        v.customer_id ? sql<any>`select id, name, phone from customers where tenant_id = ${tenantId} and id = ${v.customer_id}`.execute(trx) : Promise.resolve({ rows: [] }),
        branch(trx, tenantId, v.branch_id),
      ]);
      const { tariff, charge } = await chargeFor(trx, tenantId, v);
      return { visit: v, branch: br, customer: customer.rows[0] ?? null, job_card: job.rows[0] ?? null, movements: movements.rows, keys: keys.rows, photos: photos.rows,
        holds: holds.rows, washes: washes.rows, tariff, parking: charge };
    });
  });

  server.post('/visits/:id/arrive', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ space_id: uuid.optional(), keys: z.object({ holder: z.string().trim().min(1).max(120), key_tag: z.string().trim().max(40).optional() }).optional(), handover_acknowledged: z.boolean().default(false) }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const v = await visit(trx, tenantId, id, true);
      if (v.status !== 'expected') throw new HttpError(409, `This visit is already ${v.status.replace('_', ' ')}`);
      const tariff = v.tariff_id ? null : await tariffFor(trx, tenantId, v.branch_id, new Date());
      await sql`update gereji_visits set status = 'on_site', arrived_at = now(), handover_acknowledged = ${b.handover_acknowledged}, keys_holder = coalesce(${b.keys?.holder ?? null}, keys_holder),
        tariff_id = coalesce(tariff_id, ${tariff?.id ?? null}), updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      if (b.keys) await sql`insert into gereji_visit_keys (tenant_id, visit_id, action, holder, key_tag, recorded_by) values (${tenantId}, ${id}, 'received', ${b.keys.holder}, ${b.keys.key_tag ?? null}, ${request.user.sub})`.execute(trx);
      await moveInto(trx, tenantId, request, { ...v, status: 'on_site' }, b.space_id ?? null, 'Arrival');
      return { visit: await visit(trx, tenantId, id) };
    });
  });

  server.post('/visits/:id/move', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ to_space_id: uuid, notes: z.string().max(500).optional() }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const v = await visit(trx, tenantId, id, true);
      if (!['on_site', 'ready_collection'].includes(v.status)) throw new HttpError(409, 'Only a vehicle on site can be moved');
      if (v.current_space_id === b.to_space_id) return { visit: v, unchanged: true };
      await moveInto(trx, tenantId, request, v, b.to_space_id, b.notes);
      return { visit: await visit(trx, tenantId, id) };
    });
  });

  server.post('/visits/:id/keys', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ action: z.enum(['received', 'transferred', 'returned_to_owner']), holder: z.string().trim().min(1).max(120), key_tag: z.string().trim().max(40).optional(), note: z.string().max(500).optional() }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      await visit(trx, tenantId, id, true);
      await sql`insert into gereji_visit_keys (tenant_id, visit_id, action, holder, key_tag, note, recorded_by) values (${tenantId}, ${id}, ${b.action}, ${b.holder}, ${b.key_tag ?? null}, ${b.note ?? null}, ${request.user.sub})`.execute(trx);
      await sql`update gereji_visits set keys_holder = ${b.action === 'returned_to_owner' ? null : b.holder}, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      reply.status(201);
      return { ok: true };
    });
  });

  server.post('/visits/:id/photos', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ stage: z.enum(['arrival', 'condition', 'before_wash', 'after_wash', 'collection']), url: imageUrl, note: z.string().max(500).optional() }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      await visit(trx, tenantId, id);
      const r = await sql<any>`insert into gereji_visit_photos (tenant_id, visit_id, stage, url, note, taken_by) values (${tenantId}, ${id}, ${b.stage}, ${b.url}, ${b.note ?? null}, ${request.user.sub}) returning *`.execute(trx);
      reply.status(201);
      return { photo: r.rows[0] };
    });
  });

  server.post('/visits/:id/holds', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ reason: z.string().trim().min(3).max(300) }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      await visit(trx, tenantId, id);
      const r = await sql<any>`insert into gereji_visit_holds (tenant_id, visit_id, reason, placed_by) values (${tenantId}, ${id}, ${b.reason}, ${request.user.sub}) returning *`.execute(trx);
      reply.status(201);
      return { hold: r.rows[0] };
    });
  });

  server.post('/visits/:id/holds/:holdId/clear', { preHandler: managers }, async (request) => {
    const { id, holdId } = z.object({ id: uuid, holdId: uuid }).parse(request.params);
    const b = z.object({ note: z.string().trim().min(3).max(300) }).parse(request.body);
    return withTenant(T(request), async trx => {
      const r = await sql`update gereji_visit_holds set cleared_by = ${request.user.sub}, cleared_at = now(), clear_note = ${b.note}
        where tenant_id = ${T(request)} and visit_id = ${id} and id = ${holdId} and cleared_at is null returning id`.execute(trx);
      if (!r.rows.length) throw new HttpError(404, 'Open hold not found');
      return { ok: true };
    });
  });

  server.post('/visits/:id/waive-parking', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ reason: z.string().trim().min(5).max(300) }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const v = await visit(trx, tenantId, id, true);
      if (v.invoice_id) throw new HttpError(409, 'This visit is already billed');
      await sql`update gereji_visits set parking_waived = true, waiver_reason = ${b.reason}, waived_by = ${request.user.sub}, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return { ok: true };
    });
  });

  /** Settle the visit into one invoice (parking + washes + the job's unbilled lines). Repeat calls return the same invoice. */
  server.post('/visits/:id/settle', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    // approve_job_lines: like job-card billing, the person settling approves the job's open lines (recorded as theirs).
    const b = z.object({ lost_ticket: z.boolean().default(false), approve_job_lines: z.boolean().default(false) }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const v = await visit(trx, tenantId, id, true);
      if (v.invoice_id) return { invoice_id: v.invoice_id, replayed: true };
      if (!['on_site', 'ready_collection'].includes(v.status)) throw new HttpError(409, `A ${v.status.replace('_', ' ')} visit can't be billed`);
      if (b.lost_ticket) { await sql`update gereji_visits set lost_ticket = true where tenant_id = ${tenantId} and id = ${id}`.execute(trx); v.lost_ticket = true; }
      const lines: GerejiInvoiceLine[] = [];
      const { tariff, charge } = await chargeFor(trx, tenantId, v);
      if (charge && charge.total > 0) lines.push({ name: `Parking ${v.registration} (${v.visit_number}): ${charge.lines.join('; ')}`.slice(0, 300), qty: 1, rate: charge.total, unit: 'visit', line_group: v.visit_number });
      // Completed washes not covered by a package and not billed on their own.
      const washes = await sql<any>`select b.id, b.price, w.name from gereji_wash_bookings b join gereji_wash_services w on w.id = b.service_id
        where b.tenant_id = ${tenantId} and b.visit_id = ${id} and b.status = 'completed' and b.invoice_id is null
          and not exists (select 1 from gereji_wash_redemptions r where r.booking_id = b.id) for update of b`.execute(trx);
      for (const w of washes.rows) lines.push({ name: `${w.name} (${v.registration})`, qty: 1, rate: Number(w.price), unit: 'wash', line_group: v.visit_number });
      // The job card's approved, unbilled lines join this invoice and are marked invoiced.
      let workId: string | null = null, jobLineIds: string[] = [];
      if (v.job_card_id) {
        const jc = await sql<any>`select j.work_id, w.invoice_id from finance_job_cards j join finance_industry_work w on w.id = j.work_id where j.tenant_id = ${tenantId} and j.id = ${v.job_card_id} for update of j`.execute(trx);
        if (b.approve_job_lines) {
          await sql`update finance_industry_work_lines set approved = true, approved_by = ${request.user.sub}, approved_at = now()
            where tenant_id = ${tenantId} and work_id = ${jc.rows[0].work_id} and not approved and invoice_id is null`.execute(trx);
        }
        const pending = await sql<{ n: number }>`select count(*)::int as n from finance_industry_work_lines where tenant_id = ${tenantId} and work_id = ${jc.rows[0].work_id} and not approved and invoice_id is null`.execute(trx);
        if (pending.rows[0].n > 0) throw new HttpError(409, `The job card has ${pending.rows[0].n} unapproved line(s): approve them (or settle with approve_job_lines) before billing the visit`);
        const unbilled = await sql<{ n: number }>`select count(*)::int as n from finance_industry_work_lines where tenant_id = ${tenantId} and work_id = ${jc.rows[0].work_id} and approved and billable and invoice_id is null`.execute(trx);
        if (unbilled.rows[0].n > 0) {
          const billing = await prepareIndustryBilling(trx, tenantId, jc.rows[0].work_id);
          lines.push(...billing.items.map(i => ({ name: i.name, qty: i.qty, rate: i.rate, unit: i.unit, line_group: i.line_group })));
          workId = jc.rows[0].work_id; jobLineIds = billing.lines.map(l => l.id);
        }
      }
      if (lines.length === 0) {
        await sql`update gereji_visits set updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
        return { invoice_id: null, nothing_to_bill: true, parking: charge };
      }
      if (!v.customer_id) throw new HttpError(409, 'Choose the customer to bill before settling this visit');
      const currency = tariff?.currency ?? currencyFor((await branch(trx, tenantId, v.branch_id)).country);
      const { invoice, grand } = await issueGerejiInvoice(trx, tenantId, request.user.sub, {
        customerId: v.customer_id, currency, workId, lines, notes: `Visit ${v.visit_number} · ${v.registration}`, description: `Gereji visit ${v.visit_number}`,
      });
      if (workId) await attachIndustryInvoice(trx, tenantId, workId, jobLineIds, invoice.id);
      if (washes.rows.length) await sql`update gereji_wash_bookings set invoice_id = ${invoice.id} where tenant_id = ${tenantId} and id = any(${washes.rows.map((w: any) => w.id)})`.execute(trx);
      await sql`update gereji_visits set invoice_id = ${invoice.id}, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      // Wash deposits already taken count as payments on this invoice (once each).
      const deposits = await sql<any>`select id, deposit_amount from gereji_wash_bookings where tenant_id = ${tenantId} and visit_id = ${id} and deposit_amount > 0 and invoice_id = ${invoice.id}`.execute(trx);
      for (const d of deposits.rows) {
        await recordInvoicePayment(trx, tenantId, invoice.id, { amount: Number(d.deposit_amount), method: 'deposit', paymentDate: new Date().toISOString().slice(0, 10), note: `Wash deposit ${d.id}`, requestKey: `wash-deposit-${d.id}`, actorId: request.user.sub, actorName: 'Gereji' } as any);
      }
      return { invoice_id: invoice.id, invoice_number: invoice.invoice_number, total: grand, lines: lines.length, parking: charge, replayed: false };
    });
  });

  /** Release the vehicle: needs no open holds, the bill issued (or nothing to bill), and paid unless a manager releases it on account. */
  server.post('/visits/:id/collect', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ collected_by_name: z.string().trim().min(2).max(120), authority_checked: z.literal(true), keys_returned: z.boolean(), on_account: z.boolean().default(false) }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const v = await visit(trx, tenantId, id, true);
      if (v.status === 'collected') return { visit: v, replayed: true };
      if (!['on_site', 'ready_collection'].includes(v.status)) throw new HttpError(409, `A ${v.status} visit can't be collected`);
      const holds = await sql<any>`select reason from gereji_visit_holds where tenant_id = ${tenantId} and visit_id = ${id} and cleared_at is null`.execute(trx);
      if (holds.rows.length) throw new HttpError(409, `On hold: ${holds.rows.map((h: any) => h.reason).join('; ')}`);
      if (!b.keys_returned) throw new HttpError(409, 'Hand the keys back before release');
      if (!v.invoice_id) {
        const { charge } = await chargeFor(trx, tenantId, v);
        const unbilledWash = await sql`select 1 from gereji_wash_bookings b where b.tenant_id = ${tenantId} and b.visit_id = ${id} and b.status = 'completed' and b.invoice_id is null and not exists (select 1 from gereji_wash_redemptions r where r.booking_id = b.id)`.execute(trx);
        if ((charge && charge.total > 0) || unbilledWash.rows.length) throw new HttpError(409, 'Settle the visit before release');
      } else {
        const inv = await sql<any>`select status from sales_invoices where tenant_id = ${tenantId} and id = ${v.invoice_id}`.execute(trx);
        if (inv.rows[0]?.status !== 'Paid') {
          if (!b.on_account) throw new HttpError(409, 'The bill is not paid; take payment or release on account');
          if (!isManager(request)) throw new HttpError(403, 'Releasing an unpaid vehicle on account needs a manager');
        }
      }
      await sql`insert into gereji_visit_keys (tenant_id, visit_id, action, holder, recorded_by) values (${tenantId}, ${id}, 'returned_to_owner', ${b.collected_by_name}, ${request.user.sub})`.execute(trx);
      await sql`insert into gereji_visit_movements (tenant_id, visit_id, from_space_id, to_space_id, moved_by, notes) values (${tenantId}, ${id}, ${v.current_space_id}, null, ${request.user.sub}, 'Collected')`.execute(trx);
      await sql`update gereji_visits set status = 'collected', collected_at = now(), collected_by_name = ${b.collected_by_name}, keys_holder = null, next_action = null, updated_at = now()
        where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      await sql`update gereji_space_reservations set status = 'released' where tenant_id = ${tenantId} and visit_id = ${id} and status = 'active'`.execute(trx);
      return { visit: await visit(trx, tenantId, id), replayed: false };
    });
  });

  // ── Space reservations ───────────────────────────────────────────────
  server.post('/spaces/:id/reservations', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ registration: z.string().trim().min(2).max(30), from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }), visit_id: uuid.optional() })
      .refine(x => new Date(x.to) > new Date(x.from), 'The reservation must end after it starts').parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const s = await space(trx, tenantId, id);
      if (!s.active || s.blocked_reason) throw new HttpError(409, `Space ${s.code} is blocked`);
      if (b.visit_id) await visit(trx, tenantId, b.visit_id);
      const r = await sql<any>`insert into gereji_space_reservations (tenant_id, space_id, visit_id, registration, period, created_by)
        values (${tenantId}, ${id}, ${b.visit_id ?? null}, ${b.registration.toUpperCase()}, tstzrange(${b.from}::timestamptz, ${b.to}::timestamptz, '[)'), ${request.user.sub}) returning *`.execute(trx);
      reply.status(201);
      return { reservation: r.rows[0] };
    });
  });

  server.post('/reservations/:id/release', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    return withTenant(T(request), async trx => {
      const r = await sql`update gereji_space_reservations set status = 'released' where tenant_id = ${T(request)} and id = ${id} and status = 'active' returning id`.execute(trx);
      if (!r.rows.length) throw new HttpError(404, 'Active reservation not found');
      return { ok: true };
    });
  });

  // ── Wash ─────────────────────────────────────────────────────────────
  server.get('/wash/slots', async (request) => {
    const q = z.object({ branch_id: uuid, service_id: uuid, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), open: z.string().regex(/^\d{2}:\d{2}$/).default('07:00'), close: z.string().regex(/^\d{2}:\d{2}$/).default('19:00') }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const tz = await tenantTz(trx, tenantId);
      const svc = (await sql<any>`select * from gereji_wash_services where tenant_id = ${tenantId} and id = ${q.service_id} and active`.execute(trx)).rows[0];
      if (!svc) throw new HttpError(404, 'Wash service not found');
      const lanes = await sql<any>`select id, code, size_class from gereji_yard_spaces where tenant_id = ${tenantId} and branch_id = ${q.branch_id} and space_type = 'wash_lane' and active and blocked_reason is null
        and array_position(array['small','medium','large','heavy'], size_class) >= array_position(array['small','medium','large','heavy'], ${svc.size_class}) order by code`.execute(trx);
      // Candidate starts every 15 minutes inside opening hours (local), free on at least one lane.
      const slots = await sql<any>`with c as (
          select gs as starts from generate_series((${q.date}::date + ${q.open}::time) at time zone ${tz}, (${q.date}::date + ${q.close}::time) at time zone ${tz} - make_interval(mins => ${svc.duration_minutes}::int), interval '15 minutes') gs
        )
        select c.starts, array_agg(l.id) filter (where not exists (select 1 from gereji_wash_bookings b where b.tenant_id = ${tenantId} and b.lane_space_id = l.id
            and b.status in ('booked', 'in_progress') and b.slot && tstzrange(c.starts, c.starts + make_interval(mins => ${svc.duration_minutes}::int), '[)'))) as free_lanes
        from c cross join (select id from gereji_yard_spaces where id = any(${lanes.rows.map((l: any) => l.id)}::uuid[])) l
        where c.starts > now() group by c.starts order by c.starts`.execute(trx);
      return { service: svc, lanes: lanes.rows, slots: slots.rows.map((s: any) => ({ starts: s.starts, free_lanes: (s.free_lanes ?? []).filter(Boolean) })).filter((s: any) => s.free_lanes.length) };
    });
  });

  server.post('/wash/bookings', async (request, reply) => {
    const b = z.object({
      branch_id: uuid, lane_space_id: uuid, service_id: uuid, starts: z.string().datetime({ offset: true }), registration: z.string().trim().min(2).max(30),
      customer_id: uuid.optional(), visit_id: uuid.optional(), package_id: uuid.optional(), deposit_amount: z.number().min(0).max(1e10).default(0),
      request_key: z.string().trim().min(8).max(120).optional(),
    }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      if (b.request_key) {
        const prior = await sql<any>`select * from gereji_wash_bookings where tenant_id = ${tenantId} and request_key = ${b.request_key}`.execute(trx);
        if (prior.rows[0]) { reply.status(200); return { booking: prior.rows[0], replayed: true }; }
      }
      await branch(trx, tenantId, b.branch_id);
      const svc = (await sql<any>`select * from gereji_wash_services where tenant_id = ${tenantId} and id = ${b.service_id} and active`.execute(trx)).rows[0];
      if (!svc) throw new HttpError(404, 'Wash service not found');
      const lane = await space(trx, tenantId, b.lane_space_id);
      if (lane.space_type !== 'wash_lane' || lane.branch_id !== b.branch_id) throw new HttpError(400, 'Choose a wash lane at this branch');
      if (!lane.active || lane.blocked_reason) throw new HttpError(409, `Lane ${lane.code} is closed`);
      if (SIZE_ORDER.indexOf(svc.size_class) > SIZE_ORDER.indexOf(lane.size_class)) throw new HttpError(409, `Lane ${lane.code} can't take ${svc.size_class} vehicles`);
      let customerId = b.customer_id ?? null;
      if (b.visit_id) { const v = await visit(trx, tenantId, b.visit_id); customerId = customerId ?? v.customer_id; if (v.branch_id !== b.branch_id) throw new HttpError(400, 'That visit is at another branch'); }
      if (customerId && !(await sql`select 1 from customers where tenant_id = ${tenantId} and id = ${customerId}`.execute(trx)).rows.length) throw new HttpError(404, 'Customer not found');
      const start = new Date(b.starts), end = new Date(start.getTime() + Number(svc.duration_minutes) * 60_000);
      const ins = await sql<any>`insert into gereji_wash_bookings (tenant_id, branch_id, lane_space_id, service_id, visit_id, customer_id, registration, slot, price, currency, deposit_amount, request_key, created_by)
        values (${tenantId}, ${b.branch_id}, ${b.lane_space_id}, ${b.service_id}, ${b.visit_id ?? null}, ${customerId}, ${b.registration.toUpperCase()},
          tstzrange(${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz, '[)'), ${svc.price}, ${svc.currency}, ${b.deposit_amount}, ${b.request_key ?? null}, ${request.user.sub}) returning *`.execute(trx);
      const booking = ins.rows[0];
      if (b.package_id) {
        const pk = (await sql<any>`select p.*, (select count(*)::int from gereji_wash_redemptions r where r.package_id = p.id) as used from gereji_wash_packages p
          where p.tenant_id = ${tenantId} and p.id = ${b.package_id} for update`.execute(trx)).rows[0];
        if (!pk) throw new HttpError(404, 'Package not found');
        if (pk.customer_id !== customerId) throw new HttpError(409, 'That package belongs to another customer');
        if (pk.status !== 'active' || (pk.expires_at && new Date(pk.expires_at) < new Date())) throw new HttpError(409, 'That package is not active');
        if (pk.service_id && pk.service_id !== b.service_id) throw new HttpError(409, 'That package covers a different wash');
        if (pk.used >= pk.total_washes) throw new HttpError(409, 'That package has no washes left');
        await sql`insert into gereji_wash_redemptions (tenant_id, package_id, booking_id, redeemed_by) values (${tenantId}, ${pk.id}, ${booking.id}, ${request.user.sub})`.execute(trx);
        if (pk.used + 1 >= pk.total_washes) await sql`update gereji_wash_packages set status = 'exhausted' where id = ${pk.id}`.execute(trx);
      }
      reply.status(201);
      return { booking, replayed: false };
    });
  });

  server.patch('/wash/bookings/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ status: z.enum(['in_progress', 'completed', 'cancelled', 'no_show']), starts: z.string().datetime({ offset: true }).optional() }).parse(request.body);
    const tenantId = T(request);
    const FLOW: Record<string, string[]> = { booked: ['in_progress', 'cancelled', 'no_show'], in_progress: ['completed'], completed: [], cancelled: [], no_show: [] };
    return withTenant(tenantId, async trx => {
      const bk = (await sql<any>`select * from gereji_wash_bookings where tenant_id = ${tenantId} and id = ${id} for update`.execute(trx)).rows[0];
      if (!bk) throw new HttpError(404, 'Booking not found');
      if (!FLOW[bk.status]?.includes(b.status)) throw new HttpError(409, `A ${bk.status.replace('_', ' ')} wash can't become ${b.status.replace('_', ' ')}`);
      await sql`update gereji_wash_bookings set status = ${b.status} where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      // Cancelled before any work: the prepaid wash goes back on the package.
      if (b.status === 'cancelled') {
        const r = await sql<any>`delete from gereji_wash_redemptions where tenant_id = ${tenantId} and booking_id = ${id} returning package_id`.execute(trx);
        if (r.rows[0]) await sql`update gereji_wash_packages set status = 'active' where tenant_id = ${tenantId} and id = ${r.rows[0].package_id} and status = 'exhausted'`.execute(trx);
      }
      return { booking: (await sql<any>`select * from gereji_wash_bookings where id = ${id}`.execute(trx)).rows[0] };
    });
  });

  /** A wash not part of a visit is billed on its own (deposit applied, prepaid washes not charged). */
  server.post('/wash/bookings/:id/settle', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const bk = (await sql<any>`select b.*, w.name from gereji_wash_bookings b join gereji_wash_services w on w.id = b.service_id where b.tenant_id = ${tenantId} and b.id = ${id} for update of b`.execute(trx)).rows[0];
      if (!bk) throw new HttpError(404, 'Booking not found');
      if (bk.invoice_id) return { invoice_id: bk.invoice_id, replayed: true };
      if (bk.visit_id) throw new HttpError(409, 'This wash is part of a visit; it is billed with the visit');
      if (bk.status !== 'completed') throw new HttpError(409, 'Finish the wash before billing it');
      const redeemed = (await sql`select 1 from gereji_wash_redemptions where booking_id = ${id}`.execute(trx)).rows.length > 0;
      if (redeemed) return { invoice_id: null, prepaid: true };
      if (!bk.customer_id) throw new HttpError(409, 'Choose the customer to bill');
      const { invoice, grand } = await issueGerejiInvoice(trx, tenantId, request.user.sub, {
        customerId: bk.customer_id, currency: bk.currency, lines: [{ name: `${bk.name} (${bk.registration})`, qty: 1, rate: Number(bk.price), unit: 'wash', line_group: 'Wash' }],
        notes: `Wash ${bk.registration}`, description: `Gereji wash ${bk.registration}`,
      });
      await sql`update gereji_wash_bookings set invoice_id = ${invoice.id} where id = ${id}`.execute(trx);
      if (Number(bk.deposit_amount) > 0) await recordInvoicePayment(trx, tenantId, invoice.id, { amount: Number(bk.deposit_amount), method: 'deposit', paymentDate: new Date().toISOString().slice(0, 10), note: `Wash deposit ${id}`, requestKey: `wash-deposit-${id}`, actorId: request.user.sub, actorName: 'Gereji' } as any);
      return { invoice_id: invoice.id, invoice_number: invoice.invoice_number, total: grand, replayed: false };
    });
  });

  /** Sell a prepaid wash package (invoiced when sold; each wash then redeems one). */
  server.post('/wash/packages', async (request, reply) => {
    const b = z.object({ customer_id: uuid, service_id: uuid.optional(), name: z.string().trim().min(2).max(120), total_washes: z.number().int().min(1).max(500),
      price: z.number().min(0).max(1e10), currency: z.string().length(3).default('TZS'), expires_at: z.string().datetime({ offset: true }).optional() }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      if (!(await sql`select 1 from customers where tenant_id = ${tenantId} and id = ${b.customer_id}`.execute(trx)).rows.length) throw new HttpError(404, 'Customer not found');
      if (b.service_id && !(await sql`select 1 from gereji_wash_services where tenant_id = ${tenantId} and id = ${b.service_id}`.execute(trx)).rows.length) throw new HttpError(404, 'Wash service not found');
      const { invoice } = await issueGerejiInvoice(trx, tenantId, request.user.sub, {
        customerId: b.customer_id, currency: b.currency.toUpperCase(), lines: [{ name: `${b.name}: ${b.total_washes} prepaid washes`, qty: 1, rate: b.price, unit: 'package', line_group: 'Wash package' }],
        notes: `Prepaid wash package`, description: `Gereji wash package ${b.name}`,
      });
      const r = await sql<any>`insert into gereji_wash_packages (tenant_id, customer_id, service_id, name, total_washes, price, currency, invoice_id, expires_at, created_by)
        values (${tenantId}, ${b.customer_id}, ${b.service_id ?? null}, ${b.name}, ${b.total_washes}, ${b.price}, ${b.currency.toUpperCase()}, ${invoice.id}, ${b.expires_at ?? null}, ${request.user.sub}) returning *`.execute(trx);
      reply.status(201);
      return { package: r.rows[0], invoice_id: invoice.id };
    });
  });

  server.get('/wash/packages', async (request) => {
    const { customer_id } = z.object({ customer_id: uuid }).parse(request.query);
    return withTenant(T(request), async trx => ({
      packages: (await sql<any>`select p.*, p.total_washes - (select count(*)::int from gereji_wash_redemptions r where r.package_id = p.id) as remaining
        from gereji_wash_packages p where p.tenant_id = ${T(request)} and p.customer_id = ${customer_id} order by p.sold_at desc`.execute(trx)).rows,
    }));
  });
}
