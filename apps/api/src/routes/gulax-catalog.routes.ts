import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import {
  csvToRecords, normaliseRow, findDuplicateKeys, contentHash, MAX_ROWS, ASSET_CLASSES, PROVENANCE_TIERS,
  type ImportKind, type ModelRow, type PartRow, type FitmentRow, type RowResult,
} from '../lib/gulax-catalog-import.js';

/**
 * Gulax reference catalogue (migrations 943 + 949), /v1/gulax/catalog.
 *
 * Imports are two-step: POST /imports/preview validates and stages rows
 * (nothing written to the catalogue), POST /imports/:id/apply writes them,
 * keyed by (source, source record id) so a rerun updates only what changed,
 * logging each insert/update so POST /imports/:id/rollback can undo the
 * batch. Two connectors use documented public interfaces from fixed hosts:
 * NHTSA vPIC (US-market makes/models/years, public domain) and Wikimedia
 * Commons (representative model photos with each file's own licence).
 * Nothing here claims a photo shows the exact item or that a part is
 * genuine unless the source said so.
 */

const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }

const sourceSchema = z.object({
  name: z.string().trim().min(2).max(200),
  license: z.string().trim().min(3).max(1000),
  license_url: z.string().url().max(2000).optional(),
  source_url: z.string().url().max(2000).optional(),
  territory: z.string().trim().min(2).max(200),
  effective_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
type Source = z.infer<typeof sourceSchema>;

const VPIC_SOURCE: Source = {
  name: 'NHTSA vPIC',
  license: 'US Government work: public domain in the United States (17 U.S.C. §105). Vehicle data as submitted by manufacturers for the US market.',
  license_url: 'https://vpic.nhtsa.dot.gov/api/',
  source_url: 'https://vpic.nhtsa.dot.gov/api/',
  territory: 'United States (US-market model data; not East African specifications)',
};
const VPIC_TYPES: [string, string][] = [['car', 'car'], ['mpv', 'car'], ['truck', 'commercial'], ['motorcycle', 'motorcycle']];
const FREE_LICENCE = /^(cc0|cc[- ]by(-sa)?[- ]?\d(\.\d)?|cc[- ]by(-sa)?|public domain|pd\b|pd-)/i;

async function fetchJson(url: string, timeoutMs = 20000): Promise<any> {
  const res = await fetch(url, { headers: { 'user-agent': 'Hudumika-Gulax-Catalogue/1.0 (catalogue import)', accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new HttpError(502, `Source answered ${res.status} for ${new URL(url).host}`);
  return res.json();
}
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export async function gulaxCatalogRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));
  server.addHook('preHandler', async (request, reply) => {
    if (request.method !== 'GET' && !MANAGE.includes(String(request.user.role))) return reply.status(403).send({ error: 'Changing the catalogue needs a manager or above' });
  });
  server.setErrorHandler((error: any, _req, reply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: 'Validation failed', details: error.issues });
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) server.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to process the request.' });
  });

  // ── Staging (preview) ────────────────────────────────────────────────
  async function stage(request: FastifyRequest, kind: ImportKind, source: Source, records: Record<string, unknown>[], mapping: Record<string, string>, defaultMarket?: string) {
    if (records.length === 0) throw new HttpError(400, 'The file has no data rows');
    if (records.length > MAX_ROWS) throw new HttpError(413, `A batch can hold at most ${MAX_ROWS} rows; split the file`);
    const results: RowResult[] = records.map((r, i) => normaliseRow(kind, r, i + 2, { market: defaultMarket }));
    for (const [key, rows] of findDuplicateKeys(kind, results)) {
      for (const n of rows.slice(1)) {
        const idx = results.findIndex(r => r.row === n);
        results[idx] = { row: n, ok: false, errors: [`duplicate of row ${rows[0]} (${key.slice(0, 80)})`] };
      }
    }
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      let inserts = 0, updates = 0, unchanged = 0;
      const ok = results.filter(r => r.ok) as Extract<RowResult, { ok: true }>[];
      if (kind === 'models' || kind === 'parts') {
        const table = kind === 'models' ? 'gulax_model_catalog' : 'gulax_parts_catalog';
        const ids = ok.map(r => (r.value as ModelRow | PartRow).source_record_id);
        const existing = new Map<string, string>();
        for (let i = 0; i < ids.length; i += 1000) {
          const chunk = ids.slice(i, i + 1000);
          const rows = await sql<{ source_record_id: string; content_hash: string | null }>`select source_record_id, content_hash from ${sql.table(table)}
            where tenant_id = ${tenantId} and source_name = ${source.name} and source_record_id = any(${chunk})`.execute(trx);
          for (const r of rows.rows) existing.set(r.source_record_id, r.content_hash ?? '');
        }
        for (const r of ok) {
          const h = existing.get((r.value as ModelRow | PartRow).source_record_id);
          if (h === undefined) inserts++; else if (h === r.hash) unchanged++; else updates++;
        }
      } else {
        // Fitment rows must name a part and a model this catalogue already has.
        for (const r of ok) {
          const v = r.value as FitmentRow;
          const part = await sql<{ id: string }>`select id from gulax_parts_catalog where tenant_id = ${tenantId} and (lower(oem_pn) = lower(${v.part_ref}) or lower(sku) = lower(${v.part_ref})) limit 1`.execute(trx);
          const model = await sql<{ id: string }>`select id from gulax_model_catalog where tenant_id = ${tenantId} and lower(make) = lower(${v.make}) and lower(model) = lower(${v.model})
            and (${v.generation}::text is null or lower(generation) = lower(${v.generation})) and (${v.market}::text is null or lower(market) = lower(${v.market})) limit 1`.execute(trx);
          if (!part.rows[0] || !model.rows[0]) {
            const idx = results.indexOf(r);
            results[idx] = { row: r.row, ok: false, errors: [!part.rows[0] ? `no catalogue part "${v.part_ref}"` : `no catalogue model ${v.make} ${v.model}${v.generation ? ` (${v.generation})` : ''}`] };
          } else inserts++;
        }
      }
      const good = results.filter(r => r.ok) as Extract<RowResult, { ok: true }>[];
      const bad = results.filter(r => !r.ok) as Extract<RowResult, { ok: false }>[];
      const batch = await trx.insertInto('gulax_catalog_imports').values({
        tenant_id: tenantId, kind, source_name: source.name, license_terms: source.license, license_url: source.license_url ?? null,
        source_url: source.source_url ?? null, territory: source.territory, effective_date: source.effective_date ?? null,
        status: 'preview', mapping: JSON.stringify(mapping), staged_rows: JSON.stringify(good.map(g => ({ row: g.row, hash: g.hash, value: g.value }))),
        row_errors: JSON.stringify(bad.map(b => ({ row: b.row, errors: b.errors }))), rows_total: results.length,
        rows_inserted: inserts, rows_updated: updates, rows_unchanged: unchanged, rows_rejected: bad.length, created_by: request.user.sub,
      } as any).returning(['id']).executeTakeFirstOrThrow();
      return {
        batch_id: batch.id, kind, status: 'preview', rows_total: results.length,
        will_insert: inserts, will_update: updates, unchanged, rejected: bad.length,
        errors: bad.slice(0, 100), sample: good.slice(0, 20).map(g => ({ row: g.row, ...g.value })),
      };
    });
  }

  server.post('/imports/preview', async (request, reply) => {
    const body = z.object({
      kind: z.enum(['models', 'parts', 'fitment']), source: sourceSchema,
      csv: z.string().max(25_000_000).optional(), rows: z.array(z.record(z.string(), z.unknown())).max(MAX_ROWS).optional(),
      mapping: z.record(z.string(), z.string()).default({}), default_market: z.string().max(120).optional(),
    }).refine(b => b.csv || b.rows, 'Send a CSV file or rows').parse(request.body);
    if (body.source.name === VPIC_SOURCE.name) throw new HttpError(400, 'That source name is reserved for the vPIC connector');
    const records = body.csv ? csvToRecords(body.csv, body.mapping) : body.rows!;
    reply.status(201);
    return stage(request, body.kind, body.source, records, body.mapping, body.default_market);
  });

  /** NHTSA vPIC: makes × model years × vehicle types → one model row per vPIC model, with the years it appears in. */
  server.post('/sources/vpic/preview', async (request, reply) => {
    const body = z.object({
      makes: z.array(z.string().trim().min(2).max(60).regex(/^[A-Za-z0-9 .&'-]+$/)).min(1).max(10),
      year_from: z.number().int().min(1981).max(new Date().getFullYear() + 1).default(new Date().getFullYear() - 14),
      year_to: z.number().int().min(1981).max(new Date().getFullYear() + 1).default(new Date().getFullYear()),
    }).refine(b => b.year_to >= b.year_from && b.year_to - b.year_from <= 30, 'Up to 31 model years at a time').parse(request.body);
    const jobs: { make: string; year: number; type: string; cls: string }[] = [];
    for (const make of body.makes) for (let y = body.year_from; y <= body.year_to; y++) for (const [type, cls] of VPIC_TYPES) jobs.push({ make, year: y, type, cls });
    const found = new Map<string, { make: string; model: string; cls: string; years: Set<number>; id: number }>();
    const failures: string[] = [];
    await pool(jobs, 8, async j => {
      try {
        const data = await fetchJson(`https://vpic.nhtsa.dot.gov/api/vehicles/GetModelsForMakeYear/make/${encodeURIComponent(j.make)}/modelyear/${j.year}/vehicletype/${j.type}?format=json`);
        for (const r of data.Results ?? []) {
          const key = `${r.Model_ID}:${j.cls}`;
          const e = found.get(key) ?? { make: String(r.Make_Name).trim(), model: String(r.Model_Name).trim(), cls: j.cls, years: new Set<number>(), id: r.Model_ID };
          e.years.add(j.year); found.set(key, e);
        }
      } catch (e: any) { failures.push(`${j.make} ${j.year} ${j.type}: ${e.message}`); }
    });
    if (failures.length === jobs.length) throw new HttpError(502, `vPIC could not be reached (${failures[0]})`);
    const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
    const rows = [...found.values()].map(e => ({
      asset_class: e.cls, make: titleCase(e.make), model: e.model, market: 'US (NHTSA vPIC)',
      prod_year_from: Math.min(...e.years), prod_year_to: Math.max(...e.years), source_record_id: `vpic:${e.id}:${e.cls}`,
    }));
    reply.status(201);
    const staged = await stage(request, 'models', { ...VPIC_SOURCE, effective_date: new Date().toISOString().slice(0, 10) }, rows, {}, 'US (NHTSA vPIC)');
    return { ...staged, requests: jobs.length, failed_requests: failures.length, failures: failures.slice(0, 20) };
  });

  server.get('/imports', async (request) => withTenant(T(request), async trx => ({
    imports: await trx.selectFrom('gulax_catalog_imports')
      .select(['id', 'kind', 'source_name', 'license_terms', 'license_url', 'source_url', 'territory', 'effective_date', 'status', 'rows_total', 'rows_inserted',
        'rows_updated', 'rows_unchanged', 'rows_rejected', 'rows_skipped', 'created_at', 'applied_at', 'rolled_back_at'] as any)
      .where('tenant_id', '=', T(request)).orderBy('created_at', 'desc').limit(100).execute(),
  })));

  server.get('/imports/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    return withTenant(T(request), async trx => {
      const b = await trx.selectFrom('gulax_catalog_imports').selectAll().where('tenant_id', '=', T(request)).where('id', '=', id).executeTakeFirst();
      if (!b) throw new HttpError(404, 'Import not found');
      const staged = Array.isArray((b as any).staged_rows) ? (b as any).staged_rows : [];
      return { ...b, staged_rows: undefined, staged_count: staged.length, sample: staged.slice(0, 20) };
    });
  });

  // ── Apply ────────────────────────────────────────────────────────────
  server.post('/imports/:id/apply', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const b = await trx.selectFrom('gulax_catalog_imports').selectAll().where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst() as any;
      if (!b) throw new HttpError(404, 'Import not found');
      if (b.status !== 'preview') throw new HttpError(409, `This import is already ${b.status}`);
      const staged: { row: number; hash: string; value: any }[] = b.staged_rows ?? [];
      const log = (entity: string, entityId: string, action: 'insert' | 'update', before: unknown) =>
        trx.insertInto('gulax_catalog_import_changes').values({ tenant_id: tenantId, batch_id: id, entity, entity_id: entityId, action, before: before == null ? null : JSON.stringify(before) } as any).execute();
      let inserted = 0, updated = 0, unchanged = 0;
      const provenance = { source_name: b.source_name, source_url: b.source_url, effective_date: b.effective_date };

      if (b.kind === 'models') {
        for (const { hash, value: v } of staged as { hash: string; value: ModelRow }[]) {
          const cur = await sql<any>`select * from gulax_model_catalog where tenant_id = ${tenantId} and source_name = ${b.source_name} and source_record_id = ${v.source_record_id} for update`.execute(trx);
          const fields = {
            asset_class: v.asset_class, make: v.make, model: v.model, generation: v.generation, market: v.market, prod_year_from: v.prod_year_from, prod_year_to: v.prod_year_to,
            trim: v.trim, engine_code: v.engine_code, transmission: v.transmission, drivetrain: v.drivetrain, body_type: v.body_type, vin_rule: v.vin_rule,
            source_license: b.license_terms, source_territory: b.territory, source_url: b.source_url, import_batch_id: id, content_hash: hash,
            effective_from: b.effective_date ?? new Date().toISOString().slice(0, 10),
          };
          if (!cur.rows[0]) {
            const ins = await trx.insertInto('gulax_model_catalog' as any).values({ tenant_id: tenantId, source_name: b.source_name, source_record_id: v.source_record_id, ...fields }).returning('id' as any).executeTakeFirstOrThrow() as any;
            await log('model', ins.id, 'insert', null); inserted++;
          } else if (cur.rows[0].content_hash === hash) unchanged++;
          else {
            await trx.updateTable('gulax_model_catalog' as any).set({ ...fields, revision: sql`revision + 1`, updated_at: new Date() } as any).where('id', '=', cur.rows[0].id).execute();
            await log('model', cur.rows[0].id, 'update', cur.rows[0]); updated++;
          }
        }
      } else if (b.kind === 'parts') {
        for (const { hash, value: v } of staged as { hash: string; value: PartRow }[]) {
          const cur = await sql<any>`select * from gulax_parts_catalog where tenant_id = ${tenantId} and source_name = ${b.source_name} and source_record_id = ${v.source_record_id} for update`.execute(trx);
          const fields = {
            sku: v.sku, oem_pn: v.oem_pn, name: v.name, brand: v.brand, asset_class: v.asset_class, category: v.category, unit: v.unit, pack_size: v.pack_size,
            list_price: v.list_price, currency: v.currency, supersedes_pn: v.supersedes_pn, aftermarket_refs: JSON.stringify(v.aftermarket_refs),
            kit_components: JSON.stringify(v.kit_components), serial_controlled: v.serial_controlled, lot_controlled: v.lot_controlled,
            provenance_tier: v.provenance_tier, provenance_issuer: v.provenance_issuer ?? b.source_name, provenance_method: 'catalogue import',
            source_license: b.license_terms, source_url: b.source_url, import_batch_id: id, content_hash: hash, effective_date: b.effective_date,
          };
          let partId: string;
          if (!cur.rows[0]) {
            const ins = await trx.insertInto('gulax_parts_catalog' as any).values({ tenant_id: tenantId, source_name: b.source_name, source_record_id: v.source_record_id, ...fields }).returning('id' as any).executeTakeFirstOrThrow() as any;
            partId = ins.id; await log('part', partId, 'insert', null); inserted++;
          } else if (cur.rows[0].content_hash === hash) { unchanged++; continue; }
          else {
            partId = cur.rows[0].id;
            await trx.updateTable('gulax_parts_catalog' as any).set({ ...fields, revision: sql`revision + 1`, updated_at: new Date() } as any).where('id', '=', partId).execute();
            await log('part', partId, 'update', cur.rows[0]); updated++;
          }
          if (v.image_url) {
            const m = await sql<{ id: string }>`insert into gulax_media_assets (tenant_id, entity_type, entity_id, url, view_type, depicts_exact_item, source, rights, attribution, source_url, import_batch_id)
              values (${tenantId}, 'part', ${partId}, ${v.image_url}, 'general', ${v.image_exact}, ${b.source_name}, ${v.image_rights}, ${v.image_attribution}, ${b.source_url}, ${id})
              on conflict (tenant_id, entity_type, entity_id, url) do nothing returning id`.execute(trx);
            if (m.rows[0]) await log('media', m.rows[0].id, 'insert', null);
          }
        }
        // Supersessions: the part named in supersedes_pn now points at its successor.
        for (const { value: v } of staged as { value: PartRow }[]) {
          if (!v.supersedes_pn) continue;
          const succ = await sql<{ id: string }>`select id from gulax_parts_catalog where tenant_id = ${tenantId} and source_name = ${b.source_name} and source_record_id = ${v.source_record_id}`.execute(trx);
          const olds = await sql<any>`select * from gulax_parts_catalog where tenant_id = ${tenantId} and lower(oem_pn) = lower(${v.supersedes_pn}) and id <> ${succ.rows[0].id} and superseded_by_id is distinct from ${succ.rows[0].id} for update`.execute(trx);
          for (const o of olds.rows) {
            await sql`update gulax_parts_catalog set superseded_by_id = ${succ.rows[0].id}, updated_at = now() where id = ${o.id}`.execute(trx);
            await log('part', o.id, 'update', o);
          }
        }
      } else {
        for (const { value: v } of staged as { value: FitmentRow }[]) {
          const part = await sql<{ id: string }>`select id from gulax_parts_catalog where tenant_id = ${tenantId} and (lower(oem_pn) = lower(${v.part_ref}) or lower(sku) = lower(${v.part_ref})) limit 1`.execute(trx);
          const model = await sql<{ id: string }>`select id from gulax_model_catalog where tenant_id = ${tenantId} and lower(make) = lower(${v.make}) and lower(model) = lower(${v.model})
            and (${v.generation}::text is null or lower(generation) = lower(${v.generation})) and (${v.market}::text is null or lower(market) = lower(${v.market})) limit 1`.execute(trx);
          if (!part.rows[0] || !model.rows[0]) continue;
          const r = await sql<{ id: string; inserted: boolean }>`insert into gulax_part_fitment (tenant_id, part_id, model_catalog_id, engine_code, year_from, year_to, serial_from, serial_to, fits, evidence_note, evidence_source, import_batch_id)
            values (${tenantId}, ${part.rows[0].id}, ${model.rows[0].id}, ${v.engine_code}, ${v.year_from}, ${v.year_to}, ${v.serial_from}, ${v.serial_to}, ${v.fits}, ${v.evidence}, ${b.source_name}, ${id})
            on conflict (tenant_id, part_id, model_catalog_id, coalesce(engine_code, ''), coalesce(year_from, 0), coalesce(year_to, 0), coalesce(serial_from, ''), coalesce(serial_to, ''))
            do update set fits = excluded.fits, evidence_note = excluded.evidence_note, evidence_source = excluded.evidence_source, import_batch_id = excluded.import_batch_id, revision = gulax_part_fitment.revision + 1
            where gulax_part_fitment.fits is distinct from excluded.fits or gulax_part_fitment.evidence_note is distinct from excluded.evidence_note
            returning id, (xmax = 0) as inserted`.execute(trx);
          if (!r.rows[0]) { unchanged++; continue; }
          if (r.rows[0].inserted) { await log('fitment', r.rows[0].id, 'insert', null); inserted++; } else { await log('fitment', r.rows[0].id, 'update', null); updated++; }
        }
      }
      await trx.updateTable('gulax_catalog_imports').set({ status: 'completed', applied_at: new Date(), rows_inserted: inserted, rows_updated: updated, rows_unchanged: unchanged, staged_rows: null } as any)
        .where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      void provenance;
      return { batch_id: id, status: 'completed', inserted, updated, unchanged, rejected: b.rows_rejected };
    });
  });

  // ── Rollback ─────────────────────────────────────────────────────────
  server.post('/imports/:id/rollback', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const b = await trx.selectFrom('gulax_catalog_imports').select(['status']).where('tenant_id', '=', tenantId).where('id', '=', id).forUpdate().executeTakeFirst() as any;
      if (!b) throw new HttpError(404, 'Import not found');
      if (b.status !== 'completed') throw new HttpError(409, b.status === 'preview' ? 'Nothing to undo: this import was never applied' : `This import is ${b.status}`);
      const changes = await sql<any>`select * from gulax_catalog_import_changes where tenant_id = ${tenantId} and batch_id = ${id} order by id desc`.execute(trx);
      // A later applied batch that touched the same records must be undone first.
      const later = await sql<{ batch_id: string }>`select distinct c2.batch_id from gulax_catalog_import_changes c
        join gulax_catalog_import_changes c2 on c2.tenant_id = c.tenant_id and c2.entity = c.entity and c2.entity_id = c.entity_id and c2.id > c.id and c2.batch_id <> c.batch_id
        join gulax_catalog_imports i on i.id = c2.batch_id and i.status = 'completed'
        where c.tenant_id = ${tenantId} and c.batch_id = ${id}`.execute(trx);
      if (later.rows.length) throw new HttpError(409, `A later import changed the same records; undo it first (${later.rows.map(r => r.batch_id).join(', ')})`);
      const table: Record<string, string> = { model: 'gulax_model_catalog', part: 'gulax_parts_catalog', fitment: 'gulax_part_fitment', media: 'gulax_media_assets' };
      let undone = 0;
      for (const c of changes.rows) {
        if (c.action === 'insert') {
          await sql`delete from ${sql.table(table[c.entity])} where tenant_id = ${tenantId} and id = ${c.entity_id}`.execute(trx);
        } else if (c.before) {
          const before = c.before as Record<string, unknown>;
          const cols = Object.keys(before).filter(k => !['id', 'tenant_id', 'created_at'].includes(k));
          const sets = cols.map(k => sql`${sql.ref(k)} = ${typeof before[k] === 'object' && before[k] !== null ? JSON.stringify(before[k]) : before[k]}`);
          await sql`update ${sql.table(table[c.entity])} set ${sql.join(sets)} where tenant_id = ${tenantId} and id = ${c.entity_id}`.execute(trx);
        }
        undone++;
      }
      await trx.updateTable('gulax_catalog_imports').set({ status: 'rolled_back', rolled_back_at: new Date(), rolled_back_by: request.user.sub } as any).where('tenant_id', '=', tenantId).where('id', '=', id).execute();
      return { batch_id: id, status: 'rolled_back', changes_undone: undone };
    });
  });

  // ── Wikimedia Commons: representative, licensed model photos ─────────
  server.post('/models/:id/images/commons', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const { query, limit } = z.object({ query: z.string().trim().min(3).max(120).optional(), limit: z.number().int().min(1).max(6).default(3) }).parse(request.body ?? {});
    const tenantId = T(request);
    const model = await withTenant(tenantId, trx => sql<any>`select id, make, model, generation from gulax_model_catalog where tenant_id = ${tenantId} and id = ${id}`.execute(trx));
    if (!model.rows[0]) throw new HttpError(404, 'Model not found');
    const m = model.rows[0];
    const q = query ?? `${m.make} ${m.model}${m.generation ? ` ${m.generation}` : ''}`;
    const search = await fetchJson(`https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=20&gsrsearch=${encodeURIComponent(`${q} filetype:bitmap`)}&prop=imageinfo&iiprop=url|extmetadata|size|mime&iiurlwidth=1024`);
    const pages: any[] = Object.values(search?.query?.pages ?? {});
    const strip = (h: unknown) => String(h ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const usable = pages.map(p => ({ p, ii: p.imageinfo?.[0], meta: p.imageinfo?.[0]?.extmetadata ?? {} }))
      .filter(({ ii, meta }) => ii && /^image\/(jpeg|png|webp)$/.test(ii.mime) && ii.width >= 600 && FREE_LICENCE.test(strip(meta.LicenseShortName?.value)))
      .slice(0, limit);
    const added: unknown[] = [];
    await withTenant(tenantId, async trx => {
      const batch = await trx.insertInto('gulax_catalog_imports').values({
        tenant_id: tenantId, kind: 'images', source_name: 'Wikimedia Commons', license_terms: 'Per file (recorded on each image)', territory: 'Worldwide',
        source_url: 'https://commons.wikimedia.org/', status: 'completed', applied_at: new Date(), rows_total: pages.length, created_by: request.user.sub,
      } as any).returning('id').executeTakeFirstOrThrow();
      for (const { p, ii, meta } of usable) {
        const r = await sql<{ id: string }>`insert into gulax_media_assets (tenant_id, entity_type, entity_id, url, view_type, depicts_exact_item, source, rights, attribution, source_url, license_url, width, height, import_batch_id)
          values (${tenantId}, 'model', ${id}, ${ii.thumburl ?? ii.url}, 'general', false, 'Wikimedia Commons', ${strip(meta.LicenseShortName?.value)},
            ${strip(meta.Artist?.value).slice(0, 300) || null}, ${ii.descriptionurl}, ${strip(meta.LicenseUrl?.value) || null}, ${ii.thumbwidth ?? ii.width}, ${ii.thumbheight ?? ii.height}, ${batch.id})
          on conflict (tenant_id, entity_type, entity_id, url) do nothing returning id`.execute(trx);
        if (r.rows[0]) {
          await trx.insertInto('gulax_catalog_import_changes').values({ tenant_id: tenantId, batch_id: batch.id, entity: 'media', entity_id: r.rows[0].id, action: 'insert' } as any).execute();
          added.push({ id: r.rows[0].id, title: p.title, rights: strip(meta.LicenseShortName?.value), attribution: strip(meta.Artist?.value) });
        }
      }
      await trx.updateTable('gulax_catalog_imports').set({ rows_inserted: added.length, rows_skipped: pages.length - added.length } as any).where('id', '=', batch.id).execute();
    });
    reply.status(201);
    return { query: q, candidates: pages.length, added, note: 'Representative photos of the model; they do not show a specific vehicle or part.' };
  });

  // ── Browse ───────────────────────────────────────────────────────────
  server.get('/models', async (request) => {
    const q = z.object({
      q: z.string().trim().max(100).optional(), asset_class: z.enum(ASSET_CLASSES).optional(), market: z.string().max(120).optional(),
      year: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
    }).parse(request.query);
    const tenantId = T(request);
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, m => `\\${m}`)}%` : null;
    return withTenant(tenantId, async trx => {
      const rows = await sql<any>`select m.id, m.asset_class, m.make, m.model, m.generation, m.market, m.prod_year_from, m.prod_year_to, m.trim, m.engine_code, m.transmission, m.drivetrain, m.body_type, m.source_name,
          count(*) over()::int as total,
          (select count(*)::int from gulax_media_assets a where a.tenant_id = m.tenant_id and a.entity_type = 'model' and a.entity_id = m.id) as image_count,
          (select count(*)::int from gulax_part_fitment f where f.tenant_id = m.tenant_id and f.model_catalog_id = m.id and f.fits) as fitting_parts,
          (select url from gulax_media_assets a where a.tenant_id = m.tenant_id and a.entity_type = 'model' and a.entity_id = m.id order by a.created_at limit 1) as thumbnail
        from gulax_model_catalog m where m.tenant_id = ${tenantId}
          and (${like}::text is null or (m.make || ' ' || m.model || ' ' || coalesce(m.generation, '')) ilike ${like})
          and (${q.asset_class ?? null}::text is null or m.asset_class = ${q.asset_class ?? null})
          and (${q.market ?? null}::text is null or m.market ilike ${q.market ?? ''})
          and (${q.year ?? null}::int is null or (coalesce(m.prod_year_from, 0) <= ${q.year ?? 0} and coalesce(m.prod_year_to, 9999) >= ${q.year ?? 0}))
        order by m.make, m.model, m.prod_year_from nulls last limit ${q.limit} offset ${q.offset}`.execute(trx);
      return { models: rows.rows.map(({ total: _t, ...r }: any) => r), total: rows.rows[0]?.total ?? 0 };
    });
  });

  server.get('/models/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const m = await sql<any>`select * from gulax_model_catalog where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      if (!m.rows[0]) throw new HttpError(404, 'Model not found');
      const images = await sql<any>`select id, url, view_type, depicts_exact_item, source, rights, attribution, source_url, license_url from gulax_media_assets
        where tenant_id = ${tenantId} and entity_type = 'model' and entity_id = ${id} order by created_at`.execute(trx);
      const fitment = await sql<any>`select f.id as fitment_id, f.fits, f.engine_code, f.year_from, f.year_to, f.serial_from, f.serial_to, f.evidence_note, f.evidence_source, f.revision,
          p.id, p.sku, p.oem_pn, p.name, p.brand, p.category, p.list_price, p.currency, p.provenance_tier, p.provenance_issuer, p.asset_class, p.superseded_by_id, p.product_id
        from gulax_part_fitment f join gulax_parts_catalog p on p.id = f.part_id and p.tenant_id = f.tenant_id
        where f.tenant_id = ${tenantId} and f.model_catalog_id = ${id} order by f.fits desc, p.category, p.name limit 1000`.execute(trx);
      return { model: m.rows[0], images: images.rows, compatible: fitment.rows.filter((r: any) => r.fits), incompatible: fitment.rows.filter((r: any) => !r.fits) };
    });
  });

  /** Search or scan: part number, SKU, aftermarket cross-reference or name. */
  server.get('/parts', async (request) => {
    const q = z.object({ q: z.string().trim().max(120).optional(), scan: z.string().trim().max(120).optional(), category: z.string().max(120).optional(),
      asset_class: z.enum(ASSET_CLASSES).optional(), stocked: z.enum(['1']).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      if (q.scan) {
        const exact = await sql<any>`select p.*, (select count(*)::int from gulax_part_fitment f where f.tenant_id = p.tenant_id and f.part_id = p.id and f.fits) as fits_models
          from gulax_parts_catalog p where p.tenant_id = ${tenantId}
          and (lower(p.oem_pn) = lower(${q.scan}) or lower(p.sku) = lower(${q.scan}) or p.aftermarket_refs @> ${JSON.stringify([q.scan])}::jsonb) limit 20`.execute(trx);
        return { parts: exact.rows, total: exact.rows.length, exact: true };
      }
      const like = q.q ? `%${q.q.replace(/[%_\\]/g, m => `\\${m}`)}%` : null;
      const rows = await sql<any>`select p.id, p.sku, p.oem_pn, p.name, p.brand, p.category, p.list_price, p.currency, p.provenance_tier, p.superseded_by_id, p.product_id, p.source_name,
          p.provenance_issuer, p.asset_class, p.unit, p.pack_size, p.aftermarket_refs, p.serial_controlled, p.lot_controlled, count(*) over()::int as total,
          (select count(*)::int from gulax_part_fitment f where f.tenant_id = p.tenant_id and f.part_id = p.id and f.fits) as fits_models,
          (select url from gulax_media_assets a where a.tenant_id = p.tenant_id and a.entity_type = 'part' and a.entity_id = p.id order by a.created_at limit 1) as thumbnail
        from gulax_parts_catalog p where p.tenant_id = ${tenantId}
          and (${like}::text is null or p.oem_pn ilike ${like} or p.sku ilike ${like} or p.name ilike ${like} or p.aftermarket_refs::text ilike ${like})
          and (${q.category ?? null}::text is null or p.category = ${q.category ?? null})
          and (${q.asset_class ?? null}::text is null or p.asset_class = ${q.asset_class ?? null})
          and (${q.stocked ?? null}::text is null or p.product_id is not null)
        order by p.name limit ${q.limit} offset ${q.offset}`.execute(trx);
      return { parts: rows.rows.map(({ total: _t, ...r }: any) => r), total: rows.rows[0]?.total ?? 0, exact: false };
    });
  });

  server.get('/parts/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const p = await sql<any>`select * from gulax_parts_catalog where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      if (!p.rows[0]) throw new HttpError(404, 'Part not found');
      const part = p.rows[0];
      const [images, fitment, successor, predecessors] = await Promise.all([
        sql<any>`select id, url, view_type, depicts_exact_item, source, rights, attribution, source_url from gulax_media_assets where tenant_id = ${tenantId} and entity_type = 'part' and entity_id = ${id}`.execute(trx),
        sql<any>`select f.fits, f.engine_code, f.year_from, f.year_to, f.serial_from, f.serial_to, f.evidence_note, f.evidence_source, m.id as model_id, m.make, m.model, m.generation, m.market
          from gulax_part_fitment f join gulax_model_catalog m on m.id = f.model_catalog_id and m.tenant_id = f.tenant_id where f.tenant_id = ${tenantId} and f.part_id = ${id} order by f.fits desc, m.make, m.model`.execute(trx),
        part.superseded_by_id ? sql<any>`select id, oem_pn, name from gulax_parts_catalog where tenant_id = ${tenantId} and id = ${part.superseded_by_id}`.execute(trx) : Promise.resolve({ rows: [] as any[] }),
        sql<any>`select id, oem_pn, name from gulax_parts_catalog where tenant_id = ${tenantId} and superseded_by_id = ${id}`.execute(trx),
      ]);
      // What the workshop stocks of it: the linked Hudumika product, by branch/location.
      let stock: unknown[] = [];
      let product: unknown = null;
      if (part.product_id) {
        const pr = await sql<any>`select id, code, name, sale_price, unit, status from products where tenant_id = ${tenantId} and id = ${part.product_id}`.execute(trx);
        product = pr.rows[0] ?? null;
        stock = (await sql<any>`select l.id as location_id, l.name as location, sum(s.qty_on_hand)::float8 as on_hand
          from inventory_items i join inventory_stock_levels s on s.item_id = i.id and s.tenant_id = i.tenant_id
          join inventory_locations l on l.id = s.location_id and l.tenant_id = s.tenant_id
          where i.tenant_id = ${tenantId} and i.product_id = ${part.product_id} group by l.id, l.name having sum(s.qty_on_hand) <> 0 order by 3 desc`.execute(trx)).rows;
      }
      return { part, images: images.rows, fitment: fitment.rows, superseded_by: successor.rows[0] ?? null, supersedes: predecessors.rows, product, stock };
    });
  });

  server.post('/parts/:id/link-product', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const { product_id } = z.object({ product_id: z.string().min(1).max(64).nullable() }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      if (product_id) {
        const pr = await sql`select 1 from products where tenant_id = ${tenantId} and id = ${product_id}`.execute(trx);
        if (!pr.rows.length) throw new HttpError(404, 'Product not found');
      }
      const r = await sql`update gulax_parts_catalog set product_id = ${product_id}, updated_at = now() where tenant_id = ${tenantId} and id = ${id} returning id`.execute(trx);
      if (!r.rows.length) throw new HttpError(404, 'Part not found');
      return { ok: true };
    });
  });

  // ── Records kept by hand ─────────────────────────────────────────────
  // Same checks as an import row. An edit keeps the record's source and import
  // hash, so rerunning an unchanged file leaves the edit alone.
  const LABELS: [RegExp, string][] = [[/\bprod_year_from\b/g, 'First year'], [/\bprod_year_to\b/g, 'Last year'], [/\boem_pn \(part number\)/g, 'Part number'],
    [/\blist_price\b/g, 'List price'], [/\bpack_size\b/g, 'Pack size'], [/\basset_class\b/g, 'Class'],
    [/^verified_genuine can only be set.*$/, 'A part can only become "Verified genuine" through a recorded verification']];
  const checked = <V>(kind: 'models' | 'parts', input: Record<string, unknown>): V => {
    const r = normaliseRow(kind, { ...input, aftermarket_refs: Array.isArray(input.aftermarket_refs) ? input.aftermarket_refs.join(';') : input.aftermarket_refs }, 0);
    if (r.ok) return r.value as V;
    const text = r.errors.map(e => LABELS.reduce((t, [re, l]) => t.replace(re, l), e)).map(e => e[0].toUpperCase() + e.slice(1)).join('. ');
    throw new HttpError(400, text);
  };
  const unique = async <R>(what: string, run: () => Promise<R>): Promise<R> => {
    try { return await run(); } catch (e: any) { if (e?.code === '23505') throw new HttpError(409, what); throw e; }
  };
  const text = (max: number) => z.string().trim().max(max).nullish();
  const modelBody = z.object({
    asset_class: z.enum(ASSET_CLASSES), make: z.string().trim().max(120), model: z.string().trim().max(160), generation: text(120), market: z.string().trim().max(120),
    prod_year_from: z.number().int().nullish(), prod_year_to: z.number().int().nullish(), trim: text(120), engine_code: text(120), transmission: text(120), drivetrain: text(120), body_type: text(120),
  });
  const partBody = z.object({
    oem_pn: z.string().trim().max(120), sku: text(120), name: z.string().trim().max(240), brand: text(120), asset_class: z.enum(ASSET_CLASSES), category: text(120),
    unit: text(20), pack_size: z.number().int().nullish(), list_price: z.number().nullish(), currency: text(3), aftermarket_refs: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
    serial_controlled: z.boolean().default(false), lot_controlled: z.boolean().default(false), provenance_tier: z.enum(PROVENANCE_TIERS).default('unverified'), provenance_issuer: text(200),
  });
  const modelCols = (v: ModelRow) => ({ asset_class: v.asset_class, make: v.make, model: v.model, generation: v.generation, market: v.market, prod_year_from: v.prod_year_from, prod_year_to: v.prod_year_to,
    trim: v.trim, engine_code: v.engine_code, transmission: v.transmission, drivetrain: v.drivetrain, body_type: v.body_type });
  const partCols = (v: PartRow) => ({ oem_pn: v.oem_pn, sku: v.sku, name: v.name, brand: v.brand, asset_class: v.asset_class, category: v.category, unit: v.unit, pack_size: v.pack_size, list_price: v.list_price,
    currency: v.currency, aftermarket_refs: JSON.stringify(v.aftermarket_refs), serial_controlled: v.serial_controlled, lot_controlled: v.lot_controlled });
  const BY_HAND = { source_name: 'Added by hand', source_license: 'Entered by this workspace' };
  const MODEL_EXISTS = 'This model, generation, market and engine is already in the catalogue';
  const PART_EXISTS = 'A part with this SKU is already in the catalogue';

  server.post('/models', async (request, reply) => {
    const v = checked<ModelRow>('models', modelBody.parse(request.body));
    const tenantId = T(request);
    const row = await unique(MODEL_EXISTS, () => withTenant(tenantId, trx => trx.insertInto('gulax_model_catalog' as any)
      .values({ tenant_id: tenantId, ...modelCols(v), ...BY_HAND, source_territory: v.market } as any).returning('id' as any).executeTakeFirstOrThrow()));
    return reply.status(201).send(row);
  });

  server.patch('/models/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const v = checked<ModelRow>('models', modelBody.parse(request.body));
    const tenantId = T(request);
    const row = await unique(MODEL_EXISTS, () => withTenant(tenantId, trx => trx.updateTable('gulax_model_catalog' as any)
      .set({ ...modelCols(v), revision: sql`revision + 1`, updated_at: new Date() } as any).where('tenant_id' as any, '=', tenantId).where('id' as any, '=', id).returning('id' as any).executeTakeFirst()));
    if (!row) throw new HttpError(404, 'Model not found');
    return row;
  });

  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  /** Refuse while something real points at the record; its own fitment and photo links go with it. */
  server.delete('/models/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const m = await sql`select 1 from gulax_model_catalog where tenant_id = ${tenantId} and id = ${id} for update`.execute(trx);
      if (!m.rows.length) throw new HttpError(404, 'Model not found');
      const u = (await sql<{ assets: number; diagrams: number }>`select
        (select count(*)::int from gulax_assets where tenant_id = ${tenantId} and model_catalog_id = ${id}) as assets,
        (select count(*)::int from gulax_diagrams where tenant_id = ${tenantId} and model_catalog_id = ${id}) as diagrams`.execute(trx)).rows[0];
      const used = [u.assets && plural(u.assets, 'asset'), u.diagrams && plural(u.diagrams, 'parts diagram')].filter(Boolean);
      if (used.length) throw new HttpError(409, `This model is used by ${used.join(' and ')}, so it can't be deleted`);
      await sql`delete from gulax_media_assets where tenant_id = ${tenantId} and entity_type = 'model' and entity_id = ${id}`.execute(trx);
      await sql`delete from gulax_model_catalog where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return { ok: true };
    });
  });

  server.post('/parts', async (request, reply) => {
    const v = checked<PartRow>('parts', partBody.parse(request.body));
    const tenantId = T(request);
    const row = await unique(PART_EXISTS, () => withTenant(tenantId, trx => trx.insertInto('gulax_parts_catalog' as any)
      .values({ tenant_id: tenantId, ...partCols(v), ...BY_HAND, provenance_tier: v.provenance_tier, provenance_issuer: v.provenance_issuer, provenance_method: 'entered by hand' } as any)
      .returning('id' as any).executeTakeFirstOrThrow()));
    return reply.status(201).send(row);
  });

  server.patch('/parts/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = partBody.parse(request.body);
    const tenantId = T(request);
    return unique(PART_EXISTS, () => withTenant(tenantId, async trx => {
      const cur = (await sql<any>`select provenance_tier from gulax_parts_catalog where tenant_id = ${tenantId} and id = ${id} for update`.execute(trx)).rows[0];
      if (!cur) throw new HttpError(404, 'Part not found');
      // Nobody can type a part into "verified genuine", or name a verifier on one that already is: leave that record as it stands.
      const keep = body.provenance_tier === 'verified_genuine' && cur.provenance_tier === 'verified_genuine';
      const v = checked<PartRow>('parts', keep ? { ...body, provenance_tier: 'unverified' } : body);
      return trx.updateTable('gulax_parts_catalog' as any)
        .set({ ...partCols(v), ...(keep ? {} : { provenance_tier: v.provenance_tier, provenance_issuer: v.provenance_issuer }), revision: sql`revision + 1`, updated_at: new Date() } as any)
        .where('tenant_id' as any, '=', tenantId).where('id' as any, '=', id).returning('id' as any).executeTakeFirstOrThrow();
    }));
  });

  server.delete('/parts/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const p = await sql`select 1 from gulax_parts_catalog where tenant_id = ${tenantId} and id = ${id} for update`.execute(trx);
      if (!p.rows.length) throw new HttpError(404, 'Part not found');
      const u = (await sql<Record<'lots' | 'fitted' | 'diagrams' | 'recalls' | 'replaces', number>>`select
        (select count(*)::int from gulax_stock_lots where tenant_id = ${tenantId} and part_id = ${id}) as lots,
        (select count(*)::int from gulax_asset_components where tenant_id = ${tenantId} and part_id = ${id}) as fitted,
        (select count(*)::int from gulax_diagram_hotspots h where h.tenant_id = ${tenantId} and (h.part_id = ${id}
          or exists (select 1 from gulax_diagram_hotspot_parts hp where hp.tenant_id = h.tenant_id and hp.hotspot_id = h.id and hp.part_id = ${id}))) as diagrams,
        (select count(*)::int from gulax_recall_campaigns where tenant_id = ${tenantId} and part_id = ${id}) as recalls,
        (select count(*)::int from gulax_parts_catalog where tenant_id = ${tenantId} and superseded_by_id = ${id}) as replaces`.execute(trx)).rows[0];
      const used = [u.lots && plural(u.lots, 'stock lot'), u.fitted && plural(u.fitted, 'fitted component'), u.diagrams && plural(u.diagrams, 'diagram marker'),
        u.recalls && plural(u.recalls, 'recall'), u.replaces && plural(u.replaces, 'older part it replaces', 'older parts it replaces')].filter(Boolean);
      if (used.length) throw new HttpError(409, `This part is used by ${used.join(', ')}, so it can't be deleted`);
      await sql`delete from gulax_media_assets where tenant_id = ${tenantId} and entity_type = 'part' and entity_id = ${id}`.execute(trx);
      await sql`delete from gulax_parts_catalog where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return { ok: true };
    });
  });

  // ── Which part fits which model, kept by hand ────────────────────────
  const fitBody = z.object({
    engine_code: text(120), year_from: z.number().int().min(1885).max(new Date().getFullYear() + 2).nullish(), year_to: z.number().int().min(1885).max(new Date().getFullYear() + 2).nullish(),
    serial_from: text(120), serial_to: text(120), fits: z.boolean().default(true),
    evidence_note: z.string().trim().min(3, 'Say how you know').max(1000),
  });
  const fitCols = (b: z.infer<typeof fitBody>) => {
    if (b.year_from && b.year_to && b.year_to < b.year_from) throw new HttpError(400, 'Last year is before First year');
    return { engine_code: b.engine_code || null, year_from: b.year_from ?? null, year_to: b.year_to ?? null, serial_from: b.serial_from || null, serial_to: b.serial_to || null, fits: b.fits, evidence_note: b.evidence_note };
  };
  const FIT_EXISTS = 'This part is already listed for this model with the same years, engine and serial range';

  server.post('/fitment', async (request, reply) => {
    const { part_id, model_id, ...rest } = fitBody.extend({ part_id: uuid, model_id: uuid }).parse(request.body);
    const tenantId = T(request);
    const row = await unique(FIT_EXISTS, () => withTenant(tenantId, async trx => {
      // Both ends must be this workspace's own records: a foreign key alone doesn't check the tenant.
      const own = await sql`select 1 from gulax_parts_catalog p, gulax_model_catalog m where p.tenant_id = ${tenantId} and p.id = ${part_id} and m.tenant_id = ${tenantId} and m.id = ${model_id}`.execute(trx);
      if (!own.rows.length) throw new HttpError(404, 'That part or model is no longer in the catalogue');
      return trx.insertInto('gulax_part_fitment' as any).values({ tenant_id: tenantId, part_id, model_catalog_id: model_id, ...fitCols(rest), evidence_source: 'Added by hand' } as any)
        .returning('id' as any).executeTakeFirstOrThrow();
    }));
    return reply.status(201).send(row);
  });

  server.patch('/fitment/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const cols = fitCols(fitBody.parse(request.body));
    const tenantId = T(request);
    const row = await unique(FIT_EXISTS, () => withTenant(tenantId, trx => trx.updateTable('gulax_part_fitment' as any)
      .set({ ...cols, revision: sql`revision + 1` } as any).where('tenant_id' as any, '=', tenantId).where('id' as any, '=', id).returning('id' as any).executeTakeFirst()));
    if (!row) throw new HttpError(404, 'That fitment is no longer recorded');
    return row;
  });

  server.delete('/fitment/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    const r = await withTenant(tenantId, trx => sql`delete from gulax_part_fitment where tenant_id = ${tenantId} and id = ${id} returning id`.execute(trx));
    if (!r.rows.length) throw new HttpError(404, 'That fitment is no longer recorded');
    return { ok: true };
  });

  /** Catalogue photos only: pictures of assets and diagrams belong to their own pages. */
  server.delete('/media/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    const r = await withTenant(tenantId, trx => sql`delete from gulax_media_assets where tenant_id = ${tenantId} and id = ${id} and entity_type in ('model', 'part') returning id`.execute(trx));
    if (!r.rows.length) throw new HttpError(404, 'That photo is already gone');
    return { ok: true };
  });

  /** Throw away a checked file that was never applied. An applied one is undone instead. */
  server.delete('/imports/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    const r = await withTenant(tenantId, trx => sql`delete from gulax_catalog_imports where tenant_id = ${tenantId} and id = ${id} and status = 'preview' returning id`.execute(trx));
    if (!r.rows.length) throw new HttpError(409, 'Only an import that was never applied can be discarded');
    return { ok: true };
  });

  /** Measured coverage: what the catalogue holds, by class, manufacturer, market and year span, and how much has photos and fitment. */
  server.get('/coverage', async (request) => {
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const [byClass, byMake, byMarket, byYear, parts, sources] = await Promise.all([
        sql<any>`select asset_class, count(*)::int as models, count(distinct lower(make))::int as manufacturers from gulax_model_catalog where tenant_id = ${tenantId} group by 1 order by 2 desc`.execute(trx),
        sql<any>`select make, asset_class, count(*)::int as models, min(prod_year_from) as year_from, max(prod_year_to) as year_to,
            count(*) filter (where exists (select 1 from gulax_media_assets a where a.tenant_id = m.tenant_id and a.entity_type = 'model' and a.entity_id = m.id))::int as with_images,
            count(*) filter (where exists (select 1 from gulax_part_fitment f where f.tenant_id = m.tenant_id and f.model_catalog_id = m.id))::int as with_fitment
          from gulax_model_catalog m where tenant_id = ${tenantId} group by make, asset_class order by models desc limit 200`.execute(trx),
        sql<any>`select market, count(*)::int as models from gulax_model_catalog where tenant_id = ${tenantId} group by 1 order by 2 desc`.execute(trx),
        sql<any>`select y as year, count(*)::int as models from gulax_model_catalog m, generate_series(coalesce(m.prod_year_from, 0), coalesce(m.prod_year_to, m.prod_year_from, 0)) y
          where m.tenant_id = ${tenantId} and m.prod_year_from is not null group by 1 order by 1`.execute(trx),
        sql<any>`select asset_class, count(*)::int as parts, count(*) filter (where provenance_tier = 'verified_genuine' and nullif(provenance_issuer, '') is not null)::int as verified_genuine,
            count(*) filter (where exists (select 1 from gulax_media_assets a where a.tenant_id = p.tenant_id and a.entity_type = 'part' and a.entity_id = p.id))::int as with_images,
            count(*) filter (where exists (select 1 from gulax_part_fitment f where f.tenant_id = p.tenant_id and f.part_id = p.id))::int as with_fitment,
            count(*) filter (where product_id is not null)::int as stocked
          from gulax_parts_catalog p where tenant_id = ${tenantId} group by 1 order by 2 desc`.execute(trx),
        sql<any>`select source_name, kind, count(*)::int as imports, max(applied_at) as last_applied, sum(rows_inserted)::int as inserted, sum(rows_updated)::int as updated
          from gulax_catalog_imports where tenant_id = ${tenantId} and status = 'completed' group by 1, 2 order by 4 desc nulls last`.execute(trx),
      ]);
      return { by_class: byClass.rows, by_manufacturer: byMake.rows, by_market: byMarket.rows, by_year: byYear.rows, parts: parts.rows, sources: sources.rows,
        note: 'Coverage is what this workspace has imported. It is not a claim about all vehicles or all spares.' };
    });
  });
}
