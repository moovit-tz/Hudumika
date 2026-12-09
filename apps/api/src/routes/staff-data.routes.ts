/**
 * Staff data control plane — /v1/staff/data/* (Gereji brief §8).
 *
 * Three separately authorised activities:
 *   monitoring     data.monitor           aggregates, customer scope applied in SQL
 *   investigation  data.investigate (+ data.unmask, data.export_identifiable)
 *                  one tenant, a purpose and case reference, masked by default,
 *                  every read logged; no impersonation is created
 *   commercial     data.govern / define / publish / approve / entitle
 *                  governed datasets → products → versions → buyer entitlements
 *
 * Separation of duties: rights, publication and identifiable exports are
 * approved by someone other than the person who asked. Cross-tenant reads go
 * through dbPlatform (the audited platform role) and are logged here and in
 * staff_audit_log. Nothing here changes tenant RLS.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { dbPlatform } from '../db/client.js';
import { assertCan, assertCustomer, can, customerScopeSql, requireStaffMember, staffAudit, staffErrorReply, StaffAccessError, type StaffContext } from '../services/staff-access.service.js';
import { platformMonitor } from '../services/data-products/monitoring.js';
import { computeDataset, describeSources, governanceCheck, loadPolicy, validateSpec, DatasetError, type DatasetSpec } from '../services/data-products/engine.js';
import { SOURCES, lineageOf } from '../services/data-products/sources.js';
import { SUBJECTS, readSubject, syncFieldInventory } from '../services/data-products/governance.js';
import { processRun, queueRun, specOf } from '../services/data-products/runs.js';
import { DEMO_PRODUCTS } from '../services/data-products/catalog.js';

const S = (r: FastifyRequest) => r.staff as StaffContext;
const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const deny = (msg: string, status: 400 | 403 | 404 | 409 = 409) => new StaffAccessError(status, msg, 'rule');

// Path params are strings and are always re-validated (uuid.parse) before use.
type Req = FastifyRequest<{ Params: Record<string, string> }>;
function h(fn: (req: Req, reply: any) => Promise<unknown>) {
  return async (req: Req, reply: any) => {
    try { return await fn(req, reply); }
    catch (e) {
      if (e instanceof DatasetError) return reply.status(e.status).send({ error: e.message });
      if (e instanceof z.ZodError) return reply.status(400).send({ error: e.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ') });
      return staffErrorReply(reply, e);
    }
  };
}
const one = async <T = any>(q: any): Promise<T | undefined> => (await q.execute(dbPlatform)).rows[0];
const all = async <T = any>(q: any): Promise<T[]> => (await q.execute(dbPlatform)).rows;

async function productEvent(productId: string, actor: string | null, action: string, note?: string | null, detail: Record<string, unknown> = {}, versionId?: string | null) {
  await sql`insert into data_product_events (product_id, version_id, actor_id, action, note, detail) values (${productId}, ${versionId ?? null}, ${actor}, ${action}, ${note ?? null}, ${JSON.stringify(detail)}::jsonb)`.execute(dbPlatform);
}

const specBody = z.object({
  source: z.string(), measures: z.array(z.string()).min(1).max(12), dimensions: z.array(z.string()).max(4).default([]),
  grain: z.enum(['month', 'quarter', 'year']).default('month'), period_from: day, period_to: day,
  filters: z.record(z.string(), z.array(z.string().max(80)).max(50)).default({}), purpose: z.enum(['commercial', 'operational']),
});

/** Product quality and privacy checks on a computed run. */
function productChecks(product: any, run: any, policy: any) {
  const q = run.quality ?? {};
  const restricted = SOURCES[product.source]?.restricted;
  const k = restricted ? Math.max(policy.restricted_min_tenants, policy.min_tenants) : policy.min_tenants;
  const rows: any[] = run.result?.rows ?? [];
  const published = rows.filter(r => !r.suppressed).length;
  const latest = q.latest_observation ? new Date(q.latest_observation) : null;
  const checks = [
    { key: 'run', label: 'Dataset computed', ok: run.status === 'succeeded', detail: run.error ?? `${run.row_count ?? 0} cells` },
    { key: 'governance', label: 'Every field cleared for commercial use', ok: !!q.governance?.ok, detail: (q.governance?.problems ?? []).join('; ') || 'All fields cleared' },
    { key: 'rights', label: 'Source rights approved', ok: product.status !== 'proposed' && !!product.rights?.approved_at && (!restricted || product.rights?.restricted_basis), detail: product.rights?.basis ?? 'Not approved' },
    { key: 'cohort', label: `At least ${k} consenting workspaces`, ok: (q.cohort?.included_tenants ?? 0) >= k, detail: `${q.cohort?.included_tenants ?? 0} included of ${q.cohort?.active_tenants ?? 0} with activity; ${q.cohort?.excluded_no_consent ?? 0} without consent, ${q.cohort?.excluded_no_rights ?? 0} without rights` },
    { key: 'publishable', label: 'Something left to publish after suppression', ok: published > 0, detail: `${published} of ${rows.length} cells published, ${run.suppressed_cells ?? 0} suppressed` },
    { key: 'currency', label: 'Every money value converted', ok: (q.missing_fx_observations ?? 0) === 0, warning: true, detail: `${q.missing_fx_observations ?? 0} observations without an exchange rate were left out` },
    { key: 'freshness', label: 'Data seen in the last 60 days', ok: !!latest && Date.now() - latest.getTime() < 60 * 86_400_000, warning: true, detail: latest ? `Latest observation ${latest.toISOString().slice(0, 10)}` : 'No observations' },
  ];
  return { checks, pass: checks.filter(c => !c.warning).every(c => c.ok), checked_at: new Date().toISOString(), run_id: run.id };
}

async function nextInvoiceNumber(tenantId: string) {
  const key = new Date().toISOString().slice(0, 7).replace('-', '');
  const prefix = `DATA-${key}-`;
  const rows = await all<any>(sql`select invoice_number from subscription_invoices where tenant_id = ${tenantId} and invoice_number like ${prefix + '%'}`);
  const max = rows.reduce((m, r) => Math.max(m, parseInt(String(r.invoice_number).slice(prefix.length), 10) || 0), 0);
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}

export async function staffDataRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', requireStaffMember);

  fastify.get('/me', h(async req => {
    const c = S(req);
    return { permissions: [...c.permissions].filter(p => p.startsWith('data.')), platform_wide: c.scope.allCustomers && !c.scope.excludedCustomerIds.length };
  }));

  // ── Monitoring ──────────────────────────────────────────────────────────
  fastify.get('/monitor', h(async req => {
    const c = S(req); assertCan(c, 'data.monitor');
    const today = new Date().toISOString().slice(0, 10);
    const q = z.object({ from: day.default(new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)), to: day.default(today),
      country: z.string().max(60).optional(), industry: z.string().max(60).optional(), asset_class: z.string().max(40).optional(),
      provider: uuid.optional(), tenant: uuid.optional() }).parse(req.query);
    if (q.tenant) assertCustomer(c, q.tenant);
    if (q.provider) assertCustomer(c, q.provider);
    const out = await platformMonitor(q, col => customerScopeSql(c, col));
    await staffAudit(c, { action: 'data.monitor.view', targetType: 'platform', tenantId: q.tenant ?? null, detail: { filters: q } });
    return out;
  }));

  // ── Governance ──────────────────────────────────────────────────────────
  fastify.get('/sources', h(async req => { assertCan(S(req), 'data.define', 'data.publish', 'data.govern', 'data.approve'); return { sources: describeSources() }; }));

  fastify.get('/fields', h(async req => {
    assertCan(S(req), 'data.govern', 'data.define', 'data.publish', 'data.approve');
    const q = z.object({ table: z.string().max(80).optional(), classification: z.string().max(20).optional(), q: z.string().max(80).optional(), source: z.string().optional() }).parse(req.query);
    const lineage = q.source && SOURCES[q.source] ? lineageOf(SOURCES[q.source], SOURCES[q.source].measures.map(m => m.key), SOURCES[q.source].dimensions.map(d => d.key)) : null;
    const rows = await all(sql`select f.*, u.name as reviewed_by_name from data_field_catalog f left join users u on u.id = f.reviewed_by where true
      ${q.table ? sql`and f.source_table = ${q.table}` : sql``} ${q.classification ? sql`and f.classification = ${q.classification}` : sql``}
      ${q.q ? sql`and (f.source_table || '.' || f.column_name) ilike ${'%' + q.q + '%'}` : sql``}
      ${lineage ? sql`and (f.source_table || '.' || f.column_name) = any(${lineage})` : sql``}
      order by f.source_table, f.column_name limit 2000`);
    const summary = await all(sql`select classification, count(*)::int as n, count(*) filter (where commercial_eligible)::int as commercial from data_field_catalog group by 1 order by 1`);
    return { fields: rows, summary, lineage };
  }));

  fastify.post('/fields/sync', h(async req => {
    const c = S(req); assertCan(c, 'data.govern');
    const r = await syncFieldInventory();
    await staffAudit(c, { action: 'data.fields.sync', targetType: 'data_field_catalog', detail: r });
    return r;
  }));

  const fieldPatch = z.object({
    classification: z.enum(['unreviewed', 'public', 'internal', 'confidential', 'personal', 'sensitive']),
    authorized_uses: z.array(z.enum(['operations', 'monitoring', 'investigation', 'commercial'])).default(['operations']),
    commercial_eligible: z.boolean().default(false), export_eligible: z.boolean().default(false),
    retention_days: z.number().int().min(1).max(3650).nullable().optional(), notes: z.string().max(1000).optional(),
  }).refine(b => !b.commercial_eligible || (['public', 'internal', 'confidential'].includes(b.classification) && b.authorized_uses.includes('commercial')),
    'Commercial use needs a public, internal or confidential classification and "commercial" among the authorised uses');

  fastify.put<{ Params: { id: string } }>('/fields/:id', h(async req => {
    const c = S(req); assertCan(c, 'data.govern');
    const b = fieldPatch.parse(req.body);
    const before = await one(sql`select * from data_field_catalog where id = ${uuid.parse(req.params.id)}`);
    if (!before) throw deny('Field not found', 404);
    const row = await one(sql`update data_field_catalog set classification = ${b.classification}, authorized_uses = ${b.authorized_uses}, commercial_eligible = ${b.commercial_eligible},
      export_eligible = ${b.export_eligible}, retention_days = ${b.retention_days ?? null}, notes = coalesce(${b.notes ?? null}, notes), reviewed_by = ${c.userId}, reviewed_at = now()
      where id = ${before.id} returning *`);
    await staffAudit(c, { action: 'data.field.classify', targetType: 'data_field', targetId: before.id, detail: { field: `${before.source_table}.${before.column_name}`, before: { classification: before.classification, commercial: before.commercial_eligible }, after: b } });
    return { field: row };
  }));

  /** Bulk decision over many fields (same rules as one). */
  fastify.put('/fields', h(async req => {
    const c = S(req); assertCan(c, 'data.govern');
    const b = z.object({ ids: z.array(uuid).min(1).max(500), patch: fieldPatch }).parse(req.body);
    const rows = await all(sql`update data_field_catalog set classification = ${b.patch.classification}, authorized_uses = ${b.patch.authorized_uses}, commercial_eligible = ${b.patch.commercial_eligible},
      export_eligible = ${b.patch.export_eligible}, retention_days = ${b.patch.retention_days ?? null}, notes = coalesce(${b.patch.notes ?? null}, notes), reviewed_by = ${c.userId}, reviewed_at = now()
      where id = any(${b.ids}::uuid[]) returning source_table, column_name`);
    await staffAudit(c, { action: 'data.field.classify_bulk', targetType: 'data_field', detail: { fields: rows.map(r => `${r.source_table}.${r.column_name}`), after: b.patch } });
    return { updated: rows.length };
  }));

  fastify.get('/policy', h(async req => { assertCan(S(req), 'data.govern', 'data.define', 'data.publish', 'data.approve'); return { policy: await loadPolicy() }; }));
  fastify.put('/policy', h(async req => {
    const c = S(req); assertCan(c, 'data.govern');
    const b = z.object({ min_tenants: z.number().int().min(2).max(100), min_records: z.number().int().min(1).max(10000), dominance_pct: z.number().min(10).max(100),
      restricted_min_tenants: z.number().int().min(2).max(100), rare_value_min_tenants: z.number().int().min(1).max(100), max_preview_rows: z.number().int().min(10).max(5000),
      max_export_rows: z.number().int().min(10).max(1_000_000), max_period_months: z.number().int().min(1).max(120), export_expiry_days: z.number().int().min(1).max(365),
      investigation_hours: z.number().int().min(1).max(72), identifiable_export_needs_approval: z.boolean(), derived_retention_days: z.number().int().min(7).max(3650) }).parse(req.body);
    const before = await loadPolicy();
    const row = await one(sql`update data_policy set min_tenants = ${b.min_tenants}, min_records = ${b.min_records}, dominance_pct = ${b.dominance_pct}, restricted_min_tenants = ${b.restricted_min_tenants},
      rare_value_min_tenants = ${b.rare_value_min_tenants}, max_preview_rows = ${b.max_preview_rows}, max_export_rows = ${b.max_export_rows}, max_period_months = ${b.max_period_months},
      export_expiry_days = ${b.export_expiry_days}, investigation_hours = ${b.investigation_hours}, identifiable_export_needs_approval = ${b.identifiable_export_needs_approval},
      derived_retention_days = ${b.derived_retention_days}, updated_by = ${c.userId}, updated_at = now() where id = 1 returning *`);
    await staffAudit(c, { action: 'data.policy.update', targetType: 'data_policy', detail: { before, after: b } });
    return { policy: row };
  }));

  fastify.get('/participation', h(async req => {
    const c = S(req); assertCan(c, 'data.govern', 'data.approve');
    // Without q: workspaces that decided or have terms. With q: any workspace in scope by name/slug (to record terms for one that has not decided).
    const q = z.object({ q: z.string().trim().min(2).max(80).optional() }).parse(req.query).q;
    const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;
    const rows = await all(sql`select t.id, t.name, t.slug, t.country, p.commercial, p.consent_version, p.decided_at, pt.contract_ref, pt.excluded_sources, pt.restricted_rights, pt.notes, pt.recorded_at
      from tenants t left join data_participation p on p.tenant_id = t.id left join data_participation_terms pt on pt.tenant_id = t.id
      where t.active and ${customerScopeSql(c, 't.id')} and ${like ? sql`(t.name ilike ${like} or t.slug ilike ${like})` : sql`(p.tenant_id is not null or pt.tenant_id is not null)`}
      order by p.commercial nulls last, t.name limit ${like ? 25 : 500}`);
    const totals = await one(sql`select count(*) filter (where commercial = 'opted_in')::int as opted_in, count(*) filter (where commercial = 'opted_out')::int as opted_out from data_participation`);
    return { participation: rows, totals };
  }));

  fastify.put<{ Params: { tenantId: string } }>('/participation/:tenantId/terms', h(async req => {
    const c = S(req); assertCan(c, 'data.govern');
    const tenantId = uuid.parse(req.params.tenantId); assertCustomer(c, tenantId);
    const sources = Object.keys(SOURCES) as [string, ...string[]];
    const b = z.object({ contract_ref: z.string().trim().max(120).optional(), excluded_sources: z.array(z.enum(sources)).default([]),
      restricted_rights: z.array(z.enum(sources)).default([]), notes: z.string().max(2000).optional() })
      .refine(x => !x.restricted_rights.length || !!x.contract_ref, 'Rights to a restricted source need a contract reference').parse(req.body);
    const row = await one(sql`insert into data_participation_terms (tenant_id, contract_ref, excluded_sources, restricted_rights, notes, recorded_by)
      values (${tenantId}, ${b.contract_ref ?? null}, ${b.excluded_sources}, ${b.restricted_rights}, ${b.notes ?? null}, ${c.userId})
      on conflict (tenant_id) do update set contract_ref = excluded.contract_ref, excluded_sources = excluded.excluded_sources, restricted_rights = excluded.restricted_rights,
        notes = excluded.notes, recorded_by = excluded.recorded_by, recorded_at = now() returning *`);
    await staffAudit(c, { action: 'data.participation.terms', targetType: 'tenant', targetId: tenantId, tenantId, detail: b });
    return { terms: row };
  }));

  // ── Definitions, preview, runs ──────────────────────────────────────────
  fastify.post('/definitions/preview', h(async req => {
    const c = S(req); assertCan(c, 'data.define');
    const spec = specBody.parse(req.body) as DatasetSpec;
    const policy = await loadPolicy();
    const res = await computeDataset(spec, policy, { limit: policy.max_preview_rows });
    await staffAudit(c, { action: 'data.dataset.preview', targetType: 'dataset', detail: { spec, cells: res.total_cells, suppressed: res.quality.suppressed_primary } });
    return res;
  }));

  fastify.post('/definitions', h(async (req, reply) => {
    const c = S(req); assertCan(c, 'data.define');
    const b = specBody.extend({ def_key: z.string().regex(/^[a-z0-9-]{3,60}$/), name: z.string().trim().min(3).max(200), schedule: z.enum(['none', 'weekly', 'monthly']).default('none') }).parse(req.body);
    const policy = await loadPolicy();
    const source = validateSpec(b as DatasetSpec, policy);
    const gov = await governanceCheck(source, b as DatasetSpec);
    if (b.purpose === 'commercial' && !gov.ok) throw deny(`Not cleared for commercial use: ${gov.problems.join('; ')}`);
    const last = await one<any>(sql`select coalesce(max(version), 0)::int as v from data_dataset_definitions where def_key = ${b.def_key}`);
    const row = await dbPlatform.transaction().execute(async trx => {
      await sql`update data_dataset_definitions set status = 'retired' where def_key = ${b.def_key} and status = 'active'`.execute(trx);
      return (await sql<any>`insert into data_dataset_definitions (def_key, version, name, source, purpose, measures, dimensions, grain, period_from, period_to, filters, schedule, lineage, created_by)
        values (${b.def_key}, ${last!.v + 1}, ${b.name}, ${b.source}, ${b.purpose}, ${b.measures}, ${b.dimensions}, ${b.grain}, ${b.period_from}, ${b.period_to}, ${JSON.stringify(b.filters)}::jsonb,
          ${b.schedule}, ${JSON.stringify(gov.lineage)}::jsonb, ${c.userId}) returning *`.execute(trx)).rows[0];
    });
    await staffAudit(c, { action: 'data.definition.save', targetType: 'data_definition', targetId: row.id, detail: { def_key: b.def_key, version: row.version, warnings: gov.warnings } });
    reply.status(201);
    return { definition: row, warnings: gov.warnings };
  }));

  fastify.get('/definitions', h(async req => {
    assertCan(S(req), 'data.define', 'data.publish', 'data.approve');
    return { definitions: await all(sql`select d.*, u.name as created_by_name,
        (select row_to_json(r) from (select id, status, kind, row_count, suppressed_cells, finished_at, error from data_extract_runs x where x.definition_id = d.id order by queued_at desc limit 1) r) as last_run
      from data_dataset_definitions d left join users u on u.id = d.created_by order by d.def_key, d.version desc limit 500`) };
  }));

  fastify.post<{ Params: { id: string } }>('/definitions/:id/runs', h(async (req, reply) => {
    const c = S(req); assertCan(c, 'data.define');
    const b = z.object({ purpose: z.string().trim().min(5).max(500), run_now: z.boolean().default(true) }).parse(req.body);
    const def = await one(sql`select * from data_dataset_definitions where id = ${uuid.parse(req.params.id)}`);
    if (!def) throw deny('Definition not found', 404);
    let run = await queueRun(def.id, 'extract', c.userId, b.purpose);
    if (b.run_now) run = await processRun(run.id);
    await staffAudit(c, { action: 'data.run.queue', targetType: 'data_run', targetId: run.id, purpose: b.purpose, detail: { definition: def.def_key, version: def.version, status: run.status } });
    reply.status(201);
    return { run: { ...run, result: undefined } };
  }));

  fastify.get<{ Params: { id: string } }>('/runs/:id', h(async req => {
    const c = S(req); assertCan(c, 'data.define', 'data.publish', 'data.approve');
    const run = await one(sql`select r.*, d.def_key, d.version as def_version, d.name as def_name, d.purpose as def_purpose from data_extract_runs r join data_dataset_definitions d on d.id = r.definition_id where r.id = ${uuid.parse(req.params.id)}`);
    if (!run) throw deny('Run not found', 404);
    const policy = await loadPolicy();
    const rows = run.result?.rows ?? [];
    return { run: { ...run, result: run.result ? { ...run.result, rows: rows.slice(0, policy.max_preview_rows), shown: Math.min(rows.length, policy.max_preview_rows), total: rows.length } : null } };
  }));

  // ── Exports ─────────────────────────────────────────────────────────────
  fastify.post('/exports', h(async (req, reply) => {
    const c = S(req); assertCan(c, 'data.define');
    const b = z.object({ run_id: uuid, purpose: z.string().trim().min(10).max(500) }).parse(req.body);
    const run = await one(sql`select r.*, d.def_key, d.purpose as def_purpose from data_extract_runs r join data_dataset_definitions d on d.id = r.definition_id where r.id = ${b.run_id}`);
    if (!run || run.status !== 'succeeded' || !run.result) throw deny('Only a succeeded, unpurged run can be exported');
    const policy = await loadPolicy();
    const rows = (run.result.rows ?? []).slice(0, policy.max_export_rows);
    const ex = await one(sql`insert into data_exports (kind, purpose, scope, requested_by, approval_required, status, run_id, row_count, payload, expires_at)
      values ('dataset', ${b.purpose}, ${JSON.stringify({ definition: run.def_key, run_id: run.id, purpose: run.def_purpose })}::jsonb, ${c.userId}, false, 'ready', ${run.id}, ${rows.length},
        ${JSON.stringify({ columns: run.result.columns, dimensions: run.result.dimensions, rows, methodology: run.result.methodology })}::jsonb, now() + make_interval(days => ${policy.export_expiry_days})) returning id, kind, status, row_count, expires_at`);
    await staffAudit(c, { action: 'data.export.create', targetType: 'data_export', targetId: ex.id, purpose: b.purpose, detail: { kind: 'dataset', rows: rows.length } });
    reply.status(201);
    return { export: ex };
  }));

  fastify.get('/exports', h(async req => {
    const c = S(req); assertCan(c, 'data.define', 'data.approve', 'data.export_identifiable', 'data.investigate');
    const mineOnly = !can(c, 'data.approve');
    return { exports: await all(sql`select e.id, e.kind, e.purpose, e.case_ref, e.scope, e.status, e.row_count, e.expires_at, e.created_at, e.decided_at, e.decision_note, e.revoked_at, e.purged_at,
        e.requested_by, ru.name as requested_by_name, au.name as approved_by_name, (select count(*)::int from data_export_access a where a.export_id = e.id) as accesses
      from data_exports e join users ru on ru.id = e.requested_by left join users au on au.id = e.approved_by
      where ${mineOnly ? sql`e.requested_by = ${c.userId}` : sql`true`} order by e.created_at desc limit 200`) };
  }));

  fastify.get<{ Params: { id: string } }>('/exports/:id', h(async req => {
    const c = S(req); assertCan(c, 'data.define', 'data.approve', 'data.export_identifiable', 'data.investigate');
    const e = await one(sql`select id, kind, purpose, case_ref, scope, status, row_count, expires_at, created_at, requested_by, approved_by, decided_at, decision_note, revoked_at, purged_at from data_exports where id = ${uuid.parse(req.params.id)}`);
    if (!e || (e.requested_by !== c.userId && !can(c, 'data.approve'))) throw deny('Export not found', 404);
    const access = await all(sql`select a.action, a.created_at, u.name from data_export_access a join users u on u.id = a.actor_id where a.export_id = ${e.id} order by a.created_at`);
    return { export: e, access };
  }));

  fastify.get<{ Params: { id: string } }>('/exports/:id/download', h(async (req, reply) => {
    const c = S(req);
    const fmt = z.object({ format: z.enum(['json', 'csv']).default('json') }).parse(req.query).format;
    const e = await one(sql`select * from data_exports where id = ${uuid.parse(req.params.id)}`);
    if (!e || e.requested_by !== c.userId) throw deny('Export not found', 404);
    assertCan(c, e.kind === 'identifiable' ? 'data.export_identifiable' : 'data.define');
    if (e.status !== 'ready') throw deny(`This export is ${e.status.replace('_', ' ')}`);
    if (new Date(e.expires_at) < new Date() || !e.payload) throw deny('This export has expired');
    await sql`insert into data_export_access (export_id, actor_id, action, ip_address) values (${e.id}, ${c.userId}, ${'download:' + fmt}, ${c.ip || null})`.execute(dbPlatform);
    await staffAudit(c, { action: 'data.export.download', targetType: 'data_export', targetId: e.id, purpose: e.purpose, detail: { kind: e.kind, rows: e.row_count, format: fmt } });
    if (fmt === 'json') return e.payload;
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="export-${String(e.id).slice(0, 8)}.csv"`);
    return toCsv(e.payload);
  }));

  fastify.post<{ Params: { id: string } }>('/exports/:id/decide', h(async req => {
    const c = S(req); assertCan(c, 'data.approve');
    const b = z.object({ decision: z.enum(['approve', 'deny']), note: z.string().trim().min(3).max(1000) }).parse(req.body);
    const e = await one(sql`select * from data_exports where id = ${uuid.parse(req.params.id)}`);
    if (!e) throw deny('Export not found', 404);
    if (e.requested_by === c.userId) throw deny('You cannot approve your own export', 403);
    if (e.status !== 'pending_approval') throw deny(`This export is already ${e.status}`);
    const row = await one(sql`update data_exports set status = ${b.decision === 'approve' ? 'ready' : 'denied'}, approved_by = ${c.userId}, decided_at = now(), decision_note = ${b.note}
      where id = ${e.id} and status = 'pending_approval' returning id, status`);
    await staffAudit(c, { action: `data.export.${b.decision}`, targetType: 'data_export', targetId: e.id, purpose: e.purpose, detail: { note: b.note } });
    return { export: row };
  }));

  fastify.post<{ Params: { id: string } }>('/exports/:id/revoke', h(async req => {
    const c = S(req);
    const b = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const e = await one(sql`select * from data_exports where id = ${uuid.parse(req.params.id)}`);
    if (!e) throw deny('Export not found', 404);
    if (e.requested_by !== c.userId) assertCan(c, 'data.approve');
    const row = await one(sql`update data_exports set status = 'revoked', revoked_by = ${c.userId}, revoked_at = now(), payload = null, purged_at = now(), decision_note = coalesce(decision_note || ' · ', '') || ${'Revoked: ' + b.reason}
      where id = ${e.id} and status <> 'revoked' returning id, status`);
    await staffAudit(c, { action: 'data.export.revoke', targetType: 'data_export', targetId: e.id, detail: { reason: b.reason } });
    return { export: row ?? { id: e.id, status: 'revoked' } };
  }));

  // ── Investigations (identifiable, purpose-bound) ───────────────────────
  fastify.get('/investigations/subjects', h(async req => { assertCan(S(req), 'data.investigate'); return { subjects: Object.values(SUBJECTS).map(s => ({ key: s.key, label: s.label })) }; }));

  fastify.post('/investigations', h(async (req, reply) => {
    const c = S(req); assertCan(c, 'data.investigate');
    const b = z.object({ tenant_id: uuid, purpose: z.string().trim().min(15).max(1000), case_ref: z.string().trim().min(3).max(120),
      subjects: z.array(z.enum(Object.keys(SUBJECTS) as [string, ...string[]])).min(1).max(8) }).parse(req.body);
    assertCustomer(c, b.tenant_id);
    const policy = await loadPolicy();
    const row = await one(sql`insert into data_investigations (actor_id, tenant_id, purpose, case_ref, subjects, expires_at)
      values (${c.userId}, ${b.tenant_id}, ${b.purpose}, ${b.case_ref}, ${b.subjects}, now() + make_interval(hours => ${policy.investigation_hours})) returning *`);
    await staffAudit(c, { action: 'data.investigation.open', targetType: 'data_investigation', targetId: row.id, tenantId: b.tenant_id, purpose: `${b.case_ref}: ${b.purpose}`, detail: { subjects: b.subjects } });
    reply.status(201);
    return { investigation: row };
  }));

  fastify.get('/investigations', h(async req => {
    const c = S(req); assertCan(c, 'data.investigate', 'data.approve');
    const mine = !can(c, 'data.approve');
    return { investigations: await all(sql`select i.*, t.name as tenant_name, u.name as actor_name, (i.closed_at is null and i.expires_at > now()) as open,
        (select count(*)::int from data_access_log l where l.investigation_id = i.id) as reads
      from data_investigations i join tenants t on t.id = i.tenant_id join users u on u.id = i.actor_id
      where ${mine ? sql`i.actor_id = ${c.userId}` : customerScopeSql(c, 'i.tenant_id')} order by i.opened_at desc limit 200`) };
  }));

  const openInvestigation = async (c: StaffContext, id: string) => {
    const inv = await one(sql`select i.*, t.name as tenant_name from data_investigations i join tenants t on t.id = i.tenant_id where i.id = ${uuid.parse(id)}`);
    if (!inv || inv.actor_id !== c.userId) throw deny('Investigation not found', 404);
    if (inv.closed_at || new Date(inv.expires_at) < new Date()) throw deny('This investigation is closed or has expired. Open a new one with its purpose.');
    assertCustomer(c, inv.tenant_id);
    return inv;
  };

  fastify.get<{ Params: { id: string } }>('/investigations/:id', h(async req => {
    const c = S(req); assertCan(c, 'data.investigate', 'data.approve');
    const inv = await one(sql`select i.*, t.name as tenant_name from data_investigations i join tenants t on t.id = i.tenant_id where i.id = ${uuid.parse(req.params.id)}`);
    if (!inv || (inv.actor_id !== c.userId && !can(c, 'data.approve'))) throw deny('Investigation not found', 404);
    const log = await all(sql`select l.subject, l.record_count, l.unmasked_fields, l.created_at, u.name from data_access_log l join users u on u.id = l.actor_id where l.investigation_id = ${inv.id} order by l.created_at`);
    return { investigation: { ...inv, open: !inv.closed_at && new Date(inv.expires_at) > new Date() }, log };
  }));

  fastify.get<{ Params: { id: string } }>('/investigations/:id/records', h(async req => {
    const c = S(req); assertCan(c, 'data.investigate');
    const q = z.object({ subject: z.string(), unmask: z.enum(['0', '1']).default('0'), q: z.string().max(80).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    const inv = await openInvestigation(c, req.params.id);
    if (!inv.subjects.includes(q.subject)) throw deny('That subject is outside this investigation’s stated scope', 403);
    const unmask = q.unmask === '1';
    if (unmask) assertCan(c, 'data.unmask');
    const out = await readSubject(q.subject, inv.tenant_id, { unmask, limit: q.limit, q: q.q });
    await sql`insert into data_access_log (investigation_id, actor_id, tenant_id, subject, record_count, unmasked_fields) values (${inv.id}, ${c.userId}, ${inv.tenant_id}, ${q.subject}, ${out.rows.length}, ${unmask ? out.maskable_fields : []})`.execute(dbPlatform);
    await staffAudit(c, { action: unmask ? 'data.investigation.read_unmasked' : 'data.investigation.read', targetType: 'data_investigation', targetId: inv.id, tenantId: inv.tenant_id,
      purpose: `${inv.case_ref}: ${inv.purpose}`, detail: { subject: q.subject, records: out.rows.length, unmasked: unmask ? out.maskable_fields : [] } });
    return { ...out, tenant_name: inv.tenant_name, expires_at: inv.expires_at };
  }));

  fastify.post<{ Params: { id: string } }>('/investigations/:id/close', h(async req => {
    const c = S(req); assertCan(c, 'data.investigate');
    const b = z.object({ note: z.string().trim().min(3).max(1000) }).parse(req.body);
    const inv = await one(sql`select * from data_investigations where id = ${uuid.parse(req.params.id)}`);
    if (!inv || inv.actor_id !== c.userId) throw deny('Investigation not found', 404);
    const row = await one(sql`update data_investigations set closed_at = coalesce(closed_at, now()), close_note = ${b.note} where id = ${inv.id} returning *`);
    await staffAudit(c, { action: 'data.investigation.close', targetType: 'data_investigation', targetId: inv.id, tenantId: inv.tenant_id, detail: { note: b.note } });
    return { investigation: row };
  }));

  fastify.post<{ Params: { id: string } }>('/investigations/:id/exports', h(async (req, reply) => {
    const c = S(req); assertCan(c, 'data.export_identifiable');
    const b = z.object({ subject: z.string(), unmask: z.boolean().default(false), justification: z.string().trim().min(15).max(1000) }).parse(req.body);
    const inv = await openInvestigation(c, req.params.id);
    if (!inv.subjects.includes(b.subject)) throw deny('That subject is outside this investigation’s stated scope', 403);
    if (b.unmask) assertCan(c, 'data.unmask');
    const policy = await loadPolicy();
    const out = await readSubject(b.subject, inv.tenant_id, { unmask: b.unmask, limit: Math.min(policy.max_export_rows, 5000) });
    const needsApproval = policy.identifiable_export_needs_approval;
    const ex = await one(sql`insert into data_exports (kind, purpose, case_ref, scope, requested_by, approval_required, status, investigation_id, row_count, payload, expires_at)
      values ('identifiable', ${b.justification}, ${inv.case_ref}, ${JSON.stringify({ tenant_id: inv.tenant_id, tenant_name: inv.tenant_name, subject: b.subject, unmasked: b.unmask ? out.maskable_fields : [] })}::jsonb,
        ${c.userId}, ${needsApproval}, ${needsApproval ? 'pending_approval' : 'ready'}, ${inv.id}, ${out.rows.length},
        ${JSON.stringify({ columns: out.columns.map(k => ({ key: k, label: k })), rows: out.rows })}::jsonb, now() + make_interval(days => ${Math.min(policy.export_expiry_days, 7)}))
      returning id, kind, status, row_count, expires_at`);
    await sql`insert into data_access_log (investigation_id, actor_id, tenant_id, subject, record_count, unmasked_fields) values (${inv.id}, ${c.userId}, ${inv.tenant_id}, ${'export:' + b.subject}, ${out.rows.length}, ${b.unmask ? out.maskable_fields : []})`.execute(dbPlatform);
    await staffAudit(c, { action: 'data.export.request_identifiable', targetType: 'data_export', targetId: ex.id, tenantId: inv.tenant_id, purpose: `${inv.case_ref}: ${b.justification}`, detail: { subject: b.subject, rows: out.rows.length, unmask: b.unmask } });
    reply.status(201);
    return { export: ex };
  }));

  // ── Products ────────────────────────────────────────────────────────────
  const productBody = z.object({
    product_key: z.string().regex(/^[a-z0-9-]{3,60}$/), name: z.string().trim().min(3).max(200), source: z.enum(Object.keys(SOURCES) as [string, ...string[]]),
    audience: z.string().trim().min(10).max(1000), question: z.string().trim().min(10).max(1000), methodology: z.string().trim().min(20).max(5000),
    limitations: z.string().trim().min(10).max(3000), permitted_use: z.string().trim().min(10).max(3000), refresh_cadence: z.string().trim().min(3).max(100),
    delivery_formats: z.array(z.enum(['dashboard', 'download', 'api'])).min(1).default(['dashboard', 'download', 'api']),
    price_usd: z.number().min(0).max(1_000_000).default(0), pricing_note: z.string().max(500).optional(),
  });

  fastify.get('/products', h(async req => {
    assertCan(S(req), 'data.publish', 'data.approve', 'data.entitle', 'data.define', 'data.govern');
    return { products: await all(sql`select p.id, p.product_key, p.name, p.source, p.restricted, p.status, p.price_usd, p.refresh_cadence, p.updated_at,
        (select max(version) from data_product_versions v where v.product_id = p.id and v.status = 'published') as live_version,
        (select count(*)::int from data_entitlements e where e.product_id = p.id and e.status = 'active' and e.expires_at > now()) as active_entitlements
      from data_products p order by p.created_at`) };
  }));

  fastify.get<{ Params: { id: string } }>('/products/:id', h(async req => {
    assertCan(S(req), 'data.publish', 'data.approve', 'data.entitle', 'data.define', 'data.govern');
    const p = await one(sql`select p.*, pu.name as proposed_by_name, ru.name as rights_approved_by_name, su.name as submitted_by_name, au.name as approved_by_name
      from data_products p join users pu on pu.id = p.proposed_by left join users ru on ru.id = p.rights_approved_by left join users su on su.id = p.submitted_by left join users au on au.id = p.approved_by
      where p.id = ${uuid.parse(req.params.id)}`);
    if (!p) throw deny('Product not found', 404);
    const [versions, events, entitlements, usage, definition] = await Promise.all([
      all(sql`select id, version, status, row_count, coverage, published_at, retain_until, purged_at, sample from data_product_versions where product_id = ${p.id} order by version desc`),
      all(sql`select e.action, e.note, e.detail, e.created_at, u.name from data_product_events e left join users u on u.id = e.actor_id where e.product_id = ${p.id} order by e.created_at`),
      all(sql`select e.*, t.name as buyer_name, v.version, i.status as invoice_status, i.invoice_number from data_entitlements e join tenants t on t.id = e.buyer_tenant_id join data_product_versions v on v.id = e.version_id
        left join subscription_invoices i on i.id = e.invoice_id where e.product_id = ${p.id} order by e.created_at desc`),
      all(sql`select channel, count(*)::int as n, sum(rows)::int as rows, max(created_at) as last from data_usage where product_id = ${p.id} group by channel`),
      p.definition_id ? one(sql`select * from data_dataset_definitions where id = ${p.definition_id}`) : null,
    ]);
    return { product: p, versions, events, entitlements, usage, definition };
  }));

  fastify.post('/products', h(async (req, reply) => {
    const c = S(req); assertCan(c, 'data.publish');
    const b = productBody.parse(req.body);
    const p = await one(sql`insert into data_products (product_key, name, source, restricted, audience, question, methodology, limitations, permitted_use, refresh_cadence, delivery_formats, price_usd, pricing_note, proposed_by)
      values (${b.product_key}, ${b.name}, ${b.source}, ${SOURCES[b.source].restricted}, ${b.audience}, ${b.question}, ${b.methodology}, ${b.limitations}, ${b.permitted_use}, ${b.refresh_cadence},
        ${b.delivery_formats}, ${b.price_usd}, ${b.pricing_note ?? null}, ${c.userId}) on conflict (product_key) do nothing returning *`);
    if (!p) throw deny('A product with that key already exists');
    await productEvent(p.id, c.userId, 'proposed');
    await staffAudit(c, { action: 'data.product.propose', targetType: 'data_product', targetId: p.id, detail: { key: b.product_key, source: b.source } });
    reply.status(201);
    return { product: p };
  }));

  /** The seeded catalogue: four proposals, each still needing every lifecycle step. */
  fastify.post('/products/seed', h(async (req, reply) => {
    const c = S(req); assertCan(c, 'data.publish');
    const created: string[] = [];
    for (const d of DEMO_PRODUCTS) {
      const p = await one(sql`insert into data_products (product_key, name, source, restricted, audience, question, methodology, limitations, permitted_use, refresh_cadence, delivery_formats, price_usd, pricing_note, proposed_by)
        values (${d.product_key}, ${d.name}, ${d.source}, ${SOURCES[d.source].restricted}, ${d.audience}, ${d.question}, ${d.methodology}, ${d.limitations}, ${d.permitted_use}, ${d.refresh_cadence},
          ${d.delivery_formats}, ${d.price_usd}, ${d.pricing_note}, ${c.userId}) on conflict (product_key) do nothing returning id`);
      if (p) { created.push(d.product_key); await productEvent(p.id, c.userId, 'proposed', 'Seeded catalogue proposal', { suggested_definition: d.definition }); }
    }
    await staffAudit(c, { action: 'data.product.seed', targetType: 'data_product', detail: { created } });
    reply.status(201);
    return { created, suggested_definitions: Object.fromEntries(DEMO_PRODUCTS.map(d => [d.product_key, d.definition])) };
  }));

  const loadProduct = async (id: string) => {
    const p = await one(sql`select * from data_products where id = ${uuid.parse(id)}`);
    if (!p) throw deny('Product not found', 404);
    return p;
  };
  const setStatus = async (id: string, from: string[], to: string, extra = sql``) => {
    const row = await one(sql`update data_products set status = ${to}, updated_at = now() ${extra} where id = ${id} and status = any(${from}) returning *`);
    if (!row) throw deny(`This step needs the product to be ${from.join(' or ')}`);
    return row;
  };

  fastify.post<{ Params: { id: string } }>('/products/:id/approve-rights', h(async req => {
    const c = S(req); assertCan(c, 'data.approve');
    const b = z.object({ basis: z.string().trim().min(20).max(2000), restricted_basis: z.string().trim().min(10).max(2000).optional() }).parse(req.body);
    const p = await loadProduct(req.params.id);
    if (p.proposed_by === c.userId) throw deny('Rights are approved by someone other than the proposer', 403);
    if (p.restricted && !b.restricted_basis) throw deny('A restricted source needs the restricted-rights basis (the contracts that grant it)');
    const source = SOURCES[p.source];
    const fields = lineageOf(source, source.measures.map(m => m.key), source.dimensions.map(d => d.key));
    const rights = { basis: b.basis, restricted_basis: b.restricted_basis ?? null, approved_at: new Date().toISOString(), approved_by: c.userId, source: p.source, fields,
      cohort_rule: p.restricted ? 'Workspaces that opted in AND hold a recorded right to this source' : 'Workspaces that opted in, minus those whose terms exclude this source' };
    const row = await setStatus(p.id, ['proposed'], 'rights_approved', sql`, rights = ${JSON.stringify(rights)}::jsonb, rights_approved_by = ${c.userId}`);
    await productEvent(p.id, c.userId, 'rights_approved', b.basis);
    await staffAudit(c, { action: 'data.product.approve_rights', targetType: 'data_product', targetId: p.id, detail: { basis: b.basis, restricted: p.restricted } });
    return { product: row };
  }));

  fastify.post<{ Params: { id: string } }>('/products/:id/define', h(async req => {
    const c = S(req); assertCan(c, 'data.publish');
    const b = z.object({ definition_id: uuid }).parse(req.body);
    const p = await loadProduct(req.params.id);
    const d = await one(sql`select * from data_dataset_definitions where id = ${b.definition_id}`);
    if (!d) throw deny('Definition not found', 404);
    if (d.source !== p.source) throw deny('The definition reads a different source than the product was approved for');
    if (d.purpose !== 'commercial') throw deny('Only a commercial-purpose definition can back a product');
    const row = await setStatus(p.id, ['rights_approved', 'defined', 'checked', 'published'], 'defined', sql`, definition_id = ${d.id}, check_run_id = null, checks = null`);
    await productEvent(p.id, c.userId, 'defined', `${d.def_key} v${d.version}`, { definition_id: d.id });
    return { product: row };
  }));

  fastify.post<{ Params: { id: string } }>('/products/:id/check', h(async req => {
    const c = S(req); assertCan(c, 'data.publish');
    const p = await loadProduct(req.params.id);
    if (!['defined', 'checked'].includes(p.status) || !p.definition_id) throw deny('Attach a definition before running checks');
    const run = await processRun((await queueRun(p.definition_id, 'check', c.userId, `Product checks for ${p.product_key}`)).id);
    const checks = productChecks(p, run, await loadPolicy());
    const row = await one(sql`update data_products set status = ${checks.pass ? 'checked' : 'defined'}, check_run_id = ${run.id}, checks = ${JSON.stringify(checks)}::jsonb, updated_at = now() where id = ${p.id} returning *`);
    await productEvent(p.id, c.userId, checks.pass ? 'checks_passed' : 'checks_failed', null, { run_id: run.id, failed: checks.checks.filter(x => !x.ok).map(x => x.key) });
    return { product: row, checks };
  }));

  fastify.post<{ Params: { id: string } }>('/products/:id/submit', h(async req => {
    const c = S(req); assertCan(c, 'data.publish');
    const b = z.object({ note: z.string().max(1000).optional() }).parse(req.body ?? {});
    const p = await loadProduct(req.params.id);
    const row = await setStatus(p.id, ['checked'], 'in_review', sql`, submitted_by = ${c.userId}`);
    await productEvent(p.id, c.userId, 'submitted', b.note ?? null);
    return { product: row };
  }));

  fastify.post<{ Params: { id: string } }>('/products/:id/review', h(async req => {
    const c = S(req); assertCan(c, 'data.approve');
    const b = z.object({ decision: z.enum(['publish', 'reject']), note: z.string().trim().min(3).max(2000) }).parse(req.body);
    const p = await loadProduct(req.params.id);
    if (p.status !== 'in_review') throw deny('Only a product in review can be decided');
    if (p.submitted_by === c.userId) throw deny('A product is published by someone other than who submitted it', 403);
    if (b.decision === 'reject') {
      const row = await setStatus(p.id, ['in_review'], 'defined');
      await productEvent(p.id, c.userId, 'rejected', b.note);
      return { product: row };
    }
    const run = await one(sql`select * from data_extract_runs where id = ${p.check_run_id}`);
    if (!run?.result) throw deny('The checked run is no longer available; run the checks again');
    const policy = await loadPolicy();
    const fresh = productChecks(p, run, policy);
    if (!fresh.pass) throw deny(`Checks no longer pass: ${fresh.checks.filter(x => !x.ok && !(x as any).warning).map(x => x.label).join('; ')}`);
    const rows: any[] = run.result.rows ?? [];
    const sample = rows.filter(r => !r.suppressed).slice(-5);
    const version = await dbPlatform.transaction().execute(async trx => {
      const locked = (await sql<any>`select id from data_products where id = ${p.id} and status = 'in_review' for update`.execute(trx)).rows[0];
      if (!locked) throw deny('This product was decided by someone else just now');
      const last = (await sql<any>`select coalesce(max(version), 0)::int as v from data_product_versions where product_id = ${p.id}`.execute(trx)).rows[0];
      await sql`update data_product_versions set status = 'superseded' where product_id = ${p.id} and status = 'published'`.execute(trx);
      const v = (await sql<any>`insert into data_product_versions (product_id, version, definition_id, run_id, result, row_count, coverage, methodology, sample, published_by, approved_by, retain_until)
        values (${p.id}, ${last.v + 1}, ${p.definition_id}, ${run.id}, ${JSON.stringify(run.result)}::jsonb, ${rows.length},
          ${JSON.stringify({ ...(run.quality?.cohort ?? {}), coverage_pct: run.quality?.coverage_pct, earliest: run.quality?.earliest_observation, latest: run.quality?.latest_observation, suppressed_cells: run.suppressed_cells, cells: rows.length })}::jsonb,
          ${JSON.stringify({ ...run.result.methodology, product_methodology: p.methodology, limitations: p.limitations, lineage: run.lineage, policy: run.policy_snapshot })}::jsonb,
          ${JSON.stringify(sample)}::jsonb, ${p.submitted_by}, ${c.userId}, now() + make_interval(days => ${policy.derived_retention_days})) returning *`.execute(trx)).rows[0];
      await sql`update data_products set status = 'published', approved_by = ${c.userId}, updated_at = now() where id = ${p.id}`.execute(trx);
      return v;
    });
    await productEvent(p.id, c.userId, 'published', b.note, { version: version.version }, version.id);
    await staffAudit(c, { action: 'data.product.publish', targetType: 'data_product', targetId: p.id, detail: { version: version.version, cells: rows.length } });
    return { version: { ...version, result: undefined } };
  }));

  fastify.post<{ Params: { id: string } }>('/products/:id/withdraw', h(async req => {
    const c = S(req); assertCan(c, 'data.publish', 'data.approve');
    const b = z.object({ note: z.string().trim().min(5).max(1000) }).parse(req.body);
    const p = await loadProduct(req.params.id);
    if (['withdrawn', 'revoked'].includes(p.status)) throw deny(`Already ${p.status}`);
    const row = await setStatus(p.id, [p.status], 'withdrawn');
    // Existing buyers keep the version they bought until their term ends; no new sales or renewals.
    await sql`update data_product_versions set status = 'withdrawn' where product_id = ${p.id} and status = 'published'`.execute(dbPlatform);
    await productEvent(p.id, c.userId, 'withdrawn', b.note);
    await staffAudit(c, { action: 'data.product.withdraw', targetType: 'data_product', targetId: p.id, detail: { note: b.note } });
    return { product: row };
  }));

  fastify.post<{ Params: { id: string } }>('/products/:id/revoke', h(async req => {
    const c = S(req); assertCan(c, 'data.approve');
    const b = z.object({ note: z.string().trim().min(5).max(1000) }).parse(req.body);
    const p = await loadProduct(req.params.id);
    const row = await setStatus(p.id, ['proposed', 'rights_approved', 'defined', 'checked', 'in_review', 'published', 'withdrawn'], 'revoked');
    // Revocation is for cause (rights withdrawn, an error): access stops now and derived data is dropped.
    await sql`update data_product_versions set status = 'revoked', result = null, purged_at = now() where product_id = ${p.id}`.execute(dbPlatform);
    await sql`update data_entitlements set status = 'revoked', revoked_by = ${c.userId}, revoked_at = now(), revoke_reason = ${'Product revoked: ' + b.note} where product_id = ${p.id} and status <> 'revoked'`.execute(dbPlatform);
    await productEvent(p.id, c.userId, 'revoked', b.note);
    await staffAudit(c, { action: 'data.product.revoke', targetType: 'data_product', targetId: p.id, detail: { note: b.note } });
    return { product: row };
  }));

  // ── Entitlements ────────────────────────────────────────────────────────
  const grantBody = z.object({
    buyer_workspace: z.string().trim().min(2).max(100), version: z.number().int().positive().optional(), detail: z.enum(['summary', 'standard']).default('standard'),
    delivery: z.array(z.enum(['dashboard', 'download', 'api'])).min(1).optional(), months: z.number().int().min(1).max(36).default(12),
    price_usd: z.number().min(0).max(1_000_000).optional(), complimentary_reason: z.string().trim().min(10).max(500).optional(),
  });

  async function grant(c: StaffContext, p: any, b: z.infer<typeof grantBody>, renewedFrom: string | null) {
    if (p.status === 'withdrawn' || p.status === 'revoked') throw deny(`This product is ${p.status}; it cannot be sold or renewed`);
    const buyer = await one(sql`select id, name from tenants where slug = ${b.buyer_workspace} and active`);
    if (!buyer) throw deny('No active workspace with that address', 404);
    const v = await one(sql`select * from data_product_versions where product_id = ${p.id} and status = 'published' ${b.version ? sql`and version = ${b.version}` : sql``} order by version desc limit 1`);
    if (!v) throw deny(b.version ? `Version ${b.version} is not on sale (only the current published version is)` : 'This product has no published version yet');
    const price = b.price_usd ?? Number(p.price_usd);
    if (price === 0 && !b.complimentary_reason) throw deny('A free entitlement needs a reason');
    const delivery = (b.delivery ?? p.delivery_formats).filter((x: string) => p.delivery_formats.includes(x));
    return dbPlatform.transaction().execute(async trx => {
      let invoiceId: string | null = null;
      if (price > 0) {
        const today = new Date().toISOString().slice(0, 10);
        const inv = (await sql<any>`insert into subscription_invoices (tenant_id, invoice_number, plan_code, seats, currency, amount, addons_amount, period_start, period_end, due_date, status, kind, line_items)
          values (${buyer.id}, ${await nextInvoiceNumber(buyer.id)}, (select plan from tenants where id = ${buyer.id}), 1, 'USD', ${price}, ${price}, ${today}, ${today}, ${today}, 'due', 'data_product',
            ${JSON.stringify([{ description: `${p.name} — version ${v.version}, ${b.months} month${b.months === 1 ? '' : 's'} (${b.detail})`, quantity: 1, unit_price: price, amount: price, kind: 'data_product' }])}::jsonb)
          returning id`.execute(trx)).rows[0];
        invoiceId = inv.id;
      }
      return (await sql<any>`insert into data_entitlements (buyer_tenant_id, product_id, version_id, detail, delivery, expires_at, status, price_usd, invoice_id, complimentary_reason, renewed_from, granted_by)
        values (${buyer.id}, ${p.id}, ${v.id}, ${b.detail}, ${delivery}, now() + make_interval(months => ${b.months}), ${price > 0 ? 'pending_payment' : 'active'}, ${price}, ${invoiceId},
          ${price > 0 ? null : b.complimentary_reason}, ${renewedFrom}, ${c.userId}) returning *`.execute(trx)).rows[0];
    }).then(async e => {
      await productEvent(p.id, c.userId, renewedFrom ? 'entitlement_renewed' : 'entitlement_granted', `${buyer.name}: v${v.version}, ${b.detail}`, { entitlement_id: e.id, price }, v.id);
      await staffAudit(c, { action: renewedFrom ? 'data.entitlement.renew' : 'data.entitlement.grant', targetType: 'data_entitlement', targetId: e.id, tenantId: buyer.id, detail: { product: p.product_key, version: v.version, price } });
      return e;
    });
  }

  fastify.post<{ Params: { id: string } }>('/products/:id/entitlements', h(async (req, reply) => {
    const c = S(req); assertCan(c, 'data.entitle');
    const e = await grant(c, await loadProduct(req.params.id), grantBody.parse(req.body), null);
    reply.status(201);
    return { entitlement: e };
  }));

  fastify.post<{ Params: { id: string } }>('/entitlements/:id/renew', h(async (req, reply) => {
    const c = S(req); assertCan(c, 'data.entitle');
    const old = await one(sql`select e.*, t.slug from data_entitlements e join tenants t on t.id = e.buyer_tenant_id where e.id = ${uuid.parse(req.params.id)}`);
    if (!old) throw deny('Entitlement not found', 404);
    if (old.status === 'revoked') throw deny('A revoked entitlement cannot be renewed');
    const b = grantBody.omit({ buyer_workspace: true }).parse(req.body);
    const e = await grant(c, await loadProduct(old.product_id), { ...b, buyer_workspace: old.slug, detail: b.detail ?? old.detail }, old.id);
    reply.status(201);
    return { entitlement: e };
  }));

  fastify.post<{ Params: { id: string } }>('/entitlements/:id/revoke', h(async req => {
    const c = S(req); assertCan(c, 'data.entitle');
    const b = z.object({ reason: z.string().trim().min(5).max(500) }).parse(req.body);
    const e = await one(sql`update data_entitlements set status = 'revoked', revoked_by = ${c.userId}, revoked_at = now(), revoke_reason = ${b.reason} where id = ${uuid.parse(req.params.id)} and status <> 'revoked' returning *`);
    if (!e) throw deny('Entitlement not found or already revoked', 404);
    await productEvent(e.product_id, c.userId, 'entitlement_revoked', b.reason, { entitlement_id: e.id }, e.version_id);
    await staffAudit(c, { action: 'data.entitlement.revoke', targetType: 'data_entitlement', targetId: e.id, tenantId: e.buyer_tenant_id, detail: { reason: b.reason } });
    return { entitlement: e };
  }));
}

/** CSV with a header row; suppressed cells are written as "suppressed". */
export function toCsv(payload: { columns: { key: string; label?: string }[]; rows: any[]; dimensions?: string[] }): string {
  const rows = payload.rows ?? [];
  // The definition's dimension order when known; otherwise whatever the rows carry.
  const dimKeys = payload.dimensions ?? [...new Set(rows.flatMap(r => Object.keys(r.dims ?? {})))];
  const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  if (rows.length && rows[0].values === undefined) {
    // Identifiable record exports: flat objects.
    const keys = payload.columns.map(c => c.key);
    return [keys.join(','), ...rows.map(r => keys.map(k => esc(r[k])).join(','))].join('\n');
  }
  const head = ['period', ...dimKeys, ...payload.columns.map(c => c.key), 'contributors', 'records', 'suppressed'];
  return [head.join(','), ...rows.map(r => [r.period, ...dimKeys.map(d => r.dims?.[d]), ...payload.columns.map(c => r.suppressed ? 'suppressed' : r.values?.[c.key]), r.contributors, r.records, r.suppressed || ''].map(esc).join(','))].join('\n');
}
