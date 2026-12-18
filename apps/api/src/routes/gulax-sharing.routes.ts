import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql, type Transaction } from 'kysely';
import { dbPlatform, withTenant, type Database } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';

/**
 * Authorised sharing, contractor access and audit exports (journey K, migration 967).
 *
 * Staff, /v1/gulax/sharing (managers issue, revoke and export):
 *   links            a private, expiring link to one asset passport (read-only) or one job card
 *                    (for an outside contractor). Only the token's hash is stored.
 *   audit-export     a CSV of an append-only record (passport history, recall actions, hire
 *                    events, link access) with its SHA-256; every export is itself recorded.
 *
 * Public, /v1/gulax-share/:token (no login; the link is the key and the limit):
 *   passport         identity, components, meter, work history. Ownership privacy: anything
 *                    before the current owner took over has its people redacted (owners,
 *                    holders, notes), staff are never named, and costs appear only if the sharer
 *                    allowed it, and never from before the current owner.
 *   contractor_job   the vehicle and the work asked for, never the customer; the contractor can
 *                    file a report and their charge, which lands as an unapproved sublet line.
 *   job_report       for the customer (migration 1010): the job card's report, read-only — vehicle,
 *                    complaint, diagnosis, check-in, each step's checks with when they were done, the
 *                    proof list and step notes. Prices only if the sharer allowed it. Staff never named.
 */

type Trx = Transaction<Database>;
const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const isManager = (r: FastifyRequest) => MANAGE.includes(String(r.user.role));
const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

function send(reply: FastifyReply, e: unknown) {
  if (e instanceof HttpError) return reply.status(e.statusCode).send({ error: e.message });
  if ((e as any)?.name === 'ZodError') return reply.status(400).send({ error: (e as any).issues?.[0]?.message ?? 'Invalid request' });
  throw e;
}
const csvCell = (v: unknown) => { const s = v == null ? '' : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
const toCsv = (cols: string[], rows: Record<string, unknown>[]) => [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\r\n') + '\r\n';

// ── Staff side ────────────────────────────────────────────────────────────────

export async function gulaxSharingRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));

  server.get('/links', async (request, reply) => {
    try {
      const q = z.object({ kind: z.enum(['passport', 'contractor_job', 'job_report']).optional(), target_id: uuid.optional() }).parse(request.query);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => ({
        links: (await sql<any>`select l.id, l.kind, l.target_id, l.recipient, l.purpose, l.include_costs, l.include_prior_owners, l.expires_at, l.revoked_at, l.last_used_at, l.created_at,
            u.name as created_by_name, (select count(*)::int from gulax_share_link_access x where x.link_id = l.id) as uses
          from gulax_share_links l left join users u on u.id = l.created_by
          where l.tenant_id = ${tenantId} and (${q.kind ?? null}::text is null or l.kind = ${q.kind ?? null}) and (${q.target_id ?? null}::uuid is null or l.target_id = ${q.target_id ?? null}::uuid)
          order by l.created_at desc limit 200`.execute(trx)).rows,
      }));
    } catch (e) { return send(reply, e); }
  });

  server.post('/links', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Sharing outside the workshop needs a manager');
      const b = z.object({ kind: z.enum(['passport', 'contractor_job', 'job_report']), target_id: uuid, recipient: z.string().trim().min(2).max(200), purpose: z.string().trim().min(3).max(500),
        days: z.number().int().min(1).max(90).default(14), include_costs: z.boolean().default(false), include_prior_owners: z.boolean().default(false) }).parse(request.body);
      if (b.kind === 'contractor_job' && (b.include_costs || b.include_prior_owners)) throw new HttpError(400, 'A contractor link never carries costs or owner history');
      if (b.kind === 'job_report' && b.include_prior_owners) throw new HttpError(400, 'A job report has no owner history to share');
      const tenantId = T(request);
      const out = await withTenant(tenantId, async trx => {
        const found = b.kind === 'passport'
          ? (await sql<any>`select id from gulax_assets where tenant_id = ${tenantId} and id = ${b.target_id}`.execute(trx)).rows[0]
          : (await sql<any>`select j.id, j.status from finance_job_cards j where j.tenant_id = ${tenantId} and j.id = ${b.target_id}`.execute(trx)).rows[0];
        if (!found) throw new HttpError(404, b.kind === 'passport' ? 'Asset not found' : 'Job card not found');
        if (b.kind === 'contractor_job' && ['delivered', 'cancelled'].includes(found.status)) throw new HttpError(409, 'That job card is closed');
        const token = randomBytes(24).toString('base64url');
        const link = (await sql<any>`insert into gulax_share_links (tenant_id, kind, target_id, token_hash, recipient, purpose, include_costs, include_prior_owners, expires_at, created_by)
          values (${tenantId}, ${b.kind}, ${b.target_id}, ${hashToken(token)}, ${b.recipient}, ${b.purpose}, ${b.include_costs}, ${b.include_prior_owners},
            now() + make_interval(days => ${b.days}), ${request.user.sub}) returning id, expires_at`.execute(trx)).rows[0];
        return { ...link, token, path: `/shared/${token}` };
      });
      reply.status(201);
      return out;
    } catch (e) { return send(reply, e); }
  });

  server.post('/links/:id/revoke', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Withdrawing a link needs a manager');
      const { id } = z.object({ id: uuid }).parse(request.params);
      const tenantId = T(request);
      const r = await withTenant(tenantId, async trx => (await sql<any>`update gulax_share_links set revoked_at = now(), revoked_by = ${request.user.sub}
        where tenant_id = ${tenantId} and id = ${id} and revoked_at is null returning id`.execute(trx)).rows[0]);
      if (!r) throw new HttpError(404, 'Link not found or already withdrawn');
      return { revoked: true };
    } catch (e) { return send(reply, e); }
  });

  server.get('/links/:id/access', async (request, reply) => {
    try {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const tenantId = T(request);
      return await withTenant(tenantId, async trx => ({
        access: (await sql<any>`select action, detail, created_at from gulax_share_link_access where tenant_id = ${tenantId} and link_id = ${id} order by created_at`.execute(trx)).rows,
      }));
    } catch (e) { return send(reply, e); }
  });

  /** CSV of an append-only record, with its SHA-256 in a header; the export itself is recorded. */
  server.get('/audit-export', async (request, reply) => {
    try {
      if (!isManager(request)) throw new HttpError(403, 'Audit exports need a manager');
      const q = z.object({ kind: z.enum(['asset_history', 'recall', 'hire', 'share_access']), id: uuid }).parse(request.query);
      const tenantId = T(request);
      const { csv, rows } = await withTenant(tenantId, async trx => {
        let cols: string[]; let data: Record<string, unknown>[];
        if (q.kind === 'asset_history') {
          data = (await sql<any>`select h.effective_at, h.event_type, h.from_value, h.to_value, h.actor_name, h.notes, h.evidence_ref, h.created_at
            from gulax_asset_history h where h.tenant_id = ${tenantId} and h.asset_id = ${q.id} order by h.effective_at, h.created_at`.execute(trx)).rows;
          cols = ['effective_at', 'event_type', 'from_value', 'to_value', 'actor_name', 'notes', 'evidence_ref', 'created_at'];
        } else if (q.kind === 'recall') {
          data = (await sql<any>`select a.created_at, a.kind, a.target_type, a.target_id, a.qty, a.detail, u.name as actor from gulax_recall_actions a left join users u on u.id = a.actor_id
            where a.tenant_id = ${tenantId} and a.recall_id = ${q.id} order by a.created_at`.execute(trx)).rows;
          cols = ['created_at', 'kind', 'target_type', 'target_id', 'qty', 'detail', 'actor'];
        } else if (q.kind === 'hire') {
          data = (await sql<any>`select e.created_at, e.kind, e.amount, e.journal_id, e.detail, u.name as actor from gulax_hire_events e left join users u on u.id = e.actor_id
            where e.tenant_id = ${tenantId} and e.contract_id = ${q.id} order by e.created_at`.execute(trx)).rows;
          cols = ['created_at', 'kind', 'amount', 'journal_id', 'detail', 'actor'];
        } else {
          data = (await sql<any>`select created_at, action, detail from gulax_share_link_access where tenant_id = ${tenantId} and link_id = ${q.id} order by created_at`.execute(trx)).rows;
          cols = ['created_at', 'action', 'detail'];
        }
        if (data.length === 0) throw new HttpError(404, 'Nothing to export (not found, or no records yet)');
        const body = toCsv(cols, data);
        const sha = createHash('sha256').update(body).digest('hex');
        await sql`insert into gulax_audit_exports (tenant_id, kind, target_id, row_count, sha256, exported_by) values (${tenantId}, ${q.kind}, ${q.id}, ${data.length}, ${sha}, ${request.user.sub})`.execute(trx);
        return { csv: body, rows: data.length, sha };
      });
      const sha = createHash('sha256').update(csv).digest('hex');
      reply.header('content-type', 'text/csv; charset=utf-8');
      reply.header('content-disposition', `attachment; filename="${q.kind}-${q.id}.csv"`);
      reply.header('x-content-sha256', sha);
      reply.header('x-row-count', String(rows));
      return csv;
    } catch (e) { return send(reply, e); }
  });
}

// ── Public side ───────────────────────────────────────────────────────────────

async function linkFor(token: string) {
  // The one cross-tenant read: which workspace a token belongs to, by its hash.
  const l = await dbPlatform.selectFrom('gulax_share_links' as any).selectAll().where('token_hash', '=', hashToken(token)).executeTakeFirst() as any;
  if (!l) throw new HttpError(404, 'This link is not valid.');
  if (l.revoked_at) throw new HttpError(410, 'This link was withdrawn by the workshop.');
  if (new Date(l.expires_at).getTime() <= Date.now()) throw new HttpError(410, 'This link has expired. Ask the workshop for a new one.');
  return l as { id: string; tenant_id: string; kind: 'passport' | 'contractor_job' | 'job_report'; target_id: string; recipient: string; purpose: string; include_costs: boolean; include_prior_owners: boolean; expires_at: Date };
}
async function logUse(trx: Trx, l: { id: string; tenant_id: string }, action: string, detail: Record<string, unknown> = {}) {
  await sql`insert into gulax_share_link_access (tenant_id, link_id, action, detail) values (${l.tenant_id}, ${l.id}, ${action}, ${JSON.stringify(detail)}::jsonb)`.execute(trx);
  await sql`update gulax_share_links set last_used_at = now() where tenant_id = ${l.tenant_id} and id = ${l.id}`.execute(trx);
}

const LINE_TYPE: Record<string, string> = { time: 'labour', material: 'part', service: 'sublet', expense: 'other', milestone: 'other' };
const asObj = (v: unknown) => { if (v && typeof v === 'object') return v as Record<string, unknown>; try { return v ? JSON.parse(String(v)) : null; } catch { return null; } };

/** What the inspection sheet recorded. Its free-text notes are the workshop's own and stay out. */
const SHEET_KEYS = ['points', 'grid', 'readings', 'interior', 'underhood', 'underVehicle', 'tires', 'brakes'] as const;

/** A job card's report as its customer may see it: no staff names, prices only if allowed. */
export async function sharedJobReport(trx: Trx, l: { tenant_id: string; target_id: string; include_costs: boolean }) {
  const j = (await sql<any>`select j.id, w.reference, w.currency, j.status, j.priority, j.reported_fault, j.diagnosis, j.mileage_in, j.mileage_out, j.fuel_level,
      j.checkin_items, j.inspection, j.scratch_map, j.created_at, j.updated_at, j.work_id,
      v.registration, v.make, v.model, v.year, v.industry_key, c.name as customer_name
    from finance_job_cards j join finance_industry_work w on w.id = j.work_id and w.tenant_id = j.tenant_id
    left join finance_vehicle_records v on v.id = j.vehicle_id and v.tenant_id = j.tenant_id
    left join customers c on c.id = w.customer_id and c.tenant_id = w.tenant_id
    where j.tenant_id = ${l.tenant_id} and j.id = ${l.target_id}`.execute(trx)).rows[0];
  if (!j) throw new HttpError(410, 'This job is no longer available.');
  const lines = (await sql<any>`select id, kind, description, quantity, rate from finance_industry_work_lines
    where tenant_id = ${l.tenant_id} and work_id = ${j.work_id} order by created_at`.execute(trx)).rows;
  const inspection = asObj(j.inspection) ?? {};
  const workflow = (inspection.workflow && typeof inspection.workflow === 'object') ? inspection.workflow as Record<string, any> : {};
  const items = lines.map((x: any) => {
    const quantity = Number(x.quantity); const unit = Number(x.rate);
    return { id: x.id, type: LINE_TYPE[x.kind] ?? 'other', description: x.description, quantity, ...(l.include_costs ? { unit_price: unit, total: quantity * unit } : {}) };
  });
  return {
    // job_id lets the web app find this job's proof files for the link (it lists only these files).
    job_id: j.id, reference: j.reference, status: j.status, priority: j.priority, opened_at: j.created_at, updated_at: j.updated_at,
    vehicle: { registration: j.registration, make: j.make, model: j.model, year: j.year, industry: j.industry_key ?? 'cars' }, customer_name: j.customer_name,
    reported_fault: j.reported_fault, diagnosis: j.diagnosis, mileage_in: j.mileage_in, mileage_out: j.mileage_out, fuel_level: j.fuel_level,
    checkin_items: asObj(j.checkin_items), scratch_map: typeof j.scratch_map === 'string' ? j.scratch_map : null,
    // Step ticks, step notes and the proof list; who ticked is never stored, so no staff are named.
    workflow: { kind: workflow.kind, place: workflow.place, checks: workflow.checks ?? {}, parts_on_order: workflow.parts_on_order ?? null, notes: workflow.notes ?? [], evidence: workflow.evidence ?? [], proof_required: workflow.proof_required ?? {} },
    inspection: Object.fromEntries(SHEET_KEYS.filter(k => inspection[k] !== undefined).map(k => [k, inspection[k]])),
    items,
    ...(l.include_costs ? { currency: j.currency, total: items.reduce((s: number, i: any) => s + (i.total ?? 0), 0) } : {}),
    costs_shown: l.include_costs,
  };
}

/** The passport as an outsider may see it (see the file comment for the privacy rules). */
export async function sharedPassport(trx: Trx, l: { tenant_id: string; target_id: string; include_costs: boolean; include_prior_owners: boolean }) {
  const t = l.tenant_id;
  const a = (await sql<any>`select a.id, a.permanent_code, a.asset_class, a.name, a.registration_or_hull, a.serial_or_vin, a.meter_type, a.current_meter::float8 as current_meter,
      a.status, a.vehicle_record_id, c.name as owner_name, v.make, v.model, v.year
    from gulax_assets a left join customers c on c.id = a.owner_customer_id and c.tenant_id = a.tenant_id
    left join finance_vehicle_records v on v.id = a.vehicle_record_id and v.tenant_id = a.tenant_id
    where a.tenant_id = ${t} and a.id = ${l.target_id}`.execute(trx)).rows[0];
  if (!a) throw new HttpError(410, 'This asset is no longer available.');
  const history = (await sql<any>`select effective_at, event_type, from_value, to_value, notes from gulax_asset_history where tenant_id = ${t} and asset_id = ${a.id} order by effective_at, created_at`.execute(trx)).rows;
  const lastOwnerChange = [...history].reverse().find((h: any) => h.event_type === 'owner_change');
  const cutoff = l.include_prior_owners ? null : lastOwnerChange ? new Date(lastOwnerChange.effective_at) : null;
  const PEOPLE = ['owner_change', 'custody_change'];
  const shownHistory = history.map((h: any) => {
    const before = cutoff && new Date(h.effective_at) < cutoff;
    const isCutoff = lastOwnerChange && h === lastOwnerChange && !l.include_prior_owners;
    return {
      at: h.effective_at, event: h.event_type,
      from: (before || isCutoff) && PEOPLE.includes(h.event_type) ? (h.event_type === 'owner_change' ? 'An earlier owner' : 'An earlier holder') : h.from_value,
      to: before && PEOPLE.includes(h.event_type) ? (h.event_type === 'owner_change' ? 'An earlier owner' : 'An earlier holder') : h.to_value,
      notes: before ? null : h.notes,
    };
  });
  const components = (await sql<any>`select component_name, position_code, serial_number, installed_at, removed_at, status, hours_since_new::float8 as hours_since_new
    from gulax_asset_components where tenant_id = ${t} and asset_id = ${a.id} order by installed_at`.execute(trx)).rows;
  const jobs = a.vehicle_record_id ? (await sql<any>`select j.id, w.reference, j.received_at, j.mileage_in, j.reported_fault, j.status
      from finance_job_cards j join finance_industry_work w on w.id = j.work_id and w.tenant_id = j.tenant_id
      where j.tenant_id = ${t} and j.vehicle_id = ${a.vehicle_record_id} and j.status <> 'cancelled' order by j.received_at`.execute(trx)).rows : [];
  const lines = jobs.length ? (await sql<any>`select j.id as job_id, l.description, l.kind, l.quantity::float8 as quantity, l.rate::float8 as rate, l.billable
      from finance_job_cards j join finance_industry_work_lines l on l.work_id = j.work_id and l.tenant_id = j.tenant_id
      where j.tenant_id = ${t} and j.id = any(${jobs.map((j: any) => j.id)}::uuid[]) order by l.created_at`.execute(trx)).rows : [];
  const service = jobs.map((j: any) => {
    const mayShowCost = l.include_costs && (!cutoff || new Date(j.received_at) >= cutoff);
    const jl = lines.filter((x: any) => x.job_id === j.id);
    return { reference: j.reference, date: j.received_at, meter_in: j.mileage_in, reported: j.reported_fault, status: j.status,
      work: jl.map((x: any) => ({ description: x.description, kind: x.kind, ...(mayShowCost ? { amount: Math.round(x.quantity * x.rate * 100) / 100, charged: x.billable } : {}) })),
      ...(mayShowCost ? { total: Math.round(jl.filter((x: any) => x.billable).reduce((s: number, x: any) => s + x.quantity * x.rate, 0) * 100) / 100 } : {}) };
  });
  return {
    asset: { code: a.permanent_code, class: a.asset_class, name: a.name, registration: a.registration_or_hull, serial_or_vin: a.serial_or_vin, make: a.make, model: a.model, year: a.year,
      meter: { type: a.meter_type, current: a.current_meter }, status: a.status, current_owner: a.owner_name },
    history: shownHistory, components, service,
    privacy: { owners_before_current_redacted: !l.include_prior_owners && Boolean(lastOwnerChange), costs_shown: l.include_costs, staff_names_shown: false },
  };
}

export async function gulaxShareLinkRoutes(server: FastifyInstance) {
  const tokenParam = z.object({ token: z.string().min(20).max(100) });
  const limit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } } as Record<string, unknown>;

  server.get('/:token', limit, async (r, reply) => {
    try {
      const { token } = tokenParam.parse(r.params);
      const l = await linkFor(token);
      return await withTenant(l.tenant_id, async trx => {
        const ws = (await sql<any>`select name from tenants where id = ${l.tenant_id}`.execute(trx)).rows[0];
        await logUse(trx, l, 'viewed');
        const shared = { kind: l.kind, shared_by: ws?.name ?? 'the workshop', recipient: l.recipient, purpose: l.purpose, expires_at: l.expires_at };
        if (l.kind === 'passport') return { ...shared, passport: await sharedPassport(trx, l) };
        if (l.kind === 'job_report') return { ...shared, report: await sharedJobReport(trx, l) };
        const j = (await sql<any>`select j.id, w.reference, j.status, j.reported_fault, j.diagnosis, v.registration, v.make, v.model, v.year
          from finance_job_cards j join finance_industry_work w on w.id = j.work_id and w.tenant_id = j.tenant_id
          left join finance_vehicle_records v on v.id = j.vehicle_id and v.tenant_id = j.tenant_id where j.tenant_id = ${l.tenant_id} and j.id = ${l.target_id}`.execute(trx)).rows[0];
        if (!j) throw new HttpError(410, 'This job is no longer available.');
        const reports = (await sql<any>`select created_at, detail from gulax_share_link_access where tenant_id = ${l.tenant_id} and link_id = ${l.id} and action = 'report' order by created_at`.execute(trx)).rows;
        return { ...shared, job: { reference: j.reference, status: j.status, vehicle: { registration: j.registration, make: j.make, model: j.model, year: j.year },
          reported_fault: j.reported_fault, diagnosis: j.diagnosis, work_requested: l.purpose }, reports: reports.map((x: any) => ({ at: x.created_at, ...x.detail })) };
      });
    } catch (e) { return send(reply, e); }
  });

  // A contractor files their report and charge; staff approve it like any line.
  server.post('/:token/report', limit, async (r, reply) => {
    try {
      const { token } = tokenParam.parse(r.params);
      const b = z.object({ summary: z.string().trim().min(5).max(4000), hours: z.number().min(0).max(1000).optional(), charge: z.number().min(0).max(1e12),
        invoice_ref: z.string().trim().max(100).optional(), report_key: z.string().uuid() }).parse(r.body);
      const l = await linkFor(token);
      if (l.kind !== 'contractor_job') throw new HttpError(403, 'This link is read-only.');
      const out = await withTenant(l.tenant_id, async trx => {
        const prior = (await sql<any>`select detail from gulax_share_link_access where tenant_id = ${l.tenant_id} and link_id = ${l.id} and action = 'report' and detail->>'report_key' = ${b.report_key}`.execute(trx)).rows[0];
        if (prior) return { replayed: true, line_id: prior.detail.line_id };
        const j = (await sql<any>`select j.work_id, j.status, w.status as work_status from finance_job_cards j join finance_industry_work w on w.id = j.work_id
          where j.tenant_id = ${l.tenant_id} and j.id = ${l.target_id} for update of j`.execute(trx)).rows[0];
        if (!j) throw new HttpError(410, 'This job is no longer available.');
        if (['delivered', 'cancelled'].includes(j.status) || !['draft', 'active'].includes(j.work_status)) throw new HttpError(409, 'The workshop has closed this job.');
        // The contractor has no account: the line is recorded under the manager who issued the link,
        // and says who it came from.
        const issuer = (await sql<any>`select created_by from gulax_share_links where id = ${l.id}`.execute(trx)).rows[0]?.created_by;
        const line = (await sql<any>`insert into finance_industry_work_lines (tenant_id, work_id, kind, description, quantity, unit, rate, cost_rate, billable, approved, work_date, created_by)
          values (${l.tenant_id}, ${j.work_id}, 'service', ${`Contractor (${l.recipient}): ${b.summary}`.slice(0, 500)}, 1, 'job', ${b.charge}, ${b.charge}, true, false, current_date, ${issuer})
          returning id`.execute(trx)).rows[0];
        await logUse(trx, l, 'report', { report_key: b.report_key, line_id: line.id, summary: b.summary, hours: b.hours ?? null, charge: b.charge, invoice_ref: b.invoice_ref ?? null });
        return { replayed: false, line_id: line.id };
      });
      reply.status(out.replayed ? 200 : 201);
      return { ...out, note: 'Sent to the workshop for approval.' };
    } catch (e) { return send(reply, e); }
  });
}
