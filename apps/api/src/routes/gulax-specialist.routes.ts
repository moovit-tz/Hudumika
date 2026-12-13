import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { releaseBlockers, type ReleaseType } from '../lib/anga-release-gate.js';
import { assertCanTransitionCondition, type Condition } from '../lib/anga-stock-condition.js';

/**
 * Specialist workshops (journey G, migration 966), under /v1/gereji:
 *
 *   /field-sync                 offline field work packs. Each op carries the device's own id; the
 *                               first copy to arrive is applied through the normal API route (so
 *                               every rule still applies), every later copy gets the stored result.
 *                               An op that can't apply becomes a conflict a manager resolves.
 *   /assets/:id/load-tests      generator load tests with load %, fuel per hour and per kWh.
 *   /assets/:id/components/:cid/service-history
 *                               one component's job lines (port engine, onboard generator), which
 *                               remain part of the vessel's job cards, so costs aren't doubled.
 *   /anga/component-jobs        ANGA component jobs and release to service (lib/anga-release-gate.ts).
 */

const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const isManager = (r: FastifyRequest) => MANAGE.includes(String(r.user.role));
const isQuality = (r: FastifyRequest) => ['ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'].includes(String(r.user.role));
const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
const r2 = (n: number) => Math.round(n * 100) / 100;

const opSchema = z.object({
  op_id: uuid,
  type: z.enum(['meter_reading', 'part_issue', 'job_line', 'asset_event']),
  captured_at: z.string().datetime({ offset: true }),
  job_card_id: uuid.optional(),
  asset_id: uuid.optional(),
  payload: z.record(z.string(), z.unknown()),
});

export async function gerejiSpecialistRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gereji'));
  server.setErrorHandler((error: any, _req, reply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: error.issues?.[0]?.message ?? 'Validation failed' });
    if (error?.code === '23514') return reply.status(400).send({ error: 'Those readings are not possible (check the load against the rating and the meter readings).' });
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) server.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to process the request.' });
  });

  /** Replays one op through the normal route as the same user. */
  async function apply(request: FastifyRequest, op: z.infer<typeof opSchema>, device: string, override?: Record<string, unknown>) {
    const headers: Record<string, string> = {};
    for (const h of ['authorization', 'cookie', 'x-csrf-token']) { const v = request.headers[h]; if (typeof v === 'string') headers[h] = v; }
    const p = { ...op.payload, ...(override ?? {}) };
    const note = `Captured offline on ${device} at ${op.captured_at}`;
    let method = 'POST' as const, url: string, payload: Record<string, unknown>;
    switch (op.type) {
      case 'meter_reading':
        if (!op.asset_id) throw new HttpError(400, 'A meter reading needs asset_id');
        url = `/v1/gereji/assets/${op.asset_id}/meter`; payload = { reading: p.reading, replacement: p.replacement ?? false, old_meter_final: p.old_meter_final, note: (p.note as string) ?? note }; break;
      case 'part_issue':
        if (!op.job_card_id) throw new HttpError(400, 'A part issue needs job_card_id');
        url = `/v1/gereji/job-cards/${op.job_card_id}/issue-part`; payload = { ...p, request_key: op.op_id, notes: (p.notes as string) ?? note }; break;
      case 'job_line':
        if (!op.job_card_id) throw new HttpError(400, 'A job line needs job_card_id');
        url = `/v1/gereji/job-cards/${op.job_card_id}/lines`; payload = p; break;
      case 'asset_event':
        if (!op.asset_id) throw new HttpError(400, 'An asset event needs asset_id');
        url = `/v1/gereji/assets/${op.asset_id}/events`; payload = { ...p, notes: `${(p.notes as string) ?? ''} (${note})`.trim() }; break;
    }
    const res = await server.inject({ method, url, headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
    let body: unknown = null; try { body = res.json(); } catch { body = res.body; }
    return { status: res.statusCode, body };
  }

  // ── Offline field work ──────────────────────────────────────────────────────
  server.post('/field-sync', async (request) => {
    const b = z.object({ device_id: z.string().trim().min(3).max(120), ops: z.array(opSchema).min(1).max(200) }).parse(request.body);
    const tenantId = T(request);
    const results: { op_id: string; status: string; replayed: boolean; http_status?: number; message?: string }[] = [];
    // In capture order, so a part issued before a reading is applied before it.
    const ops = [...b.ops].sort((x, y) => x.captured_at.localeCompare(y.captured_at));
    for (const op of ops) {
      // Claim the op first: only the request that inserts the row applies it.
      const claimed = await withTenant(tenantId, async trx => (await sql<{ id: string }>`insert into gereji_offline_sync_queue
          (tenant_id, idempotency_key, device_id, entity_type, op_type, job_card_id, asset_id, captured_at, payload, status, submitted_by)
        values (${tenantId}, ${op.op_id}, ${b.device_id}, ${op.type}, ${op.type}, ${op.job_card_id ?? null}, ${op.asset_id ?? null}, ${op.captured_at}::timestamptz,
          ${JSON.stringify(op.payload)}::jsonb, 'queued', ${request.user.sub})
        on conflict (tenant_id, idempotency_key) do nothing returning id`.execute(trx)).rows[0]);
      if (!claimed) {
        const prior = await withTenant(tenantId, async trx => (await sql<any>`select status, http_status, result from gereji_offline_sync_queue where tenant_id = ${tenantId} and idempotency_key = ${op.op_id}`.execute(trx)).rows[0]);
        results.push({ op_id: op.op_id, status: prior?.status ?? 'queued', replayed: true, http_status: prior?.http_status ?? undefined });
        continue;
      }
      // A reading captured before a newer one already on file is history, not a correction.
      if (op.type === 'meter_reading' && op.asset_id) {
        const stale = await withTenant(tenantId, async trx => (await sql<any>`select a.current_meter::float8 as cur, (select max(h.effective_at) from gereji_asset_history h
            where h.tenant_id = a.tenant_id and h.asset_id = a.id and h.event_type in ('meter_reading','meter_replacement')) as last_at
          from gereji_assets a where a.tenant_id = ${tenantId} and a.id = ${op.asset_id}`.execute(trx)).rows[0]);
        if (stale && Number(op.payload.reading) < stale.cur && stale.last_at && new Date(stale.last_at) > new Date(op.captured_at)) {
          await withTenant(tenantId, trx => sql`update gereji_offline_sync_queue set status = 'superseded', http_status = 200, synced_at = now(),
            result = ${JSON.stringify({ message: `A newer reading (${stale.cur}) was already recorded` })}::jsonb where tenant_id = ${tenantId} and id = ${claimed.id}`.execute(trx));
          results.push({ op_id: op.op_id, status: 'superseded', replayed: false, http_status: 200, message: `A newer reading (${stale.cur}) was already recorded` });
          continue;
        }
      }
      let out: { status: number; body: unknown };
      try { out = await apply(request, op, b.device_id); }
      catch (e) { out = { status: (e as HttpError).statusCode ?? 500, body: { error: (e as Error).message } }; }
      const status = out.status < 300 ? 'synced' : out.status === 409 ? 'conflict' : 'rejected';
      const message = typeof out.body === 'object' && out.body ? String((out.body as any).error ?? (out.body as any).message ?? '') || undefined : undefined;
      await withTenant(tenantId, trx => sql`update gereji_offline_sync_queue set status = ${status}, http_status = ${out.status}, synced_at = now(),
        result = ${JSON.stringify(out.body ?? null)}::jsonb where tenant_id = ${tenantId} and id = ${claimed.id}`.execute(trx));
      results.push({ op_id: op.op_id, status, replayed: false, http_status: out.status, message: status === 'synced' ? undefined : message });
    }
    return {
      results,
      summary: Object.fromEntries(['synced', 'superseded', 'conflict', 'rejected'].map(s => [s, results.filter(r => r.status === s && !r.replayed).length])),
      replayed: results.filter(r => r.replayed).length,
    };
  });

  server.get('/field-sync/conflicts', async (request) => {
    const tenantId = T(request);
    return withTenant(tenantId, async trx => ({
      conflicts: (await sql<any>`select q.id, q.idempotency_key as op_id, q.device_id, q.op_type, q.job_card_id, q.asset_id, q.captured_at, q.payload, q.result, q.created_at, u.name as submitted_by_name
        from gereji_offline_sync_queue q left join users u on u.id = q.submitted_by where q.tenant_id = ${tenantId} and q.status = 'conflict' order by q.captured_at`.execute(trx)).rows,
    }));
  });

  server.post('/field-sync/:id/resolve', async (request) => {
    if (!isManager(request)) throw new HttpError(403, 'Resolving a sync conflict needs a manager');
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ action: z.enum(['discard', 'retry']), note: z.string().trim().min(3).max(1000), override: z.record(z.string(), z.unknown()).optional() }).parse(request.body);
    const tenantId = T(request);
    const row = await withTenant(tenantId, async trx => (await sql<any>`select * from gereji_offline_sync_queue where tenant_id = ${tenantId} and id = ${id} for update`.execute(trx)).rows[0]);
    if (!row) throw new HttpError(404, 'Sync item not found');
    if (row.status !== 'conflict') throw new HttpError(409, `This item is ${row.status}, not in conflict`);
    if (b.action === 'discard') {
      await withTenant(tenantId, trx => sql`update gereji_offline_sync_queue set status = 'discarded', resolved_by = ${request.user.sub}, resolved_at = now(), resolution = ${b.note}
        where tenant_id = ${tenantId} and id = ${id} and status = 'conflict'`.execute(trx));
      return { status: 'discarded' };
    }
    const op = { op_id: row.idempotency_key, type: row.op_type, captured_at: new Date(row.captured_at).toISOString(), job_card_id: row.job_card_id ?? undefined, asset_id: row.asset_id ?? undefined,
      payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload } as z.infer<typeof opSchema>;
    const out = await apply(request, op, row.device_id, b.override);
    const status = out.status < 300 ? 'synced' : 'conflict';
    await withTenant(tenantId, trx => sql`update gereji_offline_sync_queue set status = ${status}, http_status = ${out.status}, result = ${JSON.stringify(out.body ?? null)}::jsonb,
      resolved_by = ${status === 'synced' ? request.user.sub : null}, resolved_at = ${status === 'synced' ? new Date().toISOString() : null}::timestamptz,
      resolution = ${status === 'synced' ? b.note : null} where tenant_id = ${tenantId} and id = ${id}`.execute(trx));
    return { status, http_status: out.status, result: out.body };
  });

  // ── Generator load tests ────────────────────────────────────────────────────
  server.post('/assets/:id/load-tests', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ tested_at: z.string().datetime({ offset: true }), rated_kw: z.number().positive().max(1e5), load_kw: z.number().min(0).max(1.2e5),
      duration_minutes: z.number().positive().max(10080), fuel_litres: z.number().min(0).max(1e6).optional(), voltage_v: z.number().positive().max(1e5).optional(),
      frequency_hz: z.number().positive().max(1000).optional(), meter_start: z.number().min(0).optional(), meter_end: z.number().min(0).optional(),
      meter_source: z.enum(['controller', 'hour_meter', 'telemetry', 'manual']).default('controller'), result: z.enum(['pass', 'fail']),
      job_card_id: uuid.optional(), notes: z.string().trim().max(2000).optional() }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const a = (await sql<any>`select id, asset_class from gereji_assets where tenant_id = ${tenantId} and id = ${id}`.execute(trx)).rows[0];
      if (!a) throw new HttpError(404, 'Asset not found');
      if (a.asset_class !== 'generator') throw new HttpError(409, 'Load tests are recorded on generators');
      return (await sql<any>`insert into gereji_load_tests (tenant_id, asset_id, job_card_id, tested_at, rated_kw, load_kw, duration_minutes, fuel_litres, voltage_v, frequency_hz,
          meter_start, meter_end, meter_source, result, notes, tested_by)
        values (${tenantId}, ${id}, ${b.job_card_id ?? null}, ${b.tested_at}::timestamptz, ${b.rated_kw}, ${b.load_kw}, ${b.duration_minutes}, ${b.fuel_litres ?? null},
          ${b.voltage_v ?? null}, ${b.frequency_hz ?? null}, ${b.meter_start ?? null}, ${b.meter_end ?? null}, ${b.meter_source}, ${b.result}, ${b.notes ?? null}, ${request.user.sub}) returning id`.execute(trx)).rows[0];
    });
    reply.status(201);
    return { id: out.id };
  });

  /**
   * Each test with its operating context: load %, litres per hour, and litres per kWh produced.
   * Efficiency is only compared between tests at a similar load (within 10 points of rating),
   * because a lightly loaded generator always burns more per kWh.
   */
  server.get('/assets/:id/load-tests', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const rows = (await sql<any>`select t.*, t.rated_kw::float8 as rated_kw, t.load_kw::float8 as load_kw, t.duration_minutes::float8 as duration_minutes,
          t.fuel_litres::float8 as fuel_litres, t.meter_start::float8 as meter_start, t.meter_end::float8 as meter_end, u.name as tested_by_name
        from gereji_load_tests t left join users u on u.id = t.tested_by where t.tenant_id = ${tenantId} and t.asset_id = ${id} order by t.tested_at`.execute(trx)).rows;
      const tests = rows.map((t: any) => {
        const hours = t.duration_minutes / 60;
        const kwh = t.load_kw * hours;
        return { ...t, load_pct: r2((t.load_kw / t.rated_kw) * 100), energy_kwh: r2(kwh),
          litres_per_hour: t.fuel_litres != null ? r2(t.fuel_litres / hours) : null,
          litres_per_kwh: t.fuel_litres != null && kwh > 0 ? Math.round((t.fuel_litres / kwh) * 1000) / 1000 : null,
          meter_hours: t.meter_start != null && t.meter_end != null ? r2(t.meter_end - t.meter_start) : null };
      });
      const comparisons: { from: string; to: string; load_pct: [number, number]; litres_per_kwh: [number, number]; change_pct: number }[] = [];
      for (let i = 1; i < tests.length; i++) {
        const prev = [...tests.slice(0, i)].reverse().find((p: any) => p.litres_per_kwh != null && Math.abs(p.load_pct - tests[i].load_pct) <= 10);
        if (prev && tests[i].litres_per_kwh != null) comparisons.push({ from: prev.id, to: tests[i].id, load_pct: [prev.load_pct, tests[i].load_pct],
          litres_per_kwh: [prev.litres_per_kwh, tests[i].litres_per_kwh], change_pct: r2(((tests[i].litres_per_kwh - prev.litres_per_kwh) / prev.litres_per_kwh) * 100) });
      }
      return { tests, comparisons };
    });
  });

  // ── One component's own service history ─────────────────────────────────────
  server.get('/assets/:id/components/:cid/service-history', async (request) => {
    const { id, cid } = z.object({ id: uuid, cid: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const c = (await sql<any>`select c.*, c.hours_since_new::float8 as hours_since_new from gereji_asset_components c where c.tenant_id = ${tenantId} and c.id = ${cid} and c.asset_id = ${id}`.execute(trx)).rows[0];
      if (!c) throw new HttpError(404, 'Component not found on this asset');
      const lines = (await sql<any>`select l.id, l.description, l.kind, l.quantity::float8 as quantity, l.rate::float8 as rate, l.billable, l.invoice_id, l.work_date, m.charge_to,
          m.position_code, w.reference as job_reference, j.id as job_card_id
        from gereji_job_line_meta m join finance_industry_work_lines l on l.id = m.work_line_id and l.tenant_id = m.tenant_id
        join finance_industry_work w on w.id = l.work_id and w.tenant_id = l.tenant_id join finance_job_cards j on j.work_id = w.id and j.tenant_id = w.tenant_id
        where m.tenant_id = ${tenantId} and m.component_id = ${cid} order by l.work_date, l.created_at`.execute(trx)).rows;
      const charged = r2(lines.filter((l: any) => l.charge_to === 'customer').reduce((s: number, l: any) => s + l.quantity * l.rate, 0));
      return { component: c, lines, totals: { lines: lines.length, charged_to_customer: charged,
        not_charged: r2(lines.filter((l: any) => l.charge_to !== 'customer').reduce((s: number, l: any) => s + l.quantity * l.rate, 0)) },
        note: 'These lines are part of the vessel\'s or vehicle\'s own job cards; their cost is counted once, in the asset\'s lifetime cost.' };
    });
  });

  // ── ANGA component jobs and release to service ──────────────────────────────
  server.post('/anga/certifying-staff', { preHandler: requireEntitlement('gereji.anga') }, async (request, reply) => {
    if (!isQuality(request)) throw new HttpError(403, 'Granting certifying authorisation needs quality sign-off');
    const b = z.object({ user_id: uuid, authorisation_ref: z.string().trim().min(3).max(80), release_types: z.array(z.enum(['EASA_FORM_1', 'FAA_8130_3', 'UK_CAA_FORM_1', 'TCCA_FORM_ONE', 'CASA_FORM_1', 'ANAC_F100'])).min(1),
      ata_chapters: z.array(z.string().regex(/^\d{2}$/)).default([]), valid_from: day, valid_to: day }).parse(request.body);
    if (b.user_id === request.user.sub) throw new HttpError(403, 'You cannot grant certifying authorisation to yourself');
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const u = (await sql<any>`select id from users where tenant_id = ${tenantId} and id = ${b.user_id}`.execute(trx)).rows[0];
      if (!u) throw new HttpError(404, 'User not found in this workspace');
      return (await sql<any>`insert into gereji_anga_certifying_staff (tenant_id, user_id, authorisation_ref, release_types, ata_chapters, valid_from, valid_to, granted_by)
        values (${tenantId}, ${b.user_id}, ${b.authorisation_ref}, ${b.release_types}::text[], ${b.ata_chapters}::text[], ${b.valid_from}::date, ${b.valid_to}::date, ${request.user.sub}) returning *`.execute(trx)).rows[0];
    });
    reply.status(201);
    return { authorisation: out };
  });

  server.get('/anga/certifying-staff', { preHandler: requireEntitlement('gereji.anga') }, async (request) => {
    const tenantId = T(request);
    return withTenant(tenantId, async trx => ({
      staff: (await sql<any>`select c.id, c.user_id, u.name, c.authorisation_ref, c.release_types, c.ata_chapters, c.valid_from::text as valid_from, c.valid_to::text as valid_to, c.revoked_at
        from gereji_anga_certifying_staff c join users u on u.id = c.user_id where c.tenant_id = ${tenantId} order by u.name`.execute(trx)).rows,
      // Everyone who could be granted it (the picker on the screen).
      users: (await sql<any>`select id, name from users where tenant_id = ${tenantId} and role not in ('CUSTOMER','ORG','GUEST') order by name`.execute(trx)).rows,
    }));
  });

  server.get('/anga/component-jobs', { preHandler: requireEntitlement('gereji.anga') }, async (request) => {
    const tenantId = T(request);
    return withTenant(tenantId, async trx => ({
      jobs: (await sql<any>`select j.id, j.job_number, j.work_type, j.work_scope, j.status, j.created_at, s.serial, s.condition, p.pn, p.description as part_description,
          (select count(*)::int from gereji_anga_job_findings f where f.job_id = j.id and f.status = 'open') as open_findings
        from gereji_anga_component_jobs j join gereji_anga_stock_units s on s.id = j.stock_unit_id join gereji_anga_parts p on p.id = s.part_id
        where j.tenant_id = ${tenantId} order by j.created_at desc limit 300`.execute(trx)).rows,
      units: (await sql<any>`select s.id, s.serial, s.condition, p.pn, p.description from gereji_anga_stock_units s join gereji_anga_parts p on p.id = s.part_id
        where s.tenant_id = ${tenantId} and s.condition <> 'SCRAP' and s.availability not in ('SOLD','SCRAPPED') order by p.pn limit 500`.execute(trx)).rows,
    }));
  });

  server.post('/anga/component-jobs', { preHandler: requireEntitlement('gereji.anga') }, async (request, reply) => {
    const b = z.object({ stock_unit_id: uuid, work_type: z.enum(['inspection', 'test', 'repair', 'overhaul', 'modification']), work_scope: z.string().trim().min(5).max(4000) }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const u = (await sql<any>`select id, availability from gereji_anga_stock_units where tenant_id = ${tenantId} and id = ${b.stock_unit_id}`.execute(trx)).rows[0];
      if (!u) throw new HttpError(404, 'Stock unit not found');
      const open = (await sql<any>`select job_number from gereji_anga_component_jobs where tenant_id = ${tenantId} and stock_unit_id = ${b.stock_unit_id} and status in ('open','work_complete')`.execute(trx)).rows[0];
      if (open) throw new HttpError(409, `This unit already has an open job (${open.job_number})`);
      await sql`select pg_advisory_xact_lock(hashtext(${'anga_cj:' + tenantId}))`.execute(trx);
      const n = (await sql<{ n: number }>`select coalesce(max(substring(job_number from ${4}::int)::int), 0) + 1 as n from gereji_anga_component_jobs where tenant_id = ${tenantId} and job_number ~ '^CJ-[0-9]+$'`.execute(trx)).rows[0].n;
      return (await sql<any>`insert into gereji_anga_component_jobs (tenant_id, job_number, stock_unit_id, work_type, work_scope, opened_by)
        values (${tenantId}, ${`CJ-${String(n).padStart(5, '0')}`}, ${b.stock_unit_id}, ${b.work_type}, ${b.work_scope}, ${request.user.sub}) returning *`.execute(trx)).rows[0];
    });
    reply.status(201);
    return { job: out };
  });

  server.get('/anga/component-jobs/:id', { preHandler: requireEntitlement('gereji.anga') }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const job = (await sql<any>`select j.*, s.serial, s.condition, p.pn, p.description as part_description, p.ata_chapter from gereji_anga_component_jobs j
        join gereji_anga_stock_units s on s.id = j.stock_unit_id join gereji_anga_parts p on p.id = s.part_id where j.tenant_id = ${tenantId} and j.id = ${id}`.execute(trx)).rows[0];
      if (!job) throw new HttpError(404, 'Component job not found');
      const findings = (await sql<any>`select * from gereji_anga_job_findings where tenant_id = ${tenantId} and job_id = ${id} order by created_at`.execute(trx)).rows;
      const attempts = (await sql<any>`select a.*, u.name as attempted_by_name from gereji_anga_release_attempts a left join users u on u.id = a.attempted_by
        where a.tenant_id = ${tenantId} and a.job_id = ${id} order by a.created_at`.execute(trx)).rows;
      return { job, findings, release_attempts: attempts };
    });
  });

  /** Correct the work order while the job is open. */
  server.patch('/anga/component-jobs/:id', { preHandler: requireEntitlement('gereji.anga') }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ work_type: z.enum(['inspection', 'test', 'repair', 'overhaul', 'modification']).optional(), work_scope: z.string().trim().min(5).max(4000).optional() }).parse(request.body ?? {});
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const j = (await sql<any>`select status from gereji_anga_component_jobs where tenant_id = ${tenantId} and id = ${id} for update`.execute(trx)).rows[0];
      if (!j) throw new HttpError(404, 'Component job not found');
      if (j.status !== 'open') throw new HttpError(409, 'Only an open job can be changed');
      const sets = Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => sql`${sql.ref(k)} = ${v}`);
      if (sets.length) await sql`update gereji_anga_component_jobs set ${sql.join(sets)}, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return { job: (await sql<any>`select * from gereji_anga_component_jobs where tenant_id = ${tenantId} and id = ${id}`.execute(trx)).rows[0] };
    });
  });

  /** Remove a job opened by mistake. Once anything is recorded against it (a finding, a release attempt) it is kept. */
  server.delete('/anga/component-jobs/:id', { preHandler: requireEntitlement('gereji.anga') }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const j = (await sql<any>`select status from gereji_anga_component_jobs where tenant_id = ${tenantId} and id = ${id} for update`.execute(trx)).rows[0];
      if (!j) throw new HttpError(404, 'Component job not found');
      if (j.status !== 'open') throw new HttpError(409, 'Only an open job can be removed');
      const used = await sql`select 1 from gereji_anga_job_findings where tenant_id = ${tenantId} and job_id = ${id}
        union all select 1 from gereji_anga_release_attempts where tenant_id = ${tenantId} and job_id = ${id} limit 1`.execute(trx);
      if (used.rows.length) throw new HttpError(409, 'Findings or release attempts are recorded on this job, so it is kept');
      await sql`delete from gereji_anga_component_jobs where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return { deleted: true };
    });
  });

  server.post('/anga/component-jobs/:id/findings', { preHandler: requireEntitlement('gereji.anga') }, async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ description: z.string().trim().min(3).max(2000) }).parse(request.body);
    const tenantId = T(request);
    const out = await withTenant(tenantId, async trx => {
      const j = (await sql<any>`select status from gereji_anga_component_jobs where tenant_id = ${tenantId} and id = ${id} for update`.execute(trx)).rows[0];
      if (!j) throw new HttpError(404, 'Component job not found');
      if (j.status === 'released') throw new HttpError(409, 'This job has been released');
      // A new finding re-opens a job that was marked complete.
      if (j.status === 'work_complete') await sql`update gereji_anga_component_jobs set status = 'open', updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return (await sql<any>`insert into gereji_anga_job_findings (tenant_id, job_id, description, raised_by) values (${tenantId}, ${id}, ${b.description}, ${request.user.sub}) returning *`.execute(trx)).rows[0];
    });
    reply.status(201);
    return { finding: out };
  });

  server.post('/anga/component-jobs/:id/findings/:fid/rectify', { preHandler: requireEntitlement('gereji.anga') }, async (request) => {
    const { id, fid } = z.object({ id: uuid, fid: uuid }).parse(request.params);
    const b = z.object({ rectification: z.string().trim().min(5).max(2000) }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const f = (await sql<any>`update gereji_anga_job_findings set status = 'rectified', rectification = ${b.rectification}, closed_by = ${request.user.sub}, closed_at = now()
        where tenant_id = ${tenantId} and job_id = ${id} and id = ${fid} and status = 'open' returning *`.execute(trx)).rows[0];
      if (!f) throw new HttpError(409, 'Finding not found or not open');
      return { finding: f };
    });
  });

  // The technician records the work as done; that person is the one who can't then release it.
  server.post('/anga/component-jobs/:id/complete', { preHandler: requireEntitlement('gereji.anga') }, async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const j = (await sql<any>`update gereji_anga_component_jobs set status = 'work_complete', performed_by = ${request.user.sub}, work_completed_at = now(), updated_at = now()
        where tenant_id = ${tenantId} and id = ${id} and status = 'open' returning id, status`.execute(trx)).rows[0];
      if (!j) throw new HttpError(409, 'Only an open job can be marked complete');
      return { job: j };
    });
  });

  /** Release to service. Every attempt, blocked or not, is kept with its reasons. */
  server.post('/anga/component-jobs/:id/release', { preHandler: requireEntitlement('gereji.anga') }, async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({ release_type: z.enum(['EASA_FORM_1', 'FAA_8130_3', 'UK_CAA_FORM_1', 'TCCA_FORM_ONE', 'CASA_FORM_1', 'ANAC_F100']),
      form_number: z.string().trim().min(2).max(60), remarks: z.string().trim().max(2000).optional() }).parse(request.body);
    const tenantId = T(request);
    const today = new Date().toISOString().slice(0, 10);
    const out = await withTenant(tenantId, async trx => {
      const job = (await sql<any>`select j.*, s.condition, s.id as unit_id, p.ata_chapter, p.prohibited from gereji_anga_component_jobs j
        join gereji_anga_stock_units s on s.id = j.stock_unit_id and s.tenant_id = j.tenant_id join gereji_anga_parts p on p.id = s.part_id and p.tenant_id = s.tenant_id
        where j.tenant_id = ${tenantId} and j.id = ${id} for update of j`.execute(trx)).rows[0];
      if (!job) throw new HttpError(404, 'Component job not found');
      const openFindings = Number((await sql<any>`select count(*)::int n from gereji_anga_job_findings where tenant_id = ${tenantId} and job_id = ${id} and status = 'open'`.execute(trx)).rows[0].n);
      const auths = (await sql<any>`select authorisation_ref, release_types, ata_chapters, valid_from::text as valid_from, valid_to::text as valid_to, revoked_at
        from gereji_anga_certifying_staff where tenant_id = ${tenantId} and user_id = ${request.user.sub}`.execute(trx)).rows;
      const gate = releaseBlockers({ job: { status: job.status, work_type: job.work_type, performed_by: job.performed_by }, openFindings, signerId: request.user.sub,
        releaseType: b.release_type as ReleaseType, releaseDate: today, part: { ata_chapter: job.ata_chapter, prohibited: job.prohibited }, unitCondition: job.condition, authorisations: auths });
      // Condition codes after release: overhaul → OH, repair/modification → RP, inspection/test → IN (lib/anga-stock-condition.ts decides what's legal).
      const target: Condition = job.work_type === 'overhaul' ? 'OH' : job.work_type === 'repair' || job.work_type === 'modification' ? 'RP' : 'IN';
      if (gate.ok) { try { assertCanTransitionCondition(job.condition as Condition, target); } catch (e) { gate.ok = false; gate.reasons.push((e as Error).message); } }
      if (!gate.ok) {
        await sql`insert into gereji_anga_release_attempts (tenant_id, job_id, attempted_by, release_type, outcome, reasons)
          values (${tenantId}, ${id}, ${request.user.sub}, ${b.release_type}, 'blocked', ${JSON.stringify(gate.reasons)}::jsonb)`.execute(trx);
        return { released: false, reasons: gate.reasons };
      }
      const cert = (await sql<any>`insert into gereji_anga_certificates (tenant_id, stock_unit_id, type, issuing_org_approval_ref, form_number, issue_date, tag_date)
        values (${tenantId}, ${job.unit_id}, ${b.release_type}, ${gate.authorisation_ref}, ${b.form_number}, ${today}::date, ${today}::date) returning id`.execute(trx)).rows[0];
      await sql`update gereji_anga_stock_units set condition = ${target}, last_shop_visit_at = now(), updated_at = now() where tenant_id = ${tenantId} and id = ${job.unit_id}`.execute(trx);
      await sql`update gereji_anga_component_jobs set status = 'released', updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      await sql`insert into gereji_anga_release_attempts (tenant_id, job_id, attempted_by, release_type, outcome, reasons, authorisation_ref, certificate_id)
        values (${tenantId}, ${id}, ${request.user.sub}, ${b.release_type}, 'released', '[]'::jsonb, ${gate.authorisation_ref}, ${cert.id})`.execute(trx);
      await sql`insert into gereji_anga_audit_events (tenant_id, actor_id, entity_type, entity_id, action, before, after, reason)
        values (${tenantId}, ${request.user.sub}, 'stock_unit', ${job.unit_id}, 'release_to_service', ${JSON.stringify({ condition: job.condition })}::jsonb,
          ${JSON.stringify({ condition: target, certificate: b.form_number, release_type: b.release_type })}::jsonb, ${b.remarks ?? null})`.execute(trx);
      return { released: true, condition: target, certificate_id: cert.id, authorisation_ref: gate.authorisation_ref };
    });
    // A refusal is a normal, recorded outcome: 409 with every reason.
    if (!out.released) reply.status(409);
    return out;
  });
}
