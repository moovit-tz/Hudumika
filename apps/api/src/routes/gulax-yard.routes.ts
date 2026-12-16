import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { dbPlatform, withTenant } from '../db/client.js';
import { hasActiveAddonGrant, requireEntitlement } from '../middleware/entitlement.js';
import { issueGulaxInvoice, type GulaxInvoiceLine } from '../lib/gulax-invoice.js';
import { prepareIndustryBilling, attachIndustryInvoice } from '../services/finance-industry-work.service.js';
import { recordInvoicePayment } from '../services/invoice-payment.service.js';
import { visitParkingCharge, yardLinesForVisit, markYardBilled } from '../services/gulax-yard-billing.service.js';
import * as NotesService from '../services/notes.service.js';

/**
 * Gulax yard, parking, wash and visits (migration 951), /v1/gulax/yard.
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
/**
 * Two paid add-ons (migrations 1042, 1043): Yard & Parking and Wash Bays. Each one's endpoints close while
 * it is off (records kept). Spaces, the board, booking links and vehicle lookup serve whichever is on.
 */
const addonsOn = async (tenantId: string) => {
  const [yard, wash] = await Promise.all([hasActiveAddonGrant(tenantId, 'gulax.yard'), hasActiveAddonGrant(tenantId, 'gulax.wash')]);
  return { yard, wash };
};
const sharedRoute = (url: string) => /\/(spaces|spaces\/:id|board|branches\/summary|booking-links|booking-links\/:id\/revoke|vehicle-context)$/.test(url);
/** With one add-on on, only its own spaces show; a space with a vehicle in it always shows in the yard. */
const visibleSpaces = (on: { yard: boolean; wash: boolean }) =>
  on.yard && on.wash ? sql`true` : on.wash ? sql`s.space_type = 'wash_lane'` : sql`(s.space_type <> 'wash_lane' or v.id is not null)`;
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
const SIZE_ORDER = ['small', 'medium', 'large', 'heavy'];
const SPACE_TYPES = ['parking', 'wash_lane', 'reception', 'inspection', 'workshop_bay', 'secure_storage', 'collection', 'berth', 'dry_dock'] as const;
const NEXT_ACTION: Record<string, string> = {
  reception: 'Check in and park', parking: 'Waiting', secure_storage: 'In secure storage', inspection: 'Inspect',
  workshop_bay: 'Repair in progress', wash_lane: 'Wash in progress', collection: 'Ready for collection',
};
const imageUrl = z.string().max(2000).refine(v => /^https:\/\//.test(v) || /^\/uploads\/[A-Za-z0-9._-]+$/.test(v), 'Photo must be an uploaded file or an https link');

async function space(trx: any, tenantId: string, id: string) {
  const r = await sql<any>`select * from gulax_yard_spaces where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
  if (!r.rows[0]) throw new HttpError(404, 'Space not found');
  return r.rows[0];
}
async function nextVisitNumber(trx: any, tenantId: string) {
  await sql`select pg_advisory_xact_lock(hashtext(${`gulax:visit:${tenantId}`}))`.execute(trx);
  const r = await sql<{ n: number }>`select coalesce(max(substring(visit_number from 5)::int), 0)::int as n from gulax_visits where tenant_id = ${tenantId} and visit_number ~ '^VIS-[0-9]+$'`.execute(trx);
  return `VIS-${String(Number(r.rows[0].n) + 1).padStart(6, '0')}`;
}
async function tenantTz(trx: any, tenantId: string): Promise<string> {
  const r = await sql<{ tz: string | null }>`select prefs->>'timezone' as tz from gulax_workspace_settings where tenant_id = ${tenantId}`.execute(trx);
  const tz = r.rows[0]?.tz;
  return tz && /^[A-Za-z]+(\/[A-Za-z_+-]+){0,2}$/.test(tz) ? tz : 'Africa/Dar_es_Salaam';
}
const currencyFor = (country: string | null) => ({ TZ: 'TZS', KE: 'KES', UG: 'UGX', RW: 'RWF', BI: 'BIF', ZM: 'ZMW', MW: 'MWK', CD: 'CDF' } as Record<string, string>)[(country ?? '').toUpperCase()] ?? 'TZS';

function inferVehicleSizeClass(make?: string | null, model?: string | null, engineSize?: string | null): 'small' | 'medium' | 'large' | 'heavy' {
  const text = `${make ?? ''} ${model ?? ''} ${engineSize ?? ''}`.toLowerCase();
  if (/(actros|hino|fuso|canter|scania|tipper|trailer|semi|bus|coaster|heavy|truck|500 series)/.test(text)) return 'heavy';
  if (/(land cruiser|patrol|hilux|fortuner|prado|ranger|defender|discovery|suv|4x4|pickup|van|hiace|sprinter|hardtop|touareg|cayenne|\bx5\b|\bx7\b|\bq7\b)/.test(text)) return 'large';
  if (/(moto|bike|scooter|boda|bajaj|tvs|boxer|vespa|quad)/.test(text)) return 'small';
  return 'medium';
}

async function appendVehicleYardNote(trx: any, tenantId: string, vehicleId: string | null | undefined, entry: string | null | undefined) {
  const clean = entry?.trim();
  if (!vehicleId || !clean) return;
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const line = `[Yard ${stamp}] ${clean}`;
  await sql`update finance_vehicle_records
    set notes = case when notes is null or btrim(notes) = '' then ${line} else notes || E'\n' || ${line} end,
        updated_at = now()
    where tenant_id = ${tenantId} and id = ${vehicleId}`.execute(trx);
}

export async function gulaxYardRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));
  server.addHook('preHandler', async (request, reply) => {
    const on = await addonsOn(T(request));
    const url = request.routeOptions.url ?? '';
    const off = (msg: string) => reply.status(403).send({ error: `${msg} switched off for this workspace.`, code: 'ADDON_OFF' });
    if (sharedRoute(url)) { if (!on.yard && !on.wash) return off('Yard & Parking and Wash Bays are'); }
    else if (url.includes('/wash/')) { if (!on.wash) return off('Wash Bays is'); }
    else if (!on.yard) return off('Yard & Parking is');
  });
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
  async function visit(trx: any, tenantId: string, id: string, lock = false) {
    const r = await sql<any>`select * from gulax_visits where tenant_id = ${tenantId} and id = ${id} ${lock ? sql`for update` : sql``}`.execute(trx);
    if (!r.rows[0]) throw new HttpError(404, 'Visit not found');
    return r.rows[0];
  }
  /** A job card a yard visit may link to: this tenant's, and still open (not cancelled or delivered). */
  async function openJobCard(trx: any, tenantId: string, id: string) {
    const r = await sql<any>`select j.id, j.vehicle_id, j.status, w.customer_id, w.reference from finance_job_cards j join finance_industry_work w on w.id = j.work_id
      where j.tenant_id = ${tenantId} and j.id = ${id}`.execute(trx);
    const j = r.rows[0];
    if (!j) throw new HttpError(404, 'Job card not found');
    if (['cancelled', 'delivered'].includes(j.status)) throw new HttpError(409, `Job card ${j.reference} is ${j.status}; link an open one`);
    return j as { id: string; vehicle_id: string | null; status: string; customer_id: string | null; reference: string };
  }
  async function tariffFor(trx: any, tenantId: string, branchId: string, at: Date) {
    const r = await sql<any>`select * from gulax_parking_tariffs where tenant_id = ${tenantId} and branch_id = ${branchId}
      and effective_from <= ${at.toISOString().slice(0, 10)}::date and (effective_to is null or effective_to >= ${at.toISOString().slice(0, 10)}::date)
      order by effective_from desc, created_at desc limit 1`.execute(trx);
    return r.rows[0] ?? null;
  }

  /** Parking priced by the shared yard billing service (also used by the job card's invoice). */
  const chargeFor = (trx: any, tenantId: string, v: any, now = new Date()) => visitParkingCharge(trx, tenantId, v, now);

  async function moveInto(trx: any, tenantId: string, request: FastifyRequest, v: any, toSpaceId: string | null, notes?: string | null) {
    let s: any = null;
    if (toSpaceId) {
      s = await space(trx, tenantId, toSpaceId);
      if (s.branch_id !== v.branch_id) throw new HttpError(400, 'That space is at another branch');
      if (!s.active || s.blocked_reason) throw new HttpError(409, `Space ${s.code} is blocked${s.blocked_reason ? `: ${s.blocked_reason}` : ''}`);
      if (SIZE_ORDER.indexOf(v.size_class) > SIZE_ORDER.indexOf(s.size_class)) throw new HttpError(409, `Space ${s.code} takes ${s.size_class} vehicles at most`);
      const held = await sql<any>`select registration from gulax_space_reservations where tenant_id = ${tenantId} and space_id = ${toSpaceId} and status = 'active'
        and period @> now() and (visit_id is distinct from ${v.id})`.execute(trx);
      if (held.rows[0]) throw new HttpError(409, `Space ${s.code} is reserved for ${held.rows[0].registration} right now`);
    }
    const ready = s?.space_type === 'collection';
    await sql`update gulax_visits set current_space_id = ${toSpaceId}, next_action = ${s ? NEXT_ACTION[s.space_type] ?? null : null},
      status = case when ${ready} then 'ready_collection' when status = 'ready_collection' then 'on_site' else status end, updated_at = now()
      where tenant_id = ${tenantId} and id = ${v.id}`.execute(trx);
    await sql`insert into gulax_visit_movements (tenant_id, visit_id, from_space_id, to_space_id, moved_by, notes)
      values (${tenantId}, ${v.id}, ${v.current_space_id}, ${toSpaceId}, ${request.user.sub}, ${notes ?? null})`.execute(trx);
  }

  // ── Setup ─────────────────────────────────────────────────────────────
  server.get('/spaces', async (request) => {
    const { branch_id } = z.object({ branch_id: uuid }).parse(request.query);
    const on = await addonsOn(T(request));
    return withTenant(T(request), async trx => ({
      spaces: (await sql<any>`select s.*, v.id as visit_id, v.registration as occupant, v.visit_number,
          (select r.registration from gulax_space_reservations r where r.tenant_id = s.tenant_id and r.space_id = s.id and r.status = 'active' and r.period @> now() limit 1) as reserved_for,
          (select min(lower(r.period)) from gulax_space_reservations r where r.tenant_id = s.tenant_id and r.space_id = s.id and r.status = 'active' and lower(r.period) > now()) as next_reservation_at
        from gulax_yard_spaces s left join gulax_visits v on v.tenant_id = s.tenant_id and v.current_space_id = s.id and v.status in ('on_site', 'ready_collection')
        where s.tenant_id = ${T(request)} and s.branch_id = ${branch_id} and ${visibleSpaces(on)} order by s.zone, s.code`.execute(trx)).rows,
    }));
  });

  server.post('/spaces', { preHandler: managers }, async (request, reply) => {
    const b = z.object({
      branch_id: uuid, zone: z.string().trim().min(1).max(60), code: z.string().trim().min(1).max(30), space_type: z.enum(SPACE_TYPES),
      size_class: z.enum(['small', 'medium', 'large', 'heavy']).default('large'), max_length_m: z.number().positive().max(60).nullable().optional(),
      plan: z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), w: z.number().min(0.5).max(100), h: z.number().min(0.5).max(100) }).optional(),
    }).parse(request.body);
    const on = await addonsOn(T(request));
    if (b.space_type === 'wash_lane' ? !on.wash : !on.yard) throw new HttpError(403, b.space_type === 'wash_lane' ? 'Turn on Wash Bays to add a wash lane' : 'Turn on Yard & Parking to add this kind of space');
    return withTenant(T(request), async trx => {
      await branch(trx, T(request), b.branch_id);
      const r = await sql<any>`insert into gulax_yard_spaces (tenant_id, branch_id, zone, code, space_type, size_class, max_length_m, plan_x, plan_y, plan_w, plan_h)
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
      if (sets.length) await sql`update gulax_yard_spaces set ${sql.join(sets)} where tenant_id = ${T(request)} and id = ${id}`.execute(trx);
      return { space: await space(trx, T(request), id) };
    });
  });

  server.get('/tariffs', async (request) => {
    const { branch_id } = z.object({ branch_id: uuid }).parse(request.query);
    return withTenant(T(request), async trx => ({ tariffs: (await sql<any>`select * from gulax_parking_tariffs where tenant_id = ${T(request)} and branch_id = ${branch_id} order by effective_from desc`.execute(trx)).rows }));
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
      const r = await sql<any>`insert into gulax_parking_tariffs (tenant_id, branch_id, name, currency, grace_minutes, hourly_rate, daily_cap, overnight_fee, overnight_cutoff, lost_ticket_fee, charge_during_service, effective_from, effective_to, created_by)
        values (${T(request)}, ${b.branch_id}, ${b.name}, ${currencyFor(br.country)}, ${b.grace_minutes}, ${b.hourly_rate}, ${b.daily_cap ?? null}, ${b.overnight_fee}, ${b.overnight_cutoff}::time,
          ${b.lost_ticket_fee}, ${b.charge_during_service}, ${b.effective_from}::date, ${b.effective_to ?? null}::date, ${request.user.sub}) returning *`.execute(trx);
      reply.status(201);
      return { tariff: r.rows[0] };
    });
  });

  server.get('/wash/services', async (request) => {
    const { branch_id } = z.object({ branch_id: uuid.optional() }).parse(request.query);
    return withTenant(T(request), async trx => ({ services: (await sql<any>`select * from gulax_wash_services where tenant_id = ${T(request)} and active
      and (${branch_id ?? null}::uuid is null or branch_id is null or branch_id = ${branch_id ?? null}::uuid) order by name, size_class`.execute(trx)).rows }));
  });

  server.post('/wash/services', { preHandler: managers }, async (request, reply) => {
    const b = z.object({ branch_id: uuid.nullable().optional(), name: z.string().trim().min(2).max(120), size_class: z.enum(['small', 'medium', 'large', 'heavy']),
      duration_minutes: z.number().int().min(5).max(600), price: z.number().min(0).max(1e10), currency: z.string().length(3).default('TZS') }).parse(request.body);
    return withTenant(T(request), async trx => {
      if (b.branch_id) await branch(trx, T(request), b.branch_id);
      const r = await sql<any>`insert into gulax_wash_services (tenant_id, branch_id, name, size_class, duration_minutes, price, currency)
        values (${T(request)}, ${b.branch_id ?? null}, ${b.name}, ${b.size_class}, ${b.duration_minutes}, ${b.price}, ${b.currency.toUpperCase()}) returning *`.execute(trx);
      reply.status(201);
      return { service: r.rows[0] };
    });
  });

  /** Edit or retire a wash service. Retired services stay on past bookings. */
  server.patch('/wash/services/:id', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ name: z.string().trim().min(2).max(120).optional(), duration_minutes: z.number().int().min(5).max(600).optional(),
      price: z.number().min(0).max(1e10).optional(), active: z.boolean().optional() }).parse(request.body ?? {});
    return withTenant(T(request), async trx => {
      const sets = Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => sql`${sql.ref(k)} = ${v}`);
      const r = sets.length
        ? await sql<any>`update gulax_wash_services set ${sql.join(sets)} where tenant_id = ${T(request)} and id = ${id} returning *`.execute(trx)
        : await sql<any>`select * from gulax_wash_services where tenant_id = ${T(request)} and id = ${id}`.execute(trx);
      if (!r.rows[0]) throw new HttpError(404, 'Wash service not found');
      return { service: r.rows[0] };
    });
  });

  /** End a parking tariff today. One that never took effect is removed; one that did is kept for the visits it priced. */
  server.post('/tariffs/:id/end', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    return withTenant(T(request), async trx => {
      const t = (await sql<any>`select id, effective_from, effective_to from gulax_parking_tariffs where tenant_id = ${T(request)} and id = ${id} for update`.execute(trx)).rows[0];
      if (!t) throw new HttpError(404, 'Tariff not found');
      const used = await sql<any>`select 1 from gulax_visits where tenant_id = ${T(request)} and tariff_id = ${id} limit 1`.execute(trx);
      if (!used.rows.length && new Date(t.effective_from) > new Date()) {
        await sql`delete from gulax_parking_tariffs where tenant_id = ${T(request)} and id = ${id}`.execute(trx);
        return { removed: true };
      }
      await sql`update gulax_parking_tariffs set effective_to = greatest(effective_from, current_date) where tenant_id = ${T(request)} and id = ${id}`.execute(trx);
      return { removed: false };
    });
  });

  // ── Board ────────────────────────────────────────────────────────────
  server.get('/board', async (request) => {
    const q = z.object({ branch_id: uuid, overstay_hours: z.coerce.number().min(1).max(720).default(24) }).parse(request.query);
    const tenantId = T(request);
    const on = await addonsOn(tenantId);
    return withTenant(tenantId, async trx => {
      const tz = await tenantTz(trx, tenantId);
      const occupancy = await sql<any>`select s.space_type, count(*)::int as total,
          count(*) filter (where v.id is not null)::int as occupied,
          count(*) filter (where not s.active or s.blocked_reason is not null)::int as blocked,
          count(*) filter (where v.id is null and exists (select 1 from gulax_space_reservations r where r.tenant_id = s.tenant_id and r.space_id = s.id and r.status = 'active' and r.period @> now()))::int as reserved
        from gulax_yard_spaces s left join gulax_visits v on v.tenant_id = s.tenant_id and v.current_space_id = s.id and v.status in ('on_site', 'ready_collection')
        where s.tenant_id = ${tenantId} and s.branch_id = ${q.branch_id} and ${visibleSpaces(on)} group by 1 order by 1`.execute(trx);
      const brInfo = await branch(trx, tenantId, q.branch_id);
      const onSite = await sql<any>`select v.id, v.visit_number, v.branch_id, v.customer_id, v.vehicle_id, v.registration, v.size_class,
          v.driver_name, v.driver_phone, v.status, v.next_action, v.arrived_at, v.collected_at, v.tariff_id, v.parking_waived,
          v.lost_ticket, v.invoice_id, v.keys_holder, v.job_card_id,
          s.code as space_code, s.space_type, s.zone as space_zone,
          veh.make as vehicle_make, veh.model as vehicle_model, veh.year as vehicle_year, veh.color as vehicle_color,
          c.name as customer_name, c.phone as customer_phone, c.email as customer_email,
          w.reference as job_reference,
          extract(epoch from (now() - v.arrived_at))/3600 as hours_on_site,
          (select count(*)::int from gulax_visit_holds h where h.tenant_id = v.tenant_id and h.visit_id = v.id and h.cleared_at is null) as open_holds,
          (select coalesce(sum(wb.price) filter (where wb.status in ('booked', 'in_progress', 'completed') and wb.invoice_id is null
            and not exists (select 1 from gulax_wash_redemptions rr where rr.booking_id = wb.id)), 0)::numeric
           from gulax_wash_bookings wb where wb.tenant_id = v.tenant_id and wb.visit_id = v.id) as washes_due,
          (select coalesce(sum(wl.quantity * wl.rate), 0)::numeric
           from finance_industry_work_lines wl join finance_job_cards jc on jc.work_id = wl.work_id
           where jc.tenant_id = v.tenant_id and jc.id = v.job_card_id and wl.billable and wl.invoice_id is null) as job_due
        from gulax_visits v
        left join gulax_yard_spaces s on s.id = v.current_space_id
        left join finance_vehicle_records veh on veh.id = v.vehicle_id and veh.tenant_id = v.tenant_id
        left join customers c on c.id = v.customer_id and c.tenant_id = v.tenant_id
        left join finance_job_cards jc2 on jc2.id = v.job_card_id and jc2.tenant_id = v.tenant_id
        left join finance_industry_work w on w.id = jc2.work_id and w.tenant_id = v.tenant_id
        where ${on.yard} and v.tenant_id = ${tenantId} and v.branch_id = ${q.branch_id} and v.status in ('on_site', 'ready_collection') order by v.arrived_at`.execute(trx);
      const arrivals = await sql<any>`select v.id, v.visit_number, v.registration, v.expected_at, v.arrival_type, c.name as customer_name
        from gulax_visits v left join customers c on c.id = v.customer_id and c.tenant_id = v.tenant_id
        where ${on.yard} and v.tenant_id = ${tenantId} and v.branch_id = ${q.branch_id} and v.status = 'expected'
          and (v.expected_at is null or (v.expected_at at time zone ${tz})::date <= (now() at time zone ${tz})::date) order by v.expected_at nulls last`.execute(trx);
      const washes = await sql<any>`select b.id, b.registration, lower(b.slot) as starts, upper(b.slot) as ends, b.status, b.price, b.currency, b.customer_name, b.visit_id, w.name as service, s.code as lane
        from gulax_wash_bookings b join gulax_wash_services w on w.id = b.service_id join gulax_yard_spaces s on s.id = b.lane_space_id
        where ${on.wash} and b.tenant_id = ${tenantId} and b.branch_id = ${q.branch_id} and (lower(b.slot) at time zone ${tz})::date = (now() at time zone ${tz})::date and b.status <> 'cancelled' order by lower(b.slot)`.execute(trx);
      const rows = await Promise.all(onSite.rows.map(async (r: any) => {
        const { tariff, charge } = await chargeFor(trx, tenantId, r);
        const billed = !!r.invoice_id;
        const parkingDue = billed ? 0 : Math.max(0, Number(charge?.total ?? 0));
        const washesDue = billed ? 0 : Math.max(0, Number(r.washes_due ?? 0));
        const jobDue = billed ? 0 : Math.max(0, Number(r.job_due ?? 0));
        return {
          ...r,
          branch_name: brInfo.name,
          hours_on_site: Math.round(Number(r.hours_on_site) * 10) / 10,
          hourly_rate: Number(tariff?.hourly_rate ?? 0),
          currency: tariff?.currency ?? currencyFor(brInfo.country),
          parking_due: parkingDue,
          washes_due: washesDue,
          job_due: jobDue,
          billable_total: parkingDue + washesDue + jobDue,
        };
      }));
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
        (select count(*)::int from gulax_yard_spaces s where s.tenant_id = l.tenant_id and s.branch_id = l.id and s.active) as spaces,
        (select count(*)::int from gulax_visits v where v.tenant_id = l.tenant_id and v.branch_id = l.id and v.status in ('on_site', 'ready_collection')) as on_site,
        (select count(*)::int from gulax_visits v where v.tenant_id = l.tenant_id and v.branch_id = l.id and v.collected_at >= date_trunc('day', now())) as collected_today,
        (select count(*)::int from gulax_wash_bookings b where b.tenant_id = l.tenant_id and b.branch_id = l.id and b.status = 'completed' and upper(b.slot) >= date_trunc('day', now())) as washes_today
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
        const prior = await sql<any>`select id from gulax_visits where tenant_id = ${tenantId} and request_key = ${b.request_key}`.execute(trx);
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
      const ins = await sql<any>`insert into gulax_visits (tenant_id, visit_number, branch_id, customer_id, vehicle_id, registration, size_class, driver_name, driver_phone, arrival_type,
          booking_ref, job_card_id, status, expected_at, arrived_at, tariff_id, keys_holder, handover_acknowledged, request_key, created_by)
        values (${tenantId}, ${number}, ${b.branch_id}, ${customerId}, ${b.vehicle_id ?? null}, ${b.registration.toUpperCase()}, ${b.size_class}, ${b.driver_name ?? null}, ${b.driver_phone ?? null},
          ${b.arrival_type}, ${b.booking_ref ?? null}, ${b.job_card_id ?? null}, ${b.arrive_now ? 'on_site' : 'expected'}, ${b.expected_at ?? null}, ${b.arrive_now ? new Date() : null},
          ${tariff?.id ?? null}, ${b.keys?.holder ?? null}, ${b.handover_acknowledged}, ${b.request_key ?? null}, ${request.user.sub}) returning *`.execute(trx);
      const v = ins.rows[0];
      if (b.keys) await sql`insert into gulax_visit_keys (tenant_id, visit_id, action, holder, key_tag, recorded_by) values (${tenantId}, ${v.id}, 'received', ${b.keys.holder}, ${b.keys.key_tag ?? null}, ${request.user.sub})`.execute(trx);
      if (b.arrive_now) await moveInto(trx, tenantId, request, v, b.space_id ?? null, 'Arrival');
      reply.status(201);
      return { visit: await visit(trx, tenantId, v.id), replayed: false, tariff_missing: !tariff };
    });
  });

  server.get('/visits', async (request) => {
    const q = z.object({ branch_id: uuid, status: z.string().optional(), q: z.string().trim().max(40).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(request.query);
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, m => `\\${m}`)}%` : null;
    return withTenant(T(request), async trx => ({
      visits: (await sql<any>`select v.*, s.code as space_code, c.name as customer_name from gulax_visits v left join gulax_yard_spaces s on s.id = v.current_space_id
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
        sql<any>`select m.*, f.code as from_code, t.code as to_code, t.space_type as to_type, u.name as moved_by_name from gulax_visit_movements m
          left join gulax_yard_spaces f on f.id = m.from_space_id left join gulax_yard_spaces t on t.id = m.to_space_id left join users u on u.id = m.moved_by and u.tenant_id = m.tenant_id
          where m.tenant_id = ${tenantId} and m.visit_id = ${id} order by m.moved_at, m.id`.execute(trx),
        sql<any>`select k.*, u.name as recorded_by_name from gulax_visit_keys k left join users u on u.id = k.recorded_by and u.tenant_id = k.tenant_id where k.tenant_id = ${tenantId} and k.visit_id = ${id} order by k.at`.execute(trx),
        sql<any>`select * from gulax_visit_photos where tenant_id = ${tenantId} and visit_id = ${id} order by at`.execute(trx),
        sql<any>`select * from gulax_visit_holds where tenant_id = ${tenantId} and visit_id = ${id} order by placed_at`.execute(trx),
        sql<any>`select b.*, lower(b.slot) as starts, upper(b.slot) as ends, w.name as service, (select package_id from gulax_wash_redemptions r where r.booking_id = b.id) as package_id
          from gulax_wash_bookings b join gulax_wash_services w on w.id = b.service_id where b.tenant_id = ${tenantId} and b.visit_id = ${id} order by lower(b.slot)`.execute(trx),
        v.job_card_id ? sql<any>`select j.id, j.status, w.reference, w.invoice_id from finance_job_cards j join finance_industry_work w on w.id = j.work_id where j.tenant_id = ${tenantId} and j.id = ${v.job_card_id}`.execute(trx) : Promise.resolve({ rows: [] }),
        v.customer_id ? sql<any>`select id, name, phone from customers where tenant_id = ${tenantId} and id = ${v.customer_id}`.execute(trx) : Promise.resolve({ rows: [] }),
        branch(trx, tenantId, v.branch_id),
      ]);
      const { tariff, charge } = await chargeFor(trx, tenantId, v);
      return { visit: v, branch: br, customer: customer.rows[0] ?? null, job_card: job.rows[0] ?? null, movements: movements.rows, keys: keys.rows, photos: photos.rows,
        holds: holds.rows, washes: washes.rows, tariff, parking: charge };
    });
  });

  /** Correct a visit's details. The registration is fixed once the vehicle is on site (it's on the photos, keys and ticket). */
  server.patch('/visits/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({
      registration: z.string().trim().min(2).max(20).optional(), driver_name: z.string().trim().max(120).nullable().optional(),
      driver_phone: z.string().trim().max(40).nullable().optional(), expected_at: z.string().datetime({ offset: true }).nullable().optional(),
      size_class: z.enum(['small', 'medium', 'large', 'heavy']).optional(), next_action: z.string().trim().max(200).nullable().optional(),
    }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const v = await visit(trx, tenantId, id, true);
      if (['collected', 'cancelled'].includes(v.status)) throw new HttpError(409, `A ${v.status} visit is kept as it was`);
      if (b.registration !== undefined && v.status !== 'expected') throw new HttpError(409, 'The registration can only change before the vehicle arrives');
      const sets = Object.entries(b).filter(([, val]) => val !== undefined)
        .map(([k, val]) => k === 'registration' ? sql`registration = ${String(val).toUpperCase()}` : k === 'expected_at' ? sql`expected_at = ${val}::timestamptz` : sql`${sql.ref(k)} = ${val}`);
      if (sets.length) await sql`update gulax_visits set ${sql.join(sets)}, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return { visit: await visit(trx, tenantId, id) };
    });
  });

  /** Cancel a visit that never arrived. Its space reservations are released; paid wash bookings must be cancelled first. */
  server.post('/visits/:id/cancel', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ reason: z.string().trim().min(3).max(500) }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const v = await visit(trx, tenantId, id, true);
      if (v.status !== 'expected') throw new HttpError(409, v.status === 'cancelled' ? 'This visit is already cancelled' : 'Only a visit that has not arrived can be cancelled');
      const paid = await sql<any>`select 1 from gulax_wash_bookings where tenant_id = ${tenantId} and visit_id = ${id} and status = 'booked' and (deposit_amount > 0 or invoice_id is not null) limit 1`.execute(trx);
      if (paid.rows.length) throw new HttpError(409, 'This visit has a paid wash booking; cancel the wash first');
      await sql`update gulax_wash_bookings set status = 'cancelled' where tenant_id = ${tenantId} and visit_id = ${id} and status = 'booked'`.execute(trx);
      await sql`update gulax_space_reservations set status = 'released' where tenant_id = ${tenantId} and visit_id = ${id} and status = 'active'`.execute(trx);
      await sql`update gulax_visits set status = 'cancelled', cancel_reason = ${b.reason}, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return { visit: await visit(trx, tenantId, id) };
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
      await sql`update gulax_visits set status = 'on_site', arrived_at = now(), handover_acknowledged = ${b.handover_acknowledged}, keys_holder = coalesce(${b.keys?.holder ?? null}, keys_holder),
        tariff_id = coalesce(tariff_id, ${tariff?.id ?? null}), updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      if (b.keys) await sql`insert into gulax_visit_keys (tenant_id, visit_id, action, holder, key_tag, recorded_by) values (${tenantId}, ${id}, 'received', ${b.keys.holder}, ${b.keys.key_tag ?? null}, ${request.user.sub})`.execute(trx);
      await moveInto(trx, tenantId, request, { ...v, status: 'on_site' }, b.space_id ?? null, 'Arrival');
      return { visit: await visit(trx, tenantId, id) };
    });
  });

  server.post('/visits/:id/move', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ to_space_id: uuid, notes: z.string().max(500).optional() }).parse(request.body);
    const tenantId = T(request);
    const res = await withTenant(tenantId, async trx => {
      const v = await visit(trx, tenantId, id, true);
      if (!['on_site', 'ready_collection'].includes(v.status)) throw new HttpError(409, 'Only a vehicle on site can be moved');
      if (v.current_space_id === b.to_space_id) return { visit: v, unchanged: true, sync: null };
      await moveInto(trx, tenantId, request, v, b.to_space_id, b.notes);
      const sp = await space(trx, tenantId, b.to_space_id);
      const br = await branch(trx, tenantId, v.branch_id);
      const updated = await visit(trx, tenantId, id);
      if (b.notes?.trim()) {
        await appendVehicleYardNote(trx, tenantId, updated.vehicle_id, `Moved to ${sp.code} (${br.name}): ${b.notes.trim()}`);
      }
      return {
        visit: updated,
        unchanged: false,
        sync: updated.customer_id && b.notes?.trim()
          ? {
              customerId: updated.customer_id,
              title: `Yard Move · ${updated.registration} (${sp.code})`,
              content: `Vehicle ${updated.registration} moved to ${sp.code} (${sp.zone}, ${br.name}).\n${b.notes.trim()}`,
            }
          : null,
      };
    });
    if (res.sync) {
      try {
        await NotesService.createNote(tenantId, request.user.sub, {
          title: res.sync.title,
          content: res.sync.content,
          subjectType: 'customer',
          subjectId: res.sync.customerId,
          visibility: 'team',
        });
      } catch (err) {
        server.log.warn({ err }, 'yard move customer note sync failed');
      }
    }
    return { visit: res.visit, ...(res.unchanged ? { unchanged: true } : {}) };
  });

  server.post('/visits/:id/keys', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ action: z.enum(['received', 'transferred', 'returned_to_owner']), holder: z.string().trim().min(1).max(120), key_tag: z.string().trim().max(40).optional(), note: z.string().max(500).optional() }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      await visit(trx, tenantId, id, true);
      await sql`insert into gulax_visit_keys (tenant_id, visit_id, action, holder, key_tag, note, recorded_by) values (${tenantId}, ${id}, ${b.action}, ${b.holder}, ${b.key_tag ?? null}, ${b.note ?? null}, ${request.user.sub})`.execute(trx);
      await sql`update gulax_visits set keys_holder = ${b.action === 'returned_to_owner' ? null : b.holder}, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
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
      const r = await sql<any>`insert into gulax_visit_photos (tenant_id, visit_id, stage, url, note, taken_by) values (${tenantId}, ${id}, ${b.stage}, ${b.url}, ${b.note ?? null}, ${request.user.sub}) returning *`.execute(trx);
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
      const r = await sql<any>`insert into gulax_visit_holds (tenant_id, visit_id, reason, placed_by) values (${tenantId}, ${id}, ${b.reason}, ${request.user.sub}) returning *`.execute(trx);
      reply.status(201);
      return { hold: r.rows[0] };
    });
  });

  server.post('/visits/:id/holds/:holdId/clear', { preHandler: managers }, async (request) => {
    const { id, holdId } = z.object({ id: uuid, holdId: uuid }).parse(request.params);
    const b = z.object({ note: z.string().trim().min(3).max(300) }).parse(request.body);
    return withTenant(T(request), async trx => {
      const r = await sql`update gulax_visit_holds set cleared_by = ${request.user.sub}, cleared_at = now(), clear_note = ${b.note}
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
      await sql`update gulax_visits set parking_waived = true, waiver_reason = ${b.reason}, waived_by = ${request.user.sub}, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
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
      if (b.lost_ticket) { await sql`update gulax_visits set lost_ticket = true where tenant_id = ${tenantId} and id = ${id}`.execute(trx); v.lost_ticket = true; }
      const own = await yardLinesForVisit(trx, tenantId, v);
      const lines: GulaxInvoiceLine[] = [...own.lines];
      const { tariff, charge } = own;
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
        await sql`update gulax_visits set updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
        return { invoice_id: null, nothing_to_bill: true, parking: charge };
      }
      if (!v.customer_id) throw new HttpError(409, 'Choose the customer to bill before settling this visit');
      const currency = tariff?.currency ?? currencyFor((await branch(trx, tenantId, v.branch_id)).country);
      const { invoice, grand } = await issueGulaxInvoice(trx, tenantId, request.user.sub, {
        customerId: v.customer_id, currency, workId, lines, notes: `Visit ${v.visit_number} · ${v.registration}`, description: `Gulax visit ${v.visit_number}`,
      });
      if (workId) await attachIndustryInvoice(trx, tenantId, workId, jobLineIds, invoice.id);
      // Wash deposits already taken count as payments on this invoice (once each).
      for (const d of await markYardBilled(trx, tenantId, id, own.washIds, invoice.id)) {
        await recordInvoicePayment(trx, tenantId, invoice.id, { amount: d.amount, method: 'deposit', paymentDate: new Date().toISOString().slice(0, 10), note: `Wash deposit ${d.id}`, requestKey: `wash-deposit-${d.id}`, actorId: request.user.sub, actorName: 'Gulax' } as any);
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
      const holds = await sql<any>`select reason from gulax_visit_holds where tenant_id = ${tenantId} and visit_id = ${id} and cleared_at is null`.execute(trx);
      if (holds.rows.length) throw new HttpError(409, `On hold: ${holds.rows.map((h: any) => h.reason).join('; ')}`);
      if (!b.keys_returned) throw new HttpError(409, 'Hand the keys back before release');
      if (!v.invoice_id) {
        const { charge } = await chargeFor(trx, tenantId, v);
        const unbilledWash = await sql`select 1 from gulax_wash_bookings b where b.tenant_id = ${tenantId} and b.visit_id = ${id} and b.status = 'completed' and b.invoice_id is null and not exists (select 1 from gulax_wash_redemptions r where r.booking_id = b.id)`.execute(trx);
        if ((charge && charge.total > 0) || unbilledWash.rows.length) throw new HttpError(409, 'Settle the visit before release');
      } else {
        const inv = await sql<any>`select status from sales_invoices where tenant_id = ${tenantId} and id = ${v.invoice_id}`.execute(trx);
        if (inv.rows[0]?.status !== 'Paid') {
          if (!b.on_account) throw new HttpError(409, 'The bill is not paid; take payment or release on account');
          if (!isManager(request)) throw new HttpError(403, 'Releasing an unpaid vehicle on account needs a manager');
        }
      }
      await sql`insert into gulax_visit_keys (tenant_id, visit_id, action, holder, recorded_by) values (${tenantId}, ${id}, 'returned_to_owner', ${b.collected_by_name}, ${request.user.sub})`.execute(trx);
      await sql`insert into gulax_visit_movements (tenant_id, visit_id, from_space_id, to_space_id, moved_by, notes) values (${tenantId}, ${id}, ${v.current_space_id}, null, ${request.user.sub}, 'Collected')`.execute(trx);
      await sql`update gulax_visits set status = 'collected', collected_at = now(), collected_by_name = ${b.collected_by_name}, keys_holder = null, next_action = null, updated_at = now()
        where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      await sql`update gulax_space_reservations set status = 'released' where tenant_id = ${tenantId} and visit_id = ${id} and status = 'active'`.execute(trx);
      return { visit: await visit(trx, tenantId, id), replayed: false };
    });
  });

  // ── Assign car to a space now OR reserve for a time window ───────────
  server.post('/assign', async (request, reply) => {
    const b = z.object({
      branch_id: uuid,
      space_id: uuid,
      registration: z.string().trim().min(2).max(30),
      vehicle_id: uuid.optional(),
      customer_id: uuid.optional(),
      visit_id: uuid.optional(),
      /** The vehicle's job card: the visit's parking and washes then bill with the job. */
      job_card_id: uuid.optional(),
      size_class: z.enum(['small', 'medium', 'large', 'heavy']).optional(),
      mode: z.enum(['now', 'reserve']).default('now'),
      from: z.string().datetime({ offset: true }).optional(),
      to: z.string().datetime({ offset: true }).optional(),
      driver_name: z.string().trim().max(120).optional(),
      driver_phone: z.string().trim().max(40).optional(),
      notes: z.string().trim().max(500).optional(),
      request_key: z.string().trim().min(8).max(120).optional(),
    }).parse(request.body);
    const tenantId = T(request);
    const reg = b.registration.toUpperCase();
    const out = await withTenant(tenantId, async trx => {
      const br = await branch(trx, tenantId, b.branch_id);
      const sp = await space(trx, tenantId, b.space_id);
      if (sp.branch_id !== b.branch_id) throw new HttpError(400, 'Space belongs to another branch');
      if (!sp.active || sp.blocked_reason) throw new HttpError(409, `Space ${sp.code} is blocked${sp.blocked_reason ? `: ${sp.blocked_reason}` : ''}`);
      const job = b.job_card_id ? await openJobCard(trx, tenantId, b.job_card_id) : null;

      // Resolve vehicle & validate tenant ownership for explicitly passed foreign IDs
      let veh: any = null;
      const targetVehId = b.vehicle_id ?? job?.vehicle_id ?? null;
      if (b.vehicle_id) {
        veh = (await sql<any>`select id, customer_id, registration, make, model, year, color, engine_size
          from finance_vehicle_records where tenant_id = ${tenantId} and id = ${b.vehicle_id} limit 1`.execute(trx)).rows[0] ?? null;
        if (!veh) throw new HttpError(404, 'Vehicle not found');
      } else if (targetVehId) {
        veh = (await sql<any>`select id, customer_id, registration, make, model, year, color, engine_size
          from finance_vehicle_records where tenant_id = ${tenantId} and id = ${targetVehId} limit 1`.execute(trx)).rows[0] ?? null;
      }
      if (!veh) {
        veh = (await sql<any>`select id, customer_id, registration, make, model, year, color, engine_size
          from finance_vehicle_records where tenant_id = ${tenantId}
          and upper(regexp_replace(registration, '[[:space:]]', '', 'g')) = upper(regexp_replace(${reg}, '[[:space:]]', '', 'g')) limit 1`.execute(trx)).rows[0] ?? null;
      }

      if (b.customer_id) {
        const chk = await sql`select 1 from customers where tenant_id = ${tenantId} and id = ${b.customer_id}`.execute(trx);
        if (!chk.rows.length) throw new HttpError(404, 'Customer not found');
      }
      const customerId: string | null = b.customer_id ?? veh?.customer_id ?? job?.customer_id ?? null;
      const vehicleId: string | null = veh?.id ?? b.vehicle_id ?? job?.vehicle_id ?? null;
      const cust = customerId
        ? (await sql<any>`select id, name, phone, email from customers where tenant_id = ${tenantId} and id = ${customerId} limit 1`.execute(trx)).rows[0] ?? null
        : null;

      const resolvedSizeClass = b.size_class ?? (veh ? inferVehicleSizeClass(veh.make, veh.model, veh.engine_size) : 'medium');
      const resolvedDriverName = b.driver_name?.trim() || cust?.name || null;
      const resolvedDriverPhone = b.driver_phone?.trim() || cust?.phone || null;

      let v: any = null;
      if (b.visit_id) {
        v = await visit(trx, tenantId, b.visit_id, true);
      } else {
        const existing = await sql<any>`select * from gulax_visits where tenant_id = ${tenantId} and branch_id = ${b.branch_id}
          and upper(regexp_replace(registration, '[[:space:]]', '', 'g')) = upper(regexp_replace(${reg}, '[[:space:]]', '', 'g'))
          and status in ('expected', 'on_site', 'ready_collection') limit 1 for update`.execute(trx);
        v = existing.rows[0] ?? null;
      }
      if (v && job) {
        if (v.job_card_id && v.job_card_id !== job.id) throw new HttpError(409, 'This visit is already linked to another job card');
        if (!v.job_card_id) { await sql`update gulax_visits set job_card_id = ${job.id}, updated_at = now() where tenant_id = ${tenantId} and id = ${v.id}`.execute(trx); v = { ...v, job_card_id: job.id }; }
      }

      // Auto-sync missing owner, vehicle, and explicit size_class on an existing visit
      if (v) {
        await sql`update gulax_visits set
            customer_id = coalesce(customer_id, ${customerId}),
            vehicle_id = coalesce(vehicle_id, ${vehicleId}),
            driver_name = coalesce(nullif(btrim(driver_name), ''), ${resolvedDriverName}),
            driver_phone = coalesce(nullif(btrim(driver_phone), ''), ${resolvedDriverPhone}),
            size_class = ${b.size_class ?? v.size_class ?? resolvedSizeClass},
            updated_at = now()
          where tenant_id = ${tenantId} and id = ${v.id}`.execute(trx);
        v = await visit(trx, tenantId, v.id);
      }

      const customNote = b.notes?.trim() || null;
      const buildNotePayload = (visRow: any, reservation?: any) => {
        const parts: string[] = [
          `${b.mode === 'reserve' ? 'Reserved bay' : 'Assigned bay'}: ${sp.code} (${sp.zone}, ${br.name})`,
          `Vehicle: ${[veh?.make, veh?.model, veh?.year, veh?.color].filter(Boolean).join(' ') || reg} · Type: ${visRow.size_class}`,
        ];
        if (cust?.name) parts.push(`Owner: ${cust.name}${cust.phone ? ` (${cust.phone})` : ''}`);
        if (job?.reference) parts.push(`Job Card: ${job.reference}`);
        if (customNote) parts.push(`Note: ${customNote}`);
        return {
          title: `Yard ${visRow.visit_number} · ${reg} (${sp.code})`,
          content: parts.join('\n'),
          vehicleEntry: `${b.mode === 'reserve' ? 'Reserved' : 'Assigned'} ${sp.code} (${br.name})${job?.reference ? ` · ${job.reference}` : ''}${customNote ? ` — ${customNote}` : ''}`,
          reservation: reservation ?? null,
        };
      };

      if (b.mode === 'reserve') {
        if (!b.from || !b.to || new Date(b.to) <= new Date(b.from)) {
          throw new HttpError(400, 'Choose an arrival and exit time where exit is after arrival');
        }
        if (!v) {
          const number = await nextVisitNumber(trx, tenantId);
          const ins = await sql<any>`insert into gulax_visits (tenant_id, visit_number, branch_id, customer_id, vehicle_id, registration, size_class, driver_name, driver_phone, arrival_type,
              status, expected_at, next_action, job_card_id, request_key, created_by)
            values (${tenantId}, ${number}, ${b.branch_id}, ${customerId}, ${vehicleId}, ${reg}, ${resolvedSizeClass}, ${resolvedDriverName}, ${resolvedDriverPhone}, 'booking',
              'expected', ${b.from}::timestamptz, ${`Reserved ${sp.code}`}, ${job?.id ?? null}, ${b.request_key ?? null}, ${request.user.sub}) returning *`.execute(trx);
          v = ins.rows[0];
        }
        const res = await sql<any>`insert into gulax_space_reservations (tenant_id, space_id, visit_id, registration, period, created_by)
          values (${tenantId}, ${b.space_id}, ${v.id}, ${reg}, tstzrange(${b.from}::timestamptz, ${b.to}::timestamptz, '[)'), ${request.user.sub}) returning *`.execute(trx);
        const visOut = await visit(trx, tenantId, v.id);
        const meta = buildNotePayload(visOut, res.rows[0]);
        await appendVehicleYardNote(trx, tenantId, vehicleId, meta.vehicleEntry);
        return { status: 201 as const, visit: visOut, reservation: res.rows[0], cust, veh, sp, br, job, meta };
      }

      // Immediate placement into b.space_id
      let created = false;
      if (v) {
        if (v.status === 'expected') {
          const tariff = v.tariff_id ? null : await tariffFor(trx, tenantId, v.branch_id, new Date());
          await sql`update gulax_visits set status = 'on_site', arrived_at = now(), tariff_id = coalesce(tariff_id, ${tariff?.id ?? null}), updated_at = now()
            where tenant_id = ${tenantId} and id = ${v.id}`.execute(trx);
          v = { ...v, status: 'on_site' };
        }
        await moveInto(trx, tenantId, request, v, b.space_id, customNote ?? 'Assigned via yard map');
      } else {
        created = true;
        const tariff = await tariffFor(trx, tenantId, b.branch_id, new Date());
        const number = await nextVisitNumber(trx, tenantId);
        const ins = await sql<any>`insert into gulax_visits (tenant_id, visit_number, branch_id, customer_id, vehicle_id, registration, size_class, driver_name, driver_phone, arrival_type,
            status, arrived_at, tariff_id, handover_acknowledged, job_card_id, request_key, created_by)
          values (${tenantId}, ${number}, ${b.branch_id}, ${customerId}, ${vehicleId}, ${reg}, ${resolvedSizeClass}, ${resolvedDriverName}, ${resolvedDriverPhone}, 'walk_in',
            'on_site', now(), ${tariff?.id ?? null}, true, ${job?.id ?? null}, ${b.request_key ?? null}, ${request.user.sub}) returning *`.execute(trx);
        v = ins.rows[0];
        await moveInto(trx, tenantId, request, v, b.space_id, customNote ?? 'Assigned via yard map');
      }

      const visOut = await visit(trx, tenantId, v.id);
      const { tariff, charge } = await chargeFor(trx, tenantId, visOut);
      const washSum = (await sql<{ due: string }>`select coalesce(sum(wb.price) filter (where wb.status in ('booked', 'in_progress', 'completed') and wb.invoice_id is null
          and not exists (select 1 from gulax_wash_redemptions rr where rr.booking_id = wb.id)), 0)::numeric as due
        from gulax_wash_bookings wb where wb.tenant_id = ${tenantId} and wb.visit_id = ${visOut.id}`.execute(trx)).rows[0]?.due ?? '0';
      const jobSum = visOut.job_card_id
        ? (await sql<{ due: string }>`select coalesce(sum(wl.quantity * wl.rate), 0)::numeric as due
            from finance_industry_work_lines wl join finance_job_cards jc on jc.work_id = wl.work_id
            where jc.tenant_id = ${tenantId} and jc.id = ${visOut.job_card_id} and wl.billable and wl.invoice_id is null`.execute(trx)).rows[0]?.due ?? '0'
        : '0';
      const meta = buildNotePayload(visOut);
      await appendVehicleYardNote(trx, tenantId, vehicleId, meta.vehicleEntry);
      const parkingDue = visOut.invoice_id ? 0 : Math.max(0, Number(charge?.total ?? 0));
      const washesDue = visOut.invoice_id ? 0 : Math.max(0, Number(washSum));
      const jobDue = visOut.invoice_id ? 0 : Math.max(0, Number(jobSum));
      return {
        status: (created ? 201 : 200) as 201 | 200,
        visit: visOut,
        reservation: null,
        cust,
        veh,
        sp,
        br,
        job,
        billable: {
          parking_due: parkingDue,
          washes_due: washesDue,
          job_due: jobDue,
          total: parkingDue + washesDue + jobDue,
          currency: tariff?.currency ?? currencyFor(br.country),
        },
        meta,
      };
    });

    let syncedNoteId: string | null = null;
    if (out.cust?.id) {
      try {
        const note = await NotesService.createNote(tenantId, request.user.sub, {
          title: out.meta.title,
          content: out.meta.content,
          subjectType: 'customer',
          subjectId: out.cust.id,
          visibility: 'team',
        });
        syncedNoteId = note.id;
      } catch (err) {
        server.log.warn({ err }, 'yard assign customer note sync failed');
      }
    }

    reply.status(out.status);
    return {
      visit: out.visit,
      ...(out.reservation ? { reservation: out.reservation } : {}),
      synced: {
        customer: out.cust,
        vehicle: out.veh ? { ...out.veh, size_class: out.visit.size_class } : null,
        location: { branch_id: out.br.id, branch_name: out.br.name, space_id: out.sp.id, space_code: out.sp.code, space_zone: out.sp.zone },
        job_card: out.job ? { id: out.job.id, reference: out.job.reference } : null,
        billable: (out as any).billable ?? null,
        synced_note_id: syncedNoteId,
      },
    };
  });

  // ── Job card ↔ yard ──────────────────────────────────────────────────
  /** The vehicle's open job cards, customer, and active visit so the assign form auto-confirms everything linked. */
  server.get('/vehicle-context', async (request) => {
    const q = z.object({ vehicle_id: uuid.optional(), registration: z.string().trim().min(2).max(30).optional(), job_card_id: uuid.optional() }).parse(request.query);
    const tenantId = T(request);
    if (!q.vehicle_id && !q.registration && !q.job_card_id) return { vehicle: null, customer: null, active_visit: null, open_job_cards: [] };
    return withTenant(tenantId, async trx => {
      let lookupVehId = q.vehicle_id ?? null;
      let lookupCustomerId: string | null = null;
      if (q.job_card_id) {
        const jRow = (await sql<any>`select j.id, j.vehicle_id, w.customer_id from finance_job_cards j join finance_industry_work w on w.id = j.work_id
          where j.tenant_id = ${tenantId} and j.id = ${q.job_card_id} limit 1`.execute(trx)).rows[0] ?? null;
        if (jRow) {
          lookupVehId = lookupVehId ?? jRow.vehicle_id;
          lookupCustomerId = jRow.customer_id ?? null;
        }
      }
      const veh = (lookupVehId || q.registration)
        ? (await sql<any>`select id, registration, customer_id, make, model, year, color, fuel_type, engine_size, mileage, notes
            from finance_vehicle_records where tenant_id = ${tenantId}
            and ${lookupVehId ? sql`id = ${lookupVehId}` : sql`upper(regexp_replace(registration, '[[:space:]]', '', 'g')) = upper(regexp_replace(${q.registration ?? ''}, '[[:space:]]', '', 'g'))`} limit 1`.execute(trx)).rows[0] ?? null
        : null;
      if (!veh && !lookupCustomerId) return { vehicle: null, customer: null, active_visit: null, open_job_cards: [] };
      const customerId = veh?.customer_id ?? lookupCustomerId ?? null;
      const customer = customerId
        ? (await sql<any>`select id, name, phone, email from customers where tenant_id = ${tenantId} and id = ${customerId} limit 1`.execute(trx)).rows[0] ?? null
        : null;
      const jobs = veh
        ? (await sql<any>`select j.id, j.status, j.received_at, j.reported_fault, w.reference,
              (select coalesce(sum(wl.quantity * wl.rate), 0)::numeric from finance_industry_work_lines wl
                where wl.tenant_id = j.tenant_id and wl.work_id = j.work_id and wl.billable and wl.invoice_id is null) as billable_total
            from finance_job_cards j join finance_industry_work w on w.id = j.work_id
            where j.tenant_id = ${tenantId} and j.vehicle_id = ${veh.id} and j.status not in ('cancelled', 'delivered')
            order by j.received_at desc limit 5`.execute(trx)).rows
        : [];
      const activeVis = await sql<any>`select v.id, v.visit_number, v.branch_id, v.current_space_id, v.status, v.size_class, v.arrived_at, v.job_card_id, v.parking_waived, v.invoice_id, v.tariff_id, v.lost_ticket,
          s.code as space_code, s.zone as space_zone, l.name as branch_name, l.country as branch_country,
          (select coalesce(sum(wb.price) filter (where wb.status in ('booked', 'in_progress', 'completed') and wb.invoice_id is null
            and not exists (select 1 from gulax_wash_redemptions rr where rr.booking_id = wb.id)), 0)::numeric
           from gulax_wash_bookings wb where wb.tenant_id = v.tenant_id and wb.visit_id = v.id) as washes_due,
          (select coalesce(sum(wl.quantity * wl.rate), 0)::numeric
           from finance_industry_work_lines wl join finance_job_cards jc on jc.work_id = wl.work_id
           where jc.tenant_id = v.tenant_id and jc.id = v.job_card_id and wl.billable and wl.invoice_id is null) as job_due
        from gulax_visits v left join gulax_yard_spaces s on s.id = v.current_space_id left join locations l on l.id = v.branch_id
        where v.tenant_id = ${tenantId} and v.status in ('expected', 'on_site', 'ready_collection')
          and (${veh?.id ? sql`v.vehicle_id = ${veh.id} or ` : sql``}upper(regexp_replace(v.registration, '[[:space:]]', '', 'g')) = upper(regexp_replace(${veh?.registration ?? q.registration ?? ''}, '[[:space:]]', '', 'g')))
        order by v.created_at desc limit 1`.execute(trx);
      let activeVisitOut: any = null;
      if (activeVis.rows[0]) {
        const av = activeVis.rows[0];
        const { tariff, charge } = await chargeFor(trx, tenantId, av);
        const parkingDue = av.invoice_id ? 0 : Math.max(0, Number(charge?.total ?? 0));
        const washesDue = av.invoice_id ? 0 : Math.max(0, Number(av.washes_due ?? 0));
        const jobDue = av.invoice_id ? 0 : Math.max(0, Number(av.job_due ?? 0));
        activeVisitOut = {
          ...av,
          parking_due: parkingDue,
          washes_due: washesDue,
          job_due: jobDue,
          billable_total: parkingDue + washesDue + jobDue,
          currency: tariff?.currency ?? currencyFor(av.branch_country),
        };
      }
      return {
        vehicle: veh ? { ...veh, size_class: inferVehicleSizeClass(veh.make, veh.model, veh.engine_size) } : null,
        customer,
        active_visit: activeVisitOut,
        open_job_cards: jobs.map((j: any) => ({ ...j, billable_total: Number(j.billable_total ?? 0) })),
      };
    });
  });

  /**
   * The yard visit for a job card: the one linked to it, else an open visit of the same vehicle (offered to link).
   * With what it would add to the job's invoice now: parking so far and completed, unbilled washes.
   */
  server.get('/job-cards/:id/visit', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const job = (await sql<any>`select j.id, j.vehicle_id, v.registration from finance_job_cards j left join finance_vehicle_records v on v.id = j.vehicle_id
        where j.tenant_id = ${tenantId} and j.id = ${id}`.execute(trx)).rows[0];
      if (!job) throw new HttpError(404, 'Job card not found');
      let v = (await sql<any>`select * from gulax_visits where tenant_id = ${tenantId} and job_card_id = ${id}
        order by (status in ('expected', 'on_site', 'ready_collection')) desc, created_at desc limit 1`.execute(trx)).rows[0] ?? null;
      let linked = !!v;
      if (!v && (job.vehicle_id || job.registration)) {
        v = (await sql<any>`select * from gulax_visits where tenant_id = ${tenantId} and job_card_id is null and status in ('expected', 'on_site', 'ready_collection')
          and (${job.vehicle_id ? sql`vehicle_id = ${job.vehicle_id} or ` : sql``}upper(regexp_replace(registration, '[[:space:]]', '', 'g')) = upper(regexp_replace(${job.registration ?? ''}, '[[:space:]]', '', 'g')))
          order by created_at desc limit 1`.execute(trx)).rows[0] ?? null;
        linked = false;
      }
      if (!v) return { visit: null, linked: false };
      const place = (await sql<any>`select s.code as space_code, s.space_type, l.name as branch_name from gulax_visits g
        left join gulax_yard_spaces s on s.id = g.current_space_id left join locations l on l.id = g.branch_id
        where g.tenant_id = ${tenantId} and g.id = ${v.id}`.execute(trx)).rows[0] ?? {};
      const washes = await sql<any>`select b.id, w.name as service, b.status, b.price, b.currency, b.invoice_id, lower(b.slot) as starts, upper(b.slot) as ends,
          exists (select 1 from gulax_wash_redemptions r where r.booking_id = b.id) as prepaid
        from gulax_wash_bookings b join gulax_wash_services w on w.id = b.service_id
        where b.tenant_id = ${tenantId} and b.visit_id = ${v.id} order by lower(b.slot)`.execute(trx);
      const { tariff, charge } = await chargeFor(trx, tenantId, v);
      const billed = !!v.invoice_id;
      const washDue = washes.rows.filter((w: any) => w.status === 'completed' && !w.invoice_id && !w.prepaid).reduce((t: number, w: any) => t + Number(w.price), 0);
      return {
        linked,
        visit: {
          id: v.id, visit_number: v.visit_number, registration: v.registration, status: v.status, branch_id: v.branch_id, branch_name: place.branch_name ?? null,
          space_code: place.space_code ?? null, space_type: place.space_type ?? null, arrived_at: v.arrived_at, collected_at: v.collected_at,
          invoice_id: v.invoice_id, parking_waived: v.parking_waived, customer_id: v.customer_id,
        },
        tariff: tariff ? { name: tariff.name, hourly_rate: Number(tariff.hourly_rate), currency: tariff.currency } : null,
        parking: charge, washes: washes.rows,
        due_now: billed ? 0 : (charge && charge.total > 0 ? charge.total : 0) + washDue,
        currency: tariff?.currency ?? washes.rows[0]?.currency ?? null,
      };
    });
  });

  /** Link (or unlink with null) a visit to a job card. A billed visit stays as it was. */
  server.post('/visits/:id/link-job-card', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ job_card_id: uuid.nullable() }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const v = await visit(trx, tenantId, id, true);
      if (v.invoice_id) throw new HttpError(409, 'This visit is already billed');
      if (['collected', 'cancelled'].includes(v.status)) throw new HttpError(409, `A ${v.status} visit is kept as it was`);
      if (b.job_card_id) {
        const job = await openJobCard(trx, tenantId, b.job_card_id);
        if (v.job_card_id && v.job_card_id !== job.id) throw new HttpError(409, 'This visit is already linked to another job card');
        const other = (await sql<any>`select visit_number from gulax_visits where tenant_id = ${tenantId} and job_card_id = ${job.id} and id <> ${id}
          and status in ('expected', 'on_site', 'ready_collection')`.execute(trx)).rows[0];
        if (other) throw new HttpError(409, `Job card ${job.reference} is already linked to visit ${other.visit_number}`);
        await sql`update gulax_visits set job_card_id = ${job.id}, customer_id = coalesce(customer_id, ${job.customer_id}), vehicle_id = coalesce(vehicle_id, ${job.vehicle_id}), updated_at = now()
          where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      } else {
        await sql`update gulax_visits set job_card_id = null, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      }
      return { visit: await visit(trx, tenantId, id) };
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
      const r = await sql<any>`insert into gulax_space_reservations (tenant_id, space_id, visit_id, registration, period, created_by)
        values (${tenantId}, ${id}, ${b.visit_id ?? null}, ${b.registration.toUpperCase()}, tstzrange(${b.from}::timestamptz, ${b.to}::timestamptz, '[)'), ${request.user.sub}) returning *`.execute(trx);
      reply.status(201);
      return { reservation: r.rows[0] };
    });
  });

  server.post('/reservations/:id/release', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    return withTenant(T(request), async trx => {
      const r = await sql`update gulax_space_reservations set status = 'released' where tenant_id = ${T(request)} and id = ${id} and status = 'active' returning id`.execute(trx);
      if (!r.rows.length) throw new HttpError(404, 'Active reservation not found');
      return { ok: true };
    });
  });

  // ── Wash (hourly or 15-min slots) ────────────────────────────────────
  server.get('/wash/slots', async (request) => {
    const q = z.object({
      branch_id: uuid, service_id: uuid, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      open: z.string().regex(/^\d{2}:\d{2}$/).default('07:00'), close: z.string().regex(/^\d{2}:\d{2}$/).default('19:00'),
      step_minutes: z.coerce.number().int().refine(v => [15, 30, 60].includes(v)).default(15),
    }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const tz = await tenantTz(trx, tenantId);
      const svc = (await sql<any>`select * from gulax_wash_services where tenant_id = ${tenantId} and id = ${q.service_id} and active`.execute(trx)).rows[0];
      if (!svc) throw new HttpError(404, 'Wash service not found');
      const lanes = await sql<any>`select id, code, zone, size_class from gulax_yard_spaces where tenant_id = ${tenantId} and branch_id = ${q.branch_id} and space_type = 'wash_lane' and active and blocked_reason is null
        and array_position(array['small','medium','large','heavy'], size_class) >= array_position(array['small','medium','large','heavy'], ${svc.size_class}) order by code`.execute(trx);
      const dur = Math.max(Number(svc.duration_minutes), q.step_minutes === 60 ? 60 : Number(svc.duration_minutes));
      const stepStr = `${q.step_minutes} minutes`;
      const slots = await sql<any>`with c as (
          select gs as starts from generate_series((${q.date}::date + ${q.open}::time) at time zone ${tz}, (${q.date}::date + ${q.close}::time) at time zone ${tz} - make_interval(mins => ${dur}::int), ${stepStr}::interval) gs
        )
        select c.starts, array_agg(l.id) filter (where not exists (select 1 from gulax_wash_bookings b where b.tenant_id = ${tenantId} and b.lane_space_id = l.id
            and b.status in ('booked', 'in_progress') and b.slot && tstzrange(c.starts, c.starts + make_interval(mins => ${dur}::int), '[)'))) as free_lanes
        from c cross join (select id from gulax_yard_spaces where id = any(${lanes.rows.map((l: any) => l.id)}::uuid[])) l
        where c.starts > now() - interval '5 minutes' group by c.starts order by c.starts`.execute(trx);
      const bookings = await sql<any>`select b.id, b.lane_space_id, s.code as lane_code, b.registration, lower(b.slot) as starts, upper(b.slot) as ends, b.status,
          b.source, b.customer_name, b.customer_phone, w.name as service_name
        from gulax_wash_bookings b join gulax_yard_spaces s on s.id = b.lane_space_id join gulax_wash_services w on w.id = b.service_id
        where b.tenant_id = ${tenantId} and b.branch_id = ${q.branch_id}
          and b.slot && tstzrange((${q.date}::date + ${q.open}::time) at time zone ${tz}, (${q.date}::date + ${q.close}::time) at time zone ${tz}, '[)')
          and b.status in ('booked', 'in_progress', 'completed')
        order by lower(b.slot)`.execute(trx);
      return {
        service: svc,
        lanes: lanes.rows,
        bookings: bookings.rows,
        slots: slots.rows.map((s: any) => ({ starts: s.starts, free_lanes: (s.free_lanes ?? []).filter(Boolean) })).filter((s: any) => s.free_lanes.length),
      };
    });
  });

  /** Every wash at a branch on one day, with what each can do next (start, finish, bill, cancel). */
  server.get('/wash/bookings', async (request) => {
    const q = z.object({ branch_id: uuid, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const tz = await tenantTz(trx, tenantId);
      const r = await sql<any>`select b.id, b.registration, lower(b.slot) as starts, upper(b.slot) as ends, b.status, b.price, b.currency, b.deposit_amount, b.source,
          b.visit_id, b.customer_id, coalesce(c.name, b.customer_name) as customer_name, coalesce(c.phone, b.customer_phone) as customer_phone,
          w.name as service, s.code as lane, coalesce(b.invoice_id, v.invoice_id) as invoice_id,
          exists(select 1 from gulax_wash_redemptions x where x.tenant_id = b.tenant_id and x.booking_id = b.id) as prepaid
        from gulax_wash_bookings b join gulax_wash_services w on w.id = b.service_id join gulax_yard_spaces s on s.id = b.lane_space_id
          left join customers c on c.id = b.customer_id and c.tenant_id = b.tenant_id
          left join gulax_visits v on v.id = b.visit_id and v.tenant_id = b.tenant_id
        where b.tenant_id = ${tenantId} and b.branch_id = ${q.branch_id} and (lower(b.slot) at time zone ${tz})::date = ${q.date}::date
        order by lower(b.slot), s.code`.execute(trx);
      return { bookings: r.rows };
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
        const prior = await sql<any>`select * from gulax_wash_bookings where tenant_id = ${tenantId} and request_key = ${b.request_key}`.execute(trx);
        if (prior.rows[0]) { reply.status(200); return { booking: prior.rows[0], replayed: true }; }
      }
      await branch(trx, tenantId, b.branch_id);
      const svc = (await sql<any>`select * from gulax_wash_services where tenant_id = ${tenantId} and id = ${b.service_id} and active`.execute(trx)).rows[0];
      if (!svc) throw new HttpError(404, 'Wash service not found');
      const lane = await space(trx, tenantId, b.lane_space_id);
      if (lane.space_type !== 'wash_lane' || lane.branch_id !== b.branch_id) throw new HttpError(400, 'Choose a wash lane at this branch');
      if (!lane.active || lane.blocked_reason) throw new HttpError(409, `Lane ${lane.code} is closed`);
      if (SIZE_ORDER.indexOf(svc.size_class) > SIZE_ORDER.indexOf(lane.size_class)) throw new HttpError(409, `Lane ${lane.code} can't take ${svc.size_class} vehicles`);
      let customerId = b.customer_id ?? null;
      if (b.visit_id) { const v = await visit(trx, tenantId, b.visit_id); customerId = customerId ?? v.customer_id; if (v.branch_id !== b.branch_id) throw new HttpError(400, 'That visit is at another branch'); }
      if (customerId && !(await sql`select 1 from customers where tenant_id = ${tenantId} and id = ${customerId}`.execute(trx)).rows.length) throw new HttpError(404, 'Customer not found');
      const start = new Date(b.starts), end = new Date(start.getTime() + Number(svc.duration_minutes) * 60_000);
      const ins = await sql<any>`insert into gulax_wash_bookings (tenant_id, branch_id, lane_space_id, service_id, visit_id, customer_id, registration, slot, price, currency, deposit_amount, request_key, created_by)
        values (${tenantId}, ${b.branch_id}, ${b.lane_space_id}, ${b.service_id}, ${b.visit_id ?? null}, ${customerId}, ${b.registration.toUpperCase()},
          tstzrange(${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz, '[)'), ${svc.price}, ${svc.currency}, ${b.deposit_amount}, ${b.request_key ?? null}, ${request.user.sub}) returning *`.execute(trx);
      const booking = ins.rows[0];
      if (b.package_id) {
        const pk = (await sql<any>`select p.*, (select count(*)::int from gulax_wash_redemptions r where r.package_id = p.id) as used from gulax_wash_packages p
          where p.tenant_id = ${tenantId} and p.id = ${b.package_id} for update`.execute(trx)).rows[0];
        if (!pk) throw new HttpError(404, 'Package not found');
        if (pk.customer_id !== customerId) throw new HttpError(409, 'That package belongs to another customer');
        if (pk.status !== 'active' || (pk.expires_at && new Date(pk.expires_at) < new Date())) throw new HttpError(409, 'That package is not active');
        if (pk.service_id && pk.service_id !== b.service_id) throw new HttpError(409, 'That package covers a different wash');
        if (pk.used >= pk.total_washes) throw new HttpError(409, 'That package has no washes left');
        await sql`insert into gulax_wash_redemptions (tenant_id, package_id, booking_id, redeemed_by) values (${tenantId}, ${pk.id}, ${booking.id}, ${request.user.sub})`.execute(trx);
        if (pk.used + 1 >= pk.total_washes) await sql`update gulax_wash_packages set status = 'exhausted' where id = ${pk.id}`.execute(trx);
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
      const bk = (await sql<any>`select * from gulax_wash_bookings where tenant_id = ${tenantId} and id = ${id} for update`.execute(trx)).rows[0];
      if (!bk) throw new HttpError(404, 'Booking not found');
      if (!FLOW[bk.status]?.includes(b.status)) throw new HttpError(409, `A ${bk.status.replace('_', ' ')} wash can't become ${b.status.replace('_', ' ')}`);
      await sql`update gulax_wash_bookings set status = ${b.status} where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      // Cancelled before any work: the prepaid wash goes back on the package.
      if (b.status === 'cancelled') {
        const r = await sql<any>`delete from gulax_wash_redemptions where tenant_id = ${tenantId} and booking_id = ${id} returning package_id`.execute(trx);
        if (r.rows[0]) await sql`update gulax_wash_packages set status = 'active' where tenant_id = ${tenantId} and id = ${r.rows[0].package_id} and status = 'exhausted'`.execute(trx);
      }
      return { booking: (await sql<any>`select * from gulax_wash_bookings where id = ${id}`.execute(trx)).rows[0] };
    });
  });

  /** A wash not part of a visit is billed on its own (deposit applied, prepaid washes not charged). */
  server.post('/wash/bookings/:id/settle', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    // Online and walk-in bookings often have no customer record yet: it's chosen when the wash is billed.
    const { customer_id } = z.object({ customer_id: uuid.optional() }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const bk = (await sql<any>`select b.*, w.name from gulax_wash_bookings b join gulax_wash_services w on w.id = b.service_id where b.tenant_id = ${tenantId} and b.id = ${id} for update of b`.execute(trx)).rows[0];
      if (!bk) throw new HttpError(404, 'Booking not found');
      if (bk.invoice_id) return { invoice_id: bk.invoice_id, replayed: true };
      if (bk.visit_id) throw new HttpError(409, 'This wash is part of a visit; it is billed with the visit');
      if (bk.status !== 'completed') throw new HttpError(409, 'Finish the wash before billing it');
      const redeemed = (await sql`select 1 from gulax_wash_redemptions where booking_id = ${id}`.execute(trx)).rows.length > 0;
      if (redeemed) return { invoice_id: null, prepaid: true };
      if (!bk.customer_id && customer_id) {
        if (!(await sql`select 1 from customers where tenant_id = ${tenantId} and id = ${customer_id}`.execute(trx)).rows.length) throw new HttpError(404, 'Customer not found');
        await sql`update gulax_wash_bookings set customer_id = ${customer_id} where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
        bk.customer_id = customer_id;
      }
      if (!bk.customer_id) throw new HttpError(409, 'Choose the customer to bill');
      const { invoice, grand } = await issueGulaxInvoice(trx, tenantId, request.user.sub, {
        customerId: bk.customer_id, currency: bk.currency, lines: [{ name: `${bk.name} (${bk.registration})`, qty: 1, rate: Number(bk.price), unit: 'wash', line_group: 'Wash' }],
        notes: `Wash ${bk.registration}`, description: `Gulax wash ${bk.registration}`,
      });
      await sql`update gulax_wash_bookings set invoice_id = ${invoice.id} where id = ${id}`.execute(trx);
      if (Number(bk.deposit_amount) > 0) await recordInvoicePayment(trx, tenantId, invoice.id, { amount: Number(bk.deposit_amount), method: 'deposit', paymentDate: new Date().toISOString().slice(0, 10), note: `Wash deposit ${id}`, requestKey: `wash-deposit-${id}`, actorId: request.user.sub, actorName: 'Gulax' } as any);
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
      if (b.service_id && !(await sql`select 1 from gulax_wash_services where tenant_id = ${tenantId} and id = ${b.service_id}`.execute(trx)).rows.length) throw new HttpError(404, 'Wash service not found');
      const { invoice } = await issueGulaxInvoice(trx, tenantId, request.user.sub, {
        customerId: b.customer_id, currency: b.currency.toUpperCase(), lines: [{ name: `${b.name}: ${b.total_washes} prepaid washes`, qty: 1, rate: b.price, unit: 'package', line_group: 'Wash package' }],
        notes: `Prepaid wash package`, description: `Gulax wash package ${b.name}`,
      });
      const r = await sql<any>`insert into gulax_wash_packages (tenant_id, customer_id, service_id, name, total_washes, price, currency, invoice_id, expires_at, created_by)
        values (${tenantId}, ${b.customer_id}, ${b.service_id ?? null}, ${b.name}, ${b.total_washes}, ${b.price}, ${b.currency.toUpperCase()}, ${invoice.id}, ${b.expires_at ?? null}, ${request.user.sub}) returning *`.execute(trx);
      reply.status(201);
      return { package: r.rows[0], invoice_id: invoice.id };
    });
  });

  server.get('/wash/packages', async (request) => {
    const { customer_id } = z.object({ customer_id: uuid }).parse(request.query);
    return withTenant(T(request), async trx => ({
      packages: (await sql<any>`select p.*, p.total_washes - (select count(*)::int from gulax_wash_redemptions r where r.package_id = p.id) as remaining
        from gulax_wash_packages p where p.tenant_id = ${T(request)} and p.customer_id = ${customer_id} order by p.sold_at desc`.execute(trx)).rows,
    }));
  });

  // ── Customer Self-Service Booking Links (per branch) ─────────────────
  server.get('/booking-links', async (request) => {
    const { branch_id } = z.object({ branch_id: uuid }).parse(request.query);
    return withTenant(T(request), async trx => ({
      links: (await sql<any>`select id, branch_id, label, active, last_used_at, revoked_at, created_at
        from gulax_yard_booking_links where tenant_id = ${T(request)} and branch_id = ${branch_id} order by created_at desc limit 20`.execute(trx)).rows,
    }));
  });

  server.post('/booking-links', { preHandler: managers }, async (request, reply) => {
    const b = z.object({ branch_id: uuid, label: z.string().trim().min(2).max(120).default('Customer wash & yard booking') }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      await branch(trx, tenantId, b.branch_id);
      await sql`update gulax_yard_booking_links set active = false, revoked_at = now(), revoked_by = ${request.user.sub}
        where tenant_id = ${tenantId} and branch_id = ${b.branch_id} and active = true and revoked_at is null`.execute(trx);
      const token = randomBytes(24).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const r = await sql<any>`insert into gulax_yard_booking_links (tenant_id, branch_id, token_hash, label, created_by)
        values (${tenantId}, ${b.branch_id}, ${tokenHash}, ${b.label}, ${request.user.sub}) returning id, branch_id, label, created_at`.execute(trx);
      reply.status(201);
      return { link: r.rows[0], token, path: `/book/${token}` };
    });
  });

  server.post('/booking-links/:id/revoke', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    return withTenant(T(request), async trx => {
      const r = await sql`update gulax_yard_booking_links set active = false, revoked_at = now(), revoked_by = ${request.user.sub}
        where tenant_id = ${T(request)} and id = ${id} and revoked_at is null returning id`.execute(trx);
      if (!r.rows.length) throw new HttpError(404, 'Booking link not found');
      return { ok: true };
    });
  });
}

// ── Public Customer Booking Routes (/v1/gulax-booking/:token) ───────────────
export async function gulaxPublicBookingRoutes(server: FastifyInstance) {
  const tokenParam = z.object({ token: z.string().min(20).max(100) });
  const rateLimit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } } as Record<string, unknown>;
  const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

  server.setErrorHandler((error: any, _req, reply: FastifyReply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: error.issues?.[0]?.message ?? 'Validation failed' });
    if (error?.code === '23P01') return reply.status(409).send({ error: 'That bay and hour was just booked by someone else. Please pick another slot.' });
    if (error?.code === '23505') return reply.status(409).send({ error: 'This booking reference has already been submitted.' });
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) server.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to complete booking right now.' });
  });

  async function linkFor(token: string, need?: 'yard' | 'wash') {
    const l = await dbPlatform.selectFrom('gulax_yard_booking_links' as any).selectAll()
      .where('token_hash', '=', hashToken(token)).executeTakeFirst() as any;
    if (!l) throw new HttpError(404, 'This booking link is not valid.');
    if (!l.active || l.revoked_at) throw new HttpError(410, 'This booking link was withdrawn. Contact the garage for a new link.');
    const on = await addonsOn(l.tenant_id);
    if (need ? !on[need] : !on.yard && !on.wash) throw new HttpError(403, `This garage is not taking online ${need === 'wash' ? 'wash ' : need === 'yard' ? 'parking ' : ''}bookings right now. Please call them instead.`);
    return { ...l, on } as { id: string; tenant_id: string; branch_id: string; label: string; on: { yard: boolean; wash: boolean } };
  }

  server.get('/:token', rateLimit, async (req) => {
    const { token } = tokenParam.parse(req.params);
    const l = await linkFor(token);
    return withTenant(l.tenant_id, async trx => {
      await sql`update gulax_yard_booking_links set last_used_at = now() where tenant_id = ${l.tenant_id} and id = ${l.id}`.execute(trx);
      const [br, company, services, spaces, tariffs] = await Promise.all([
        sql<any>`select id, name, city as address, country from locations where tenant_id = ${l.tenant_id} and id = ${l.branch_id}`.execute(trx),
        sql<any>`select name, logo_url from tenants where id = ${l.tenant_id}`.execute(trx),
        sql<any>`select id, name, size_class, duration_minutes, price, currency from gulax_wash_services where tenant_id = ${l.tenant_id} and active
          and (branch_id is null or branch_id = ${l.branch_id}) order by name, size_class`.execute(trx),
        sql<any>`select s.id, s.code, s.zone, s.space_type, s.size_class,
            exists(select 1 from gulax_visits v where v.tenant_id = s.tenant_id and v.current_space_id = s.id and v.status in ('on_site','ready_collection')) as occupied
          from gulax_yard_spaces s where s.tenant_id = ${l.tenant_id} and s.branch_id = ${l.branch_id} and s.active and s.blocked_reason is null
            and s.space_type in ('wash_lane', 'parking') order by s.zone, s.code`.execute(trx),
        sql<any>`select id, name, currency, grace_minutes, hourly_rate, daily_cap from gulax_parking_tariffs where tenant_id = ${l.tenant_id} and branch_id = ${l.branch_id}
          and effective_from <= current_date and (effective_to is null or effective_to >= current_date) order by effective_from desc limit 1`.execute(trx),
      ]);
      if (!br.rows[0]) throw new HttpError(404, 'Branch not found');
      const ws = company.rows[0];
      return {
        branch: br.rows[0],
        company: { name: ws?.name ?? 'Gulax Garage', logo_url: ws?.logo_url?.startsWith('data:') ? null : ws?.logo_url ?? null },
        label: l.label,
        /** Which kinds of booking this garage takes. */
        takes: { wash: l.on.wash, parking: l.on.yard },
        services: l.on.wash ? services.rows : [],
        lanes: spaces.rows.filter((s: any) => l.on.wash && s.space_type === 'wash_lane'),
        parking_spaces: spaces.rows.filter((s: any) => l.on.yard && s.space_type === 'parking'),
        tariff: l.on.yard ? tariffs.rows[0] ?? null : null,
      };
    });
  });

  server.get('/:token/slots', rateLimit, async (req) => {
    const { token } = tokenParam.parse(req.params);
    const q = z.object({ service_id: uuid, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(req.query);
    const l = await linkFor(token, 'wash');
    return withTenant(l.tenant_id, async trx => {
      const tz = await tenantTz(trx, l.tenant_id);
      const svc = (await sql<any>`select * from gulax_wash_services where tenant_id = ${l.tenant_id} and id = ${q.service_id} and active`.execute(trx)).rows[0];
      if (!svc) throw new HttpError(404, 'Wash service not found');
      const lanes = await sql<any>`select id, code, zone, size_class from gulax_yard_spaces where tenant_id = ${l.tenant_id} and branch_id = ${l.branch_id}
        and space_type = 'wash_lane' and active and blocked_reason is null
        and array_position(array['small','medium','large','heavy'], size_class) >= array_position(array['small','medium','large','heavy'], ${svc.size_class}) order by code`.execute(trx);
      // Hourly wash bay windows on the hour
      const hours = Math.max(1, Math.ceil(Number(svc.duration_minutes) / 60));
      const dur = hours * 60;
      const slots = await sql<any>`with c as (
          select gs as starts from generate_series((${q.date}::date + '07:00'::time) at time zone ${tz}, (${q.date}::date + '19:00'::time) at time zone ${tz} - make_interval(mins => ${dur}::int), interval '60 minutes') gs
        )
        select c.starts, array_agg(l.id) filter (where not exists (select 1 from gulax_wash_bookings b where b.tenant_id = ${l.tenant_id} and b.lane_space_id = l.id
            and b.status in ('booked', 'in_progress') and b.slot && tstzrange(c.starts, c.starts + make_interval(mins => ${dur}::int), '[)'))) as free_lanes
        from c cross join (select id from gulax_yard_spaces where id = any(${lanes.rows.map((ln: any) => ln.id)}::uuid[])) l
        where c.starts > now() group by c.starts order by c.starts`.execute(trx);
      return {
        service: svc,
        lanes: lanes.rows,
        slots: slots.rows.map((s: any) => ({ starts: s.starts, free_lanes: (s.free_lanes ?? []).filter(Boolean) })).filter((s: any) => s.free_lanes.length),
      };
    });
  });

  server.post('/:token/wash', rateLimit, async (req, reply) => {
    const { token } = tokenParam.parse(req.params);
    const b = z.object({
      lane_space_id: uuid,
      service_id: uuid,
      starts: z.string().datetime({ offset: true }),
      hours: z.number().int().min(1).max(4).default(1),
      registration: z.string().trim().min(2).max(30),
      customer_name: z.string().trim().min(2).max(120),
      customer_phone: z.string().trim().min(6).max(40),
      notes: z.string().trim().max(400).optional(),
      request_key: z.string().trim().min(8).max(120).optional(),
    }).parse(req.body);
    const l = await linkFor(token, 'wash');
    return withTenant(l.tenant_id, async trx => {
      if (b.request_key) {
        const prior = await sql<any>`select * from gulax_wash_bookings where tenant_id = ${l.tenant_id} and request_key = ${b.request_key}`.execute(trx);
        if (prior.rows[0]) { return { booking: prior.rows[0], replayed: true }; }
      }
      const svc = (await sql<any>`select * from gulax_wash_services where tenant_id = ${l.tenant_id} and id = ${b.service_id} and active`.execute(trx)).rows[0];
      if (!svc) throw new HttpError(404, 'Wash service not found');
      const lane = await space(trx, l.tenant_id, b.lane_space_id);
      if (lane.space_type !== 'wash_lane' || lane.branch_id !== l.branch_id) throw new HttpError(400, 'Please pick an open wash bay');
      if (!lane.active || lane.blocked_reason) throw new HttpError(409, `Wash bay ${lane.code} is unavailable`);
      const start = new Date(b.starts);
      if (Number.isNaN(start.getTime()) || start.getTime() < Date.now() - 300_000) throw new HttpError(400, 'Choose an upcoming time slot');
      const durMins = Math.max(Number(svc.duration_minutes), b.hours * 60);
      const end = new Date(start.getTime() + durMins * 60_000);
      const ins = await sql<any>`insert into gulax_wash_bookings (tenant_id, branch_id, lane_space_id, service_id, registration, slot, price, currency, status, request_key, source, customer_name, customer_phone, notes)
        values (${l.tenant_id}, ${l.branch_id}, ${b.lane_space_id}, ${b.service_id}, ${b.registration.toUpperCase()},
          tstzrange(${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz, '[)'), ${Number(svc.price) * b.hours}, ${svc.currency}, 'booked',
          ${b.request_key ?? null}, 'customer_app', ${b.customer_name}, ${b.customer_phone}, ${b.notes ?? null}) returning *`.execute(trx);
      reply.status(201);
      return { booking: ins.rows[0], lane_code: lane.code, service_name: svc.name, replayed: false };
    });
  });

  server.post('/:token/parking', rateLimit, async (req, reply) => {
    const { token } = tokenParam.parse(req.params);
    const b = z.object({
      space_id: uuid,
      from: z.string().datetime({ offset: true }),
      to: z.string().datetime({ offset: true }),
      registration: z.string().trim().min(2).max(30),
      size_class: z.enum(['small', 'medium', 'large', 'heavy']).default('medium'),
      customer_name: z.string().trim().min(2).max(120),
      customer_phone: z.string().trim().min(6).max(40),
      request_key: z.string().trim().min(8).max(120).optional(),
    }).refine(x => new Date(x.to) > new Date(x.from), 'Exit time must be after arrival time').parse(req.body);
    const l = await linkFor(token, 'yard');
    const reg = b.registration.toUpperCase();
    return withTenant(l.tenant_id, async trx => {
      if (b.request_key) {
        const prior = await sql<any>`select * from gulax_visits where tenant_id = ${l.tenant_id} and request_key = ${b.request_key}`.execute(trx);
        if (prior.rows[0]) return { visit: prior.rows[0], replayed: true };
      }
      const sp = await space(trx, l.tenant_id, b.space_id);
      if (sp.branch_id !== l.branch_id || !sp.active || sp.blocked_reason) throw new HttpError(409, `Space ${sp.code} is unavailable`);
      const number = await nextVisitNumber(trx, l.tenant_id);
      const vis = await sql<any>`insert into gulax_visits (tenant_id, visit_number, branch_id, registration, size_class, driver_name, driver_phone, arrival_type, status, expected_at, next_action, request_key, source)
        values (${l.tenant_id}, ${number}, ${l.branch_id}, ${reg}, ${b.size_class}, ${b.customer_name}, ${b.customer_phone}, 'booking', 'expected', ${b.from}::timestamptz,
          ${`Reserved ${sp.code}`}, ${b.request_key ?? null}, 'customer_app') returning *`.execute(trx);
      const res = await sql<any>`insert into gulax_space_reservations (tenant_id, space_id, visit_id, registration, period)
        values (${l.tenant_id}, ${b.space_id}, ${vis.rows[0].id}, ${reg}, tstzrange(${b.from}::timestamptz, ${b.to}::timestamptz, '[)')) returning *`.execute(trx);
      reply.status(201);
      return { visit: vis.rows[0], reservation: res.rows[0], space_code: sp.code, replayed: false };
    });
  });
}
