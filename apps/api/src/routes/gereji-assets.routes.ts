import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { compareFuelPeriods, computeFuelPeriod, computeLifetimeTco } from '../lib/gereji-lifecycle-engine.js';

/**
 * Gereji asset passports, fuel and lifetime cost (migrations 943 + 952), /v1/gereji/assets.
 *
 * A passport follows one asset (vehicle, plant, generator, boat…) for life: who holds it, its
 * plates, its meter, which serialised components are fitted, fuel burnt and what it has cost.
 * History and fuel are append-only in the database; a cost is voided with a reason, never edited.
 * Changing a tracked field (custodian, plate, owner, branch, status) writes the history event in
 * the same transaction, so the passport can't drift from what actually happened.
 *
 * TCO = recorded costs (not voided, deposits/loan principal excluded) + fuel logs + workshop
 * invoices (net of VAT) for the linked vehicle, less recoveries/disposal proceeds. Cost per
 * km/hour divides by the use since the tenant took the asset on (current − acquired meter).
 */

const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const isManager = (r: FastifyRequest) => MANAGE.includes(String(r.user.role));
const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const T = (r: FastifyRequest) => r.user.tenant_id;
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }

const CLASSES = ['car', 'motorcycle', 'truck', 'bus', 'trailer', 'plant', 'generator', 'marine', 'aircraft', 'agricultural', 'other'] as const;
const METERS = ['km', 'miles', 'engine_hours', 'hydraulic_hours', 'flight_hours', 'cycles'] as const;
const COST_CATEGORIES = ['acquisition', 'fuel', 'lubricants', 'parts', 'tyres', 'labour', 'subcontract', 'hire', 'insurance',
  'licence', 'interest', 'deposit', 'loan_principal', 'recovery', 'disposal'] as const;
const NOTE_EVENTS = ['inspection', 'overhaul', 'recall'] as const;
const text = (max: number) => z.string().trim().max(max);
// Missing stays missing (undefined = "don't touch"); an empty string or null clears the field.
const opt = (max: number) => text(max).optional().nullable().transform(v => (v === undefined ? undefined : v ? v : null));

const createSchema = z.object({
  permanent_code: opt(40),
  asset_class: z.enum(CLASSES),
  name: text(200).min(2),
  vehicle_id: uuid.optional().nullable(),
  owner_customer_id: uuid.optional().nullable(),
  registration_or_hull: opt(40),
  serial_or_vin: opt(60),
  custodian_name: opt(200),
  ministry_agency: opt(200),
  branch_id: uuid.optional().nullable(),
  station_name: opt(200),
  cost_centre: opt(80),
  meter_type: z.enum(METERS).default('km'),
  acquired_on: day.optional().nullable(),
  acquired_meter: z.number().nonnegative().max(1e9).default(0),
  current_meter: z.number().nonnegative().max(1e9).optional(),
  acquisition_cost: z.number().positive().max(1e15).optional(),
  currency: z.string().length(3).optional(),
});

const patchSchema = z.object({
  name: text(200).min(2).optional(),
  registration_or_hull: opt(40),
  serial_or_vin: opt(60),
  custodian_name: opt(200),
  owner_customer_id: uuid.nullable().optional(),
  ministry_agency: opt(200),
  branch_id: uuid.nullable().optional(),
  station_name: opt(200),
  cost_centre: opt(80),
  status: z.enum(['active', 'off_road']).optional(),
  note: opt(1000),
}).refine(b => Object.keys(b).some(k => k !== 'note'), 'Nothing to change');

export async function gerejiAssetRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gereji'));
  server.setErrorHandler((error: any, _req, reply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: 'Validation failed', details: error.issues });
    if (error?.code === '23505') {
      const c = String(error.constraint ?? '');
      const msg = c.includes('assets_code') ? 'Another asset already has that code'
        : c.includes('assets_vehicle') ? 'That vehicle already has a passport'
        : c.includes('active_serial') ? 'That serial is fitted to an asset already; remove it there first'
        : c.includes('fuel_external') ? 'That fuel reference was imported already'
        : c.includes('costs_source') ? 'That document was already recorded as a cost' : 'That already exists';
      return reply.status(409).send({ error: msg });
    }
    if (error?.code === 'P0001') return reply.status(409).send({ error: String(error.message) });
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) server.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to process the request.' });
  });
  const managers = async (request: FastifyRequest) => { if (!isManager(request)) throw new HttpError(403, 'This needs a manager or above'); };

  async function asset(trx: any, tenantId: string, id: string, lock = false) {
    const r = await sql<any>`select * from gereji_assets where tenant_id = ${tenantId} and id = ${id} ${lock ? sql`for update` : sql``}`.execute(trx);
    if (!r.rows[0]) throw new HttpError(404, 'Asset not found');
    return r.rows[0];
  }
  async function history(trx: any, tenantId: string, assetId: string, actor: string, e: { type: string; from?: unknown; to?: unknown; notes?: string | null; at?: string; evidence?: string | null }) {
    const s = (v: unknown) => (v === undefined || v === null || v === '' ? null : String(v));
    await sql`insert into gereji_asset_history (tenant_id, asset_id, event_type, effective_at, from_value, to_value, actor_id, actor_name, notes, evidence_ref)
      values (${tenantId}, ${assetId}, ${e.type}, ${e.at ?? new Date().toISOString()}::timestamptz, ${s(e.from)}, ${s(e.to)}, ${actor},
        (select name from users where id = ${actor}), ${e.notes ?? null}, ${e.evidence ?? null})`.execute(trx);
  }
  async function exists(trx: any, table: 'customers' | 'locations' | 'finance_vehicle_records', tenantId: string, id: string, what: string) {
    const r = await sql<any>`select id from ${sql.table(table)} where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
    if (!r.rows[0]) throw new HttpError(400, `Choose a ${what} in this workspace`);
  }
  async function tenantCurrency(trx: any, tenantId: string) {
    const r = await sql<any>`select country from tenants where id = ${tenantId}`.execute(trx);
    return ({ TZ: 'TZS', KE: 'KES', UG: 'UGX', RW: 'RWF', BI: 'BIF', ZM: 'ZMW', MW: 'MWK', CD: 'CDF' } as Record<string, string>)[String(r.rows[0]?.country ?? '').toUpperCase()] ?? 'TZS';
  }

  /** Workshop invoices (FinOps, automotive work) for the linked vehicle, net of VAT, not void/draft. */
  async function workshopSpend(trx: any, tenantId: string, vehicleIds: string[]) {
    if (!vehicleIds.length) return new Map<string, { net: number; invoices: any[] }>();
    const r = await sql<any>`
      select v.id as vehicle_id, i.id, i.invoice_number, i.status, i.bill_date, i.currency, coalesce(i.exchange_rate, 1)::float8 as fx,
             coalesce(sum(l.qty * l.rate), 0)::float8 as net
        from sales_invoices i
        join finance_industry_work w on w.id = i.industry_work_id and w.tenant_id = ${tenantId} and w.industry = 'automotive'
        join finance_job_cards j on j.work_id = w.id and j.tenant_id = ${tenantId}
        join finance_vehicle_records v on v.id = j.vehicle_id and v.tenant_id = ${tenantId}
        left join sales_invoice_lines l on l.invoice_id = i.id
       where i.tenant_id = ${tenantId} and v.id in (${sql.join(vehicleIds)}) and i.status not in ('Draft', 'Void')
       group by v.id, i.id order by i.bill_date desc`.execute(trx);
    const out = new Map<string, { net: number; invoices: any[] }>();
    for (const row of r.rows) {
      const e = out.get(row.vehicle_id) ?? { net: 0, invoices: [] };
      e.net += Number(row.net) * Number(row.fx || 1);
      e.invoices.push(row);
      out.set(row.vehicle_id, e);
    }
    return out;
  }

  function tcoFor(a: any, costs: any[], fuel: any[], workshopNet: number) {
    const entries = [
      ...costs.filter(c => !c.voided_at).map(c => ({ category: c.category, amount: Number(c.amount), fx_rate: Number(c.fx_rate), excludes_from_tco: c.excludes_from_tco })),
      ...fuel.map(f => ({ category: 'fuel', amount: Number(f.total_cost) })),
      ...(workshopNet > 0 ? [{ category: 'workshop', amount: workshopNet }] : []),
    ];
    const used = Math.max(0, Number(a.meter_carried ?? 0) + Number(a.current_meter) - Number(a.acquired_meter));
    return { ...computeLifetimeTco(entries, used > 0 ? used : null), usage_since_acquisition: used, unit: a.meter_type };
  }

  /** Last 90 days against the 90 before, priced at what fuel actually cost in the recent window. */
  function fuelTrend(a: any, fuel: any[], now = new Date()) {
    const d = (n: number) => new Date(now.getTime() - n * 86400000);
    const inRange = (from: Date, to: Date) => fuel.filter(f => new Date(f.logged_at) > from && new Date(f.logged_at) <= to)
      .map(f => ({ ...f, meter_reading: Number(f.meter_reading), litres: Number(f.litres), total_cost: Number(f.total_cost) }));
    const cur = inRange(d(90), now), base = inRange(d(180), d(90));
    const litres = cur.reduce((s, f) => s + f.litres, 0);
    const avgPrice = litres > 0 ? cur.reduce((s, f) => s + f.total_cost, 0) / litres : 0;
    const report = compareFuelPeriods(base, cur, a.meter_type, avgPrice > 0 ? avgPrice : 1);
    if (!(avgPrice > 0)) report.estimated_excess_cost = 0;
    return { ...report, lifetime: computeFuelPeriod(fuel.map(f => ({ ...f, meter_reading: Number(f.meter_reading), litres: Number(f.litres), total_cost: Number(f.total_cost) })), a.meter_type) };
  }

  // ── List / fleet ───────────────────────────────────────────────────
  server.get('/', async (request) => {
    const q = z.object({ q: z.string().max(100).optional(), asset_class: z.enum(CLASSES).optional(), status: z.enum(['active', 'off_road', 'disposed']).optional(),
      branch_id: uuid.optional(), vehicle_id: uuid.optional() }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const like = q.q ? `%${q.q.toLowerCase()}%` : null;
      const r = await sql<any>`
        select a.*, l.name as branch, c.name as owner_name, v.registration as vehicle_registration,
               (select count(*)::int from gereji_asset_components k where k.tenant_id = a.tenant_id and k.asset_id = a.id and k.removed_at is null) as fitted_components,
               (select max(f.logged_at) from gereji_fuel_logs f where f.tenant_id = a.tenant_id and f.asset_id = a.id) as last_fuel_at
          from gereji_assets a
          left join locations l on l.id = a.branch_id and l.tenant_id = a.tenant_id
          left join customers c on c.id = a.owner_customer_id and c.tenant_id = a.tenant_id
          left join finance_vehicle_records v on v.id = a.vehicle_record_id and v.tenant_id = a.tenant_id
         where a.tenant_id = ${tenantId}
           and (${q.asset_class ?? null}::text is null or a.asset_class = ${q.asset_class ?? null})
           and (${q.status ?? null}::text is null or a.status = ${q.status ?? null})
           and (${q.branch_id ?? null}::uuid is null or a.branch_id = ${q.branch_id ?? null})
           and (${q.vehicle_id ?? null}::uuid is null or a.vehicle_record_id = ${q.vehicle_id ?? null})
           and (${like}::text is null or lower(a.permanent_code || ' ' || a.name || ' ' || coalesce(a.registration_or_hull, '') || ' ' || coalesce(a.serial_or_vin, '') || ' ' || coalesce(a.custodian_name, '')) like ${like})
         order by a.status = 'disposed', a.name limit 500`.execute(trx);
      return { assets: r.rows };
    });
  });

  // Fleet TCO and fuel report: one row per asset (disposed assets included; their life is complete).
  server.get('/tco', async (request) => {
    const q = z.object({ asset_class: z.enum(CLASSES).optional(), branch_id: uuid.optional() }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const assets = (await sql<any>`select a.*, l.name as branch from gereji_assets a left join locations l on l.id = a.branch_id and l.tenant_id = a.tenant_id
        where a.tenant_id = ${tenantId} and (${q.asset_class ?? null}::text is null or a.asset_class = ${q.asset_class ?? null})
          and (${q.branch_id ?? null}::uuid is null or a.branch_id = ${q.branch_id ?? null}) order by a.name limit 500`.execute(trx)).rows;
      if (!assets.length) return { currency: await tenantCurrency(trx, tenantId), rows: [] };
      const ids = assets.map((a: any) => a.id);
      const costs = (await sql<any>`select * from gereji_asset_costs where tenant_id = ${tenantId} and asset_id in (${sql.join(ids)})`.execute(trx)).rows;
      const fuel = (await sql<any>`select * from gereji_fuel_logs where tenant_id = ${tenantId} and asset_id in (${sql.join(ids)}) order by logged_at`.execute(trx)).rows;
      const spend = await workshopSpend(trx, tenantId, assets.map((a: any) => a.vehicle_record_id).filter(Boolean));
      const rows = assets.map((a: any) => {
        const f = fuel.filter((x: any) => x.asset_id === a.id);
        const trend = fuelTrend(a, f);
        return {
          id: a.id, permanent_code: a.permanent_code, name: a.name, asset_class: a.asset_class, status: a.status, branch: a.branch,
          registration: a.registration_or_hull,
          tco: tcoFor(a, costs.filter((c: any) => c.asset_id === a.id), f, spend.get(a.vehicle_record_id)?.net ?? 0),
          fuel: { rate: trend.lifetime.consumption_rate, unit: trend.lifetime.unit, confidence: trend.lifetime.confidence, change_percent: trend.change_percent, status: trend.status },
        };
      });
      return { currency: await tenantCurrency(trx, tenantId), rows };
    });
  });

  // ── Create ─────────────────────────────────────────────────────────
  server.post('/', { preHandler: managers }, async (request, reply) => {
    const b = createSchema.parse(request.body);
    const tenantId = T(request);
    const actor = request.user.sub;
    const out = await withTenant(tenantId, async trx => {
      if (b.vehicle_id) await exists(trx, 'finance_vehicle_records', tenantId, b.vehicle_id, 'vehicle');
      if (b.owner_customer_id) await exists(trx, 'customers', tenantId, b.owner_customer_id, 'customer');
      if (b.branch_id) await exists(trx, 'locations', tenantId, b.branch_id, 'branch');
      const current = b.current_meter ?? b.acquired_meter;
      if (current < b.acquired_meter) throw new HttpError(400, 'The current meter cannot be below the meter when acquired');

      let code = b.permanent_code?.toUpperCase() ?? null;
      if (!code) {
        await sql`select pg_advisory_xact_lock(hashtext(${'gereji_asset_code:' + tenantId}))`.execute(trx);
        const n = await sql<{ n: number }>`select coalesce(max(substring(permanent_code from ${5}::int)::int), 0) + 1 as n
          from gereji_assets where tenant_id = ${tenantId} and permanent_code ~ '^AST-[0-9]+$'`.execute(trx);
        code = `AST-${String(n.rows[0].n).padStart(5, '0')}`;
      }
      const veh = b.vehicle_id ? (await sql<any>`select registration, vin from finance_vehicle_records where id = ${b.vehicle_id}`.execute(trx)).rows[0] : null;
      const ins = await sql<any>`
        insert into gereji_assets (tenant_id, permanent_code, asset_class, name, vehicle_record_id, owner_customer_id, registration_or_hull, serial_or_vin,
          custodian_name, ministry_agency, branch_id, station_name, cost_centre, meter_type, acquired_on, acquired_meter, current_meter, created_by)
        values (${tenantId}, ${code}, ${b.asset_class}, ${b.name}, ${b.vehicle_id ?? null}, ${b.owner_customer_id ?? null},
          ${b.registration_or_hull ?? veh?.registration ?? null}, ${b.serial_or_vin ?? veh?.vin ?? null}, ${b.custodian_name ?? null}, ${b.ministry_agency ?? null},
          ${b.branch_id ?? null}, ${b.station_name ?? null}, ${b.cost_centre ?? null}, ${b.meter_type}, ${b.acquired_on ?? null}::date, ${b.acquired_meter}, ${current}, ${actor})
        returning *`.execute(trx);
      const a = ins.rows[0];
      await history(trx, tenantId, a.id, actor, { type: 'acquisition', to: `${b.acquired_meter} ${b.meter_type}`, at: b.acquired_on ? `${b.acquired_on}T00:00:00Z` : undefined });
      if (current > b.acquired_meter) await history(trx, tenantId, a.id, actor, { type: 'meter_reading', from: b.acquired_meter, to: current });
      if (b.acquisition_cost) {
        await sql`insert into gereji_asset_costs (tenant_id, asset_id, cost_date, category, amount, currency, notes, created_by)
          values (${tenantId}, ${a.id}, ${b.acquired_on ?? new Date().toISOString().slice(0, 10)}::date, 'acquisition', ${b.acquisition_cost},
            ${b.currency ?? await tenantCurrency(trx, tenantId)}, 'Acquisition', ${actor})`.execute(trx);
      }
      return a;
    });
    reply.status(201);
    return { asset: out };
  });

  // ── Passport ───────────────────────────────────────────────────────
  server.get('/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const { as_of } = z.object({ as_of: day.optional() }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const a = (await sql<any>`select a.*, l.name as branch, c.name as owner_name, v.registration as vehicle_registration, v.make, v.model, v.year
          from gereji_assets a
          left join locations l on l.id = a.branch_id and l.tenant_id = a.tenant_id
          left join customers c on c.id = a.owner_customer_id and c.tenant_id = a.tenant_id
          left join finance_vehicle_records v on v.id = a.vehicle_record_id and v.tenant_id = a.tenant_id
         where a.tenant_id = ${tenantId} and a.id = ${id}`.execute(trx)).rows[0];
      if (!a) throw new HttpError(404, 'Asset not found');
      const hist = (await sql<any>`select * from gereji_asset_history where tenant_id = ${tenantId} and asset_id = ${id} order by effective_at desc, created_at desc`.execute(trx)).rows;
      const asOfTs = as_of ? `${as_of}T23:59:59.999Z` : null;
      const components = (await sql<any>`select * from gereji_asset_components where tenant_id = ${tenantId} and asset_id = ${id}
          and (${asOfTs}::timestamptz is null or (installed_at <= ${asOfTs}::timestamptz and (removed_at is null or removed_at > ${asOfTs}::timestamptz)))
        order by removed_at is not null, position_code, installed_at desc`.execute(trx)).rows;
      const costs = (await sql<any>`select k.*, u.name as created_by_name from gereji_asset_costs k left join users u on u.id = k.created_by
        where k.tenant_id = ${tenantId} and k.asset_id = ${id} order by k.cost_date desc, k.created_at desc`.execute(trx)).rows;
      const fuel = (await sql<any>`select * from gereji_fuel_logs where tenant_id = ${tenantId} and asset_id = ${id} order by logged_at`.execute(trx)).rows;
      const spend = a.vehicle_record_id ? (await workshopSpend(trx, tenantId, [a.vehicle_record_id])).get(a.vehicle_record_id) : undefined;
      return {
        asset: a, history: hist, components, costs, fuel, workshop_invoices: spend?.invoices ?? [],
        tco: tcoFor(a, costs, fuel, spend?.net ?? 0), fuel_trend: fuelTrend(a, fuel), currency: await tenantCurrency(trx, tenantId),
      };
    });
  });

  // ── Tracked changes ────────────────────────────────────────────────
  server.patch('/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = patchSchema.parse(request.body);
    const tenantId = T(request);
    const actor = request.user.sub;
    // Owner, branch and status moves are management decisions; custody/plate changes are day-to-day.
    if ((b.owner_customer_id !== undefined || b.branch_id !== undefined || b.status !== undefined || b.cost_centre !== undefined || b.ministry_agency !== undefined) && !isManager(request)) {
      throw new HttpError(403, 'Changing owner, branch, status or cost centre needs a manager or above');
    }
    return withTenant(tenantId, async trx => {
      const a = await asset(trx, tenantId, id, true);
      if (a.status === 'disposed') throw new HttpError(409, 'This asset has been disposed of; its passport is closed');
      if (b.owner_customer_id) await exists(trx, 'customers', tenantId, b.owner_customer_id, 'customer');
      if (b.branch_id) await exists(trx, 'locations', tenantId, b.branch_id, 'branch');
      const tracked: [keyof typeof b, string, string][] = [
        ['custodian_name', 'custodian_name', 'custody_change'], ['registration_or_hull', 'registration_or_hull', 'plate_change'],
        ['owner_customer_id', 'owner_customer_id', 'owner_change'], ['branch_id', 'branch_id', 'transfer'], ['status', 'status', 'status_change'],
      ];
      const nameOf = async (table: 'customers' | 'locations', v: string | null) => v ? (await sql<any>`select name from ${sql.table(table)} where id = ${v}`.execute(trx)).rows[0]?.name ?? v : null;
      for (const [key, col, event] of tracked) {
        const next = b[key] as any;
        if (next === undefined || (next ?? null) === (a[col] ?? null)) continue;
        const show = async (v: any) => key === 'owner_customer_id' ? nameOf('customers', v) : key === 'branch_id' ? nameOf('locations', v) : v;
        await history(trx, tenantId, id, actor, { type: event, from: await show(a[col]), to: await show(next), notes: b.note ?? null });
      }
      const set: Record<string, unknown> = {};
      for (const k of ['name', 'registration_or_hull', 'serial_or_vin', 'custodian_name', 'owner_customer_id', 'ministry_agency', 'branch_id', 'station_name', 'cost_centre', 'status'] as const) {
        if (b[k] !== undefined) set[k] = b[k];
      }
      const r = await (trx as any).updateTable('gereji_assets').set({ ...set, updated_at: new Date() })
        .where('tenant_id', '=', tenantId).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
      return { asset: r };
    });
  });

  // Meter: a reading may only go up; a replaced or reset meter is recorded as such (manager).
  server.post('/:id/meter', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ reading: z.number().nonnegative().max(1e9), replacement: z.boolean().default(false), old_meter_final: z.number().nonnegative().optional(),
      note: opt(500) }).parse(request.body);
    const tenantId = T(request);
    if (b.replacement && !isManager(request)) throw new HttpError(403, 'Recording a meter replacement needs a manager or above');
    const out = await withTenant(tenantId, async trx => {
      const a = await asset(trx, tenantId, id, true);
      if (a.status === 'disposed') throw new HttpError(409, 'This asset has been disposed of; its passport is closed');
      const cur = Number(a.current_meter);
      if (!b.replacement && b.reading < cur) throw new HttpError(409, `The meter reads ${cur} already; a lower reading needs "meter replaced"`);
      if (b.replacement) {
        // Keep "use since acquisition" true: the old meter's final reading closes its run, the new meter starts a new one.
        const finalOld = b.old_meter_final ?? cur;
        if (finalOld < cur) throw new HttpError(400, 'The old meter\'s final reading cannot be below its last recorded reading');
        const run = Math.max(0, finalOld - Number(a.acquired_meter));
        await history(trx, tenantId, id, request.user.sub, { type: 'meter_replacement', from: finalOld, to: b.reading, notes: b.note });
        await sql`update gereji_assets set meter_carried = meter_carried + ${run}, acquired_meter = ${b.reading}, current_meter = ${b.reading}, updated_at = now()
          where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      } else if (b.reading > cur) {
        await history(trx, tenantId, id, request.user.sub, { type: 'meter_reading', from: cur, to: b.reading, notes: b.note });
        await sql`update gereji_assets set current_meter = ${b.reading}, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      }
      return asset(trx, tenantId, id);
    });
    reply.status(201);
    return { asset: out };
  });

  // Inspection / overhaul / recall notes.
  server.post('/:id/events', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ event_type: z.enum(NOTE_EVENTS), notes: text(2000).min(2), evidence_ref: opt(500), effective_at: day.optional() }).parse(request.body);
    const tenantId = T(request);
    await withTenant(tenantId, async trx => {
      await asset(trx, tenantId, id);
      await history(trx, tenantId, id, request.user.sub, { type: b.event_type, notes: b.notes, evidence: b.evidence_ref, at: b.effective_at ? `${b.effective_at}T12:00:00Z` : undefined });
    });
    reply.status(201);
    return { ok: true };
  });

  // Disposal closes the passport; proceeds are a 'disposal' cost entry, which TCO nets off.
  server.post('/:id/dispose', { preHandler: managers }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ disposed_on: day, reason: text(1000).min(3), proceeds: z.number().nonnegative().max(1e15).default(0), final_meter: z.number().nonnegative().optional() }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const a = await asset(trx, tenantId, id, true);
      if (a.status === 'disposed') throw new HttpError(409, 'Already disposed of');
      if (b.final_meter !== undefined && b.final_meter < Number(a.current_meter)) throw new HttpError(400, 'The final meter cannot be below the last reading');
      const fitted = (await sql<any>`select count(*)::int as n from gereji_asset_components where tenant_id = ${tenantId} and asset_id = ${id} and removed_at is null`.execute(trx)).rows[0].n;
      if (fitted > 0) throw new HttpError(409, `Remove the ${fitted} fitted component${fitted > 1 ? 's' : ''} first, so each serial's history stays correct`);
      if (b.final_meter !== undefined && b.final_meter > Number(a.current_meter)) {
        await history(trx, tenantId, id, request.user.sub, { type: 'meter_reading', from: a.current_meter, to: b.final_meter });
      }
      await history(trx, tenantId, id, request.user.sub, { type: 'disposal', notes: b.reason, to: b.proceeds ? String(b.proceeds) : null, at: `${b.disposed_on}T12:00:00Z` });
      if (b.proceeds > 0) {
        await sql`insert into gereji_asset_costs (tenant_id, asset_id, cost_date, category, amount, currency, notes, created_by)
          values (${tenantId}, ${id}, ${b.disposed_on}::date, 'disposal', ${b.proceeds}, ${await tenantCurrency(trx, tenantId)}, ${'Disposal proceeds: ' + b.reason}, ${request.user.sub})`.execute(trx);
      }
      const r = await sql<any>`update gereji_assets set status = 'disposed', disposed_on = ${b.disposed_on}::date,
          current_meter = greatest(current_meter, ${b.final_meter ?? 0}), updated_at = now() where tenant_id = ${tenantId} and id = ${id} returning *`.execute(trx);
      return { asset: r.rows[0] };
    });
  });

  // ── Components ─────────────────────────────────────────────────────
  server.post('/:id/components', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ serial_number: text(80).min(2), component_name: text(200).min(2), position_code: text(40).default('PRIMARY'),
      installed_at: day.optional(), hours_since_new: z.number().nonnegative().default(0), cycles_since_new: z.number().int().nonnegative().default(0),
      hours_since_overhaul: z.number().nonnegative().default(0), life_limit_hours: z.number().positive().optional() }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const a = await asset(trx, tenantId, id, true);
      if (a.status === 'disposed') throw new HttpError(409, 'This asset has been disposed of; its passport is closed');
      const at = b.installed_at ? `${b.installed_at}T12:00:00Z` : new Date().toISOString();
      const ins = await sql<any>`insert into gereji_asset_components (tenant_id, asset_id, serial_number, component_name, position_code, installed_at,
          hours_since_new, cycles_since_new, hours_since_overhaul, life_limit_hours, installed_by)
        values (${tenantId}, ${id}, ${b.serial_number.toUpperCase()}, ${b.component_name}, ${b.position_code.toUpperCase()}, ${at}::timestamptz,
          ${b.hours_since_new}, ${b.cycles_since_new}, ${b.hours_since_overhaul}, ${b.life_limit_hours ?? null}, ${request.user.sub}) returning *`.execute(trx);
      await history(trx, tenantId, id, request.user.sub, { type: 'component_installed', to: `${b.component_name} S/N ${b.serial_number.toUpperCase()} @ ${b.position_code.toUpperCase()}`, at });
      return ins.rows[0];
    });
    reply.status(201);
    return { component: out };
  });

  server.post('/:id/components/:componentId/remove', async (request) => {
    const { id, componentId } = z.object({ id: uuid, componentId: uuid }).parse(request.params);
    const b = z.object({ reason: text(500).min(3), status: z.enum(['removed', 'in_repair', 'overhauled', 'retired']).default('removed'), removed_at: day.optional() }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      await asset(trx, tenantId, id, true);
      const c = (await sql<any>`select * from gereji_asset_components where tenant_id = ${tenantId} and asset_id = ${id} and id = ${componentId} for update`.execute(trx)).rows[0];
      if (!c) throw new HttpError(404, 'Component not found');
      if (c.removed_at) throw new HttpError(409, 'Already removed');
      const at = b.removed_at ? `${b.removed_at}T12:00:00Z` : new Date().toISOString();
      if (new Date(at) < new Date(c.installed_at)) throw new HttpError(400, 'It cannot come off before it was fitted');
      const r = await sql<any>`update gereji_asset_components set removed_at = ${at}::timestamptz, status = ${b.status}, removed_reason = ${b.reason}, removed_by = ${request.user.sub}
        where tenant_id = ${tenantId} and id = ${componentId} returning *`.execute(trx);
      await history(trx, tenantId, id, request.user.sub, { type: 'component_removed', from: `${c.component_name} S/N ${c.serial_number} @ ${c.position_code}`, to: b.status, notes: b.reason, at });
      return { component: r.rows[0] };
    });
  });

  // Where has this serial been? (across every asset in the workspace)
  server.get('/components/serial/:serial', async (request) => {
    const { serial } = z.object({ serial: text(80).min(2) }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => ({
      installs: (await sql<any>`select k.*, a.permanent_code, a.name as asset_name from gereji_asset_components k join gereji_assets a on a.id = k.asset_id and a.tenant_id = k.tenant_id
        where k.tenant_id = ${tenantId} and lower(k.serial_number) = lower(${serial}) order by k.installed_at`.execute(trx)).rows,
    }));
  });

  // ── Fuel ───────────────────────────────────────────────────────────
  server.post('/:id/fuel', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ logged_at: z.string().datetime({ offset: true }).optional(), meter_reading: z.number().nonnegative().max(1e9), litres: z.number().positive().max(1e6),
      unit_price: z.number().nonnegative().max(1e7), full_tank: z.boolean().default(true), operating_hours_delta: z.number().nonnegative().max(1e5).optional(),
      load_kw: z.number().nonnegative().max(1e5).optional(), source: z.enum(['receipt', 'card_feed', 'tank_dispense', 'manual']).default('receipt'),
      external_ref: opt(120) }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const a = await asset(trx, tenantId, id, true);
      if (a.status === 'disposed') throw new HttpError(409, 'This asset has been disposed of; its passport is closed');
      const at = b.logged_at ? new Date(b.logged_at) : new Date();
      if (at.getTime() > Date.now() + 5 * 60000) throw new HttpError(400, 'A fill cannot be in the future');
      // Readings must climb with time: no fill may sit between two later/earlier readings out of order.
      const near = (await sql<any>`select
          (select max(meter_reading) from gereji_fuel_logs where tenant_id = ${tenantId} and asset_id = ${id} and logged_at <= ${at.toISOString()}::timestamptz) as before_max,
          (select min(meter_reading) from gereji_fuel_logs where tenant_id = ${tenantId} and asset_id = ${id} and logged_at > ${at.toISOString()}::timestamptz) as after_min`.execute(trx)).rows[0];
      if (near.before_max != null && b.meter_reading < Number(near.before_max)) throw new HttpError(409, `An earlier fill already reads ${near.before_max}; check the meter reading`);
      if (near.after_min != null && b.meter_reading > Number(near.after_min)) throw new HttpError(409, `A later fill reads ${near.after_min}; check the meter reading or the time`);
      const total = Math.round(b.litres * b.unit_price * 100) / 100;
      const ins = await sql<any>`insert into gereji_fuel_logs (tenant_id, asset_id, logged_at, meter_reading, litres, unit_price, total_cost, currency, full_tank,
          load_kw, operating_hours_delta, source, external_ref, created_by)
        values (${tenantId}, ${id}, ${at.toISOString()}::timestamptz, ${b.meter_reading}, ${b.litres}, ${b.unit_price}, ${total}, ${await tenantCurrency(trx, tenantId)},
          ${b.full_tank}, ${b.load_kw ?? null}, ${b.operating_hours_delta ?? null}, ${b.source}, ${b.external_ref ?? null}, ${request.user.sub}) returning *`.execute(trx);
      if (b.meter_reading > Number(a.current_meter)) {
        await history(trx, tenantId, id, request.user.sub, { type: 'meter_reading', from: a.current_meter, to: b.meter_reading, notes: 'From a fuel fill', at: at.toISOString() });
        await sql`update gereji_assets set current_meter = ${b.meter_reading}, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      }
      return ins.rows[0];
    });
    reply.status(201);
    return { fuel: out };
  });

  // ── Costs ──────────────────────────────────────────────────────────
  server.post('/:id/costs', { preHandler: managers }, async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ cost_date: day, category: z.enum(COST_CATEGORIES), amount: z.number().positive().max(1e15), currency: z.string().length(3).optional(),
      fx_rate: z.number().positive().max(1e6).default(1), notes: opt(1000), source_doc_type: opt(40), source_doc_id: opt(120) }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      await asset(trx, tenantId, id);
      const home = await tenantCurrency(trx, tenantId);
      const currency = (b.currency ?? home).toUpperCase();
      if (currency !== home && b.fx_rate === 1) throw new HttpError(400, `Give the rate to ${home} for a ${currency} cost`);
      const ins = await sql<any>`insert into gereji_asset_costs (tenant_id, asset_id, cost_date, category, amount, currency, fx_rate, excludes_from_tco, source_doc_type, source_doc_id, notes, created_by)
        values (${tenantId}, ${id}, ${b.cost_date}::date, ${b.category}, ${b.amount}, ${currency}, ${currency === home ? 1 : b.fx_rate},
          ${b.category === 'deposit' || b.category === 'loan_principal'}, ${b.source_doc_type ?? null}, ${b.source_doc_id ?? null}, ${b.notes ?? null}, ${request.user.sub}) returning *`.execute(trx);
      return ins.rows[0];
    });
    reply.status(201);
    return { cost: out };
  });

  server.post('/:id/costs/:costId/void', { preHandler: managers }, async (request) => {
    const { id, costId } = z.object({ id: uuid, costId: uuid }).parse(request.params);
    const { reason } = z.object({ reason: text(500).min(3) }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const r = await sql<any>`update gereji_asset_costs set voided_at = now(), voided_by = ${request.user.sub}, void_reason = ${reason}
        where tenant_id = ${tenantId} and asset_id = ${id} and id = ${costId} and voided_at is null returning *`.execute(trx);
      if (!r.rows[0]) throw new HttpError(404, 'Cost not found or already voided');
      return { cost: r.rows[0] };
    });
  });
}
