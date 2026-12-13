import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { STARTER_DIAGRAMS, STARTER_RIGHTS, assertSafeSvg } from '../lib/gereji-diagram-starters.js';

/**
 * Gulax parts diagrams (migrations 943 + 950), /v1/gereji/diagrams.
 * Lifecycle: draft → published; publishing archives the previous published
 * revision, which stays readable forever (completed work may cite it).
 * Regions are rectangles/circles/polygons in percent of the artwork. A
 * generic diagram never asserts fitment: its regions are labelled, and part
 * fitment shown in the viewer comes only from the catalogue's fitment
 * records for the model the user selected.
 */

const MANAGE = ['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN'];
const ASSET_CLASSES = ['car', 'motorcycle', 'commercial', 'trailer', 'tractor', 'implement', 'plant', 'boat', 'yacht', 'aircraft', 'generator', 'engine', 'component'] as const;
const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;
class HttpError extends Error { constructor(public statusCode: number, message: string) { super(message); } }

const pct = z.number().min(0).max(100);
const shape = z.discriminatedUnion('shape_type', [
  z.object({ shape_type: z.literal('rect'), coords_rel: z.object({ x: pct, y: pct, w: pct, h: pct }).refine(c => c.x + c.w <= 100.01 && c.y + c.h <= 100.01, 'Region runs off the artwork') }),
  z.object({ shape_type: z.literal('circle'), coords_rel: z.object({ x: pct, y: pct, r: z.number().min(0.5).max(50) }) }),
  z.object({ shape_type: z.literal('polygon'), coords_rel: z.object({ points: z.array(z.tuple([pct, pct])).min(3).max(64) }) }),
]);
const hotspotSchema = z.object({
  region_key: z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9_-]+$/),
  label: z.string().trim().min(1).max(200),
  assembly_name: z.string().trim().min(1).max(200),
  child_diagram_code: z.string().trim().max(80).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  z_order: z.number().int().min(0).max(1000).default(0),
  parts: z.array(z.object({
    part_id: uuid, role: z.enum(['assembly', 'component', 'consumable', 'fastener']).default('component'),
    quantity: z.number().positive().max(10000).default(1), position: z.string().max(60).nullable().optional(),
  })).max(200).default([]),
}).and(shape);

const metaSchema = z.object({
  title: z.string().trim().min(2).max(300),
  asset_class: z.enum(ASSET_CLASSES),
  view_type: z.string().trim().min(2).max(60),
  is_generic: z.boolean(),
  artwork_svg: z.string().max(2_000_000).optional(),
  artwork_url: z.string().max(2000).refine(v => /^https:\/\//.test(v) || /^\/uploads\/[A-Za-z0-9._-]+$/.test(v), 'Artwork must be an https link or an uploaded file').optional(),
  rights_label: z.string().trim().min(5).max(1000),
  rights_source: z.string().trim().max(1000).nullable().optional(),
  applies_to: z.array(z.object({ model_id: uuid, year_from: z.number().int().optional(), year_to: z.number().int().optional(), serial_from: z.string().max(60).optional(), serial_to: z.string().max(60).optional() })).max(200).default([]),
  parent_diagram_code: z.string().trim().max(80).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
});

export async function gerejiDiagramsRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gereji'));
  server.addHook('preHandler', async (request, reply) => {
    const isUse = request.method === 'POST' && /\/uses$/.test(request.url.split('?')[0]);
    if (request.method !== 'GET' && !isUse && !MANAGE.includes(String(request.user.role))) return reply.status(403).send({ error: 'Editing diagrams needs a manager or above' });
  });
  server.setErrorHandler((error: any, _req, reply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: 'Validation failed', details: error.issues });
    if (error?.code === '23505') return reply.status(409).send({ error: 'A draft or a revision with that code already exists' });
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) server.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to process the request.' });
  });

  async function loadDiagram(trx: any, tenantId: string, id: string, lock = false) {
    const r = await sql<any>`select * from gereji_diagrams where tenant_id = ${tenantId} and id = ${id} ${lock ? sql`for update` : sql``}`.execute(trx);
    if (!r.rows[0]) throw new HttpError(404, 'Diagram not found');
    return r.rows[0];
  }

  async function writeHotspots(trx: any, tenantId: string, diagram: any, hotspots: z.infer<typeof hotspotSchema>[]) {
    const keys = new Set<string>();
    for (const h of hotspots) { if (keys.has(h.region_key)) throw new HttpError(400, `Region ${h.region_key} appears twice`); keys.add(h.region_key); }
    const partIds = [...new Set(hotspots.flatMap(h => h.parts.map(p => p.part_id)))];
    if (partIds.length) {
      const found = await sql<{ id: string }>`select id from gereji_parts_catalog where tenant_id = ${tenantId} and id = any(${partIds})`.execute(trx);
      if (found.rows.length !== partIds.length) throw new HttpError(404, 'A mapped part is not in this workspace’s catalogue');
    }
    await sql`delete from gereji_diagram_hotspots where tenant_id = ${tenantId} and diagram_id = ${diagram.id}`.execute(trx);
    for (const h of hotspots) {
      const ins = await sql<{ id: string }>`insert into gereji_diagram_hotspots (tenant_id, diagram_id, revision, region_key, label, assembly_name, shape_type, coords_rel, part_id, child_diagram_code, fitment_confirmed, z_order, notes)
        values (${tenantId}, ${diagram.id}, ${diagram.revision}, ${h.region_key}, ${h.label}, ${h.assembly_name}, ${h.shape_type}, ${JSON.stringify(h.coords_rel)}::jsonb,
          ${h.parts[0]?.part_id ?? null}, ${h.child_diagram_code ?? null}, false, ${h.z_order}, ${h.notes ?? null}) returning id`.execute(trx);
      for (const [i, p] of h.parts.entries()) {
        await sql`insert into gereji_diagram_hotspot_parts (tenant_id, hotspot_id, part_id, role, quantity, position, sort_order)
          values (${tenantId}, ${ins.rows[0].id}, ${p.part_id}, ${p.role}, ${p.quantity}, ${p.position ?? null}, ${i})`.execute(trx);
      }
    }
  }

  // ── List / coverage ──────────────────────────────────────────────────
  server.get('/', async (request) => {
    const q = z.object({ asset_class: z.enum(ASSET_CLASSES).optional(), model_id: uuid.optional(), include_drafts: z.coerce.boolean().default(false) }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const rows = await sql<any>`select d.id, d.code, d.title, d.asset_class, d.view_type, d.is_generic, d.revision, d.status, d.published_at, d.rights_label, d.parent_diagram_code, d.applies_to,
          (select count(*)::int from gereji_diagram_hotspots h where h.tenant_id = d.tenant_id and h.diagram_id = d.id) as regions,
          (select count(*)::int from gereji_diagram_hotspot_parts hp join gereji_diagram_hotspots h on h.id = hp.hotspot_id where h.tenant_id = d.tenant_id and h.diagram_id = d.id) as mapped_parts,
          exists (select 1 from gereji_diagrams x where x.tenant_id = d.tenant_id and lower(x.code) = lower(d.code) and x.status = 'draft') as has_draft
        from gereji_diagrams d where d.tenant_id = ${tenantId}
          and (d.status = 'published' or (${q.include_drafts} and d.status = 'draft' and not exists (select 1 from gereji_diagrams p where p.tenant_id = d.tenant_id and lower(p.code) = lower(d.code) and p.status = 'published')))
          and (${q.asset_class ?? null}::text is null or d.asset_class = ${q.asset_class ?? null})
          and (${q.model_id ?? null}::uuid is null or d.is_generic or d.applies_to @> ${JSON.stringify([{ model_id: q.model_id ?? '' }])}::jsonb)
        order by d.asset_class, d.parent_diagram_code nulls first, d.code`.execute(trx);
      return { diagrams: rows.rows };
    });
  });

  server.get('/coverage', async (request) => withTenant(T(request), async trx => ({
    by_class: (await sql<any>`select c.asset_class,
        count(d.id) filter (where d.status = 'published')::int as published,
        count(d.id) filter (where d.status = 'published' and not d.is_generic)::int as model_specific,
        count(d.id) filter (where d.status = 'draft')::int as drafts
      from unnest(${[...ASSET_CLASSES]}::text[]) as c(asset_class) left join gereji_diagrams d on d.asset_class = c.asset_class and d.tenant_id = ${T(request)}
      group by c.asset_class order by published desc, c.asset_class`.execute(trx)).rows,
  })));

  /** Install the generic starter diagrams (idempotent: codes that exist are left alone). */
  server.post('/starters', async (request, reply) => {
    const tenantId = T(request);
    const installed: string[] = [];
    await withTenant(tenantId, async trx => {
      for (const s of STARTER_DIAGRAMS) {
        const exists = await sql`select 1 from gereji_diagrams where tenant_id = ${tenantId} and lower(code) = lower(${s.code})`.execute(trx);
        if (exists.rows.length) continue;
        assertSafeSvg(s.svg);
        const d = await sql<any>`insert into gereji_diagrams (tenant_id, code, title, asset_class, view_type, is_generic, artwork_kind, artwork_svg, rights_label, rights_source, revision, status, published_at, parent_diagram_code, created_by, published_by)
          values (${tenantId}, ${s.code}, ${s.title}, ${s.asset_class}, ${s.view_type}, true, 'svg', ${s.svg}, ${STARTER_RIGHTS}, 'Hudumika', 1, 'published', now(), ${s.parent ?? null}, ${request.user.sub}, ${request.user.sub}) returning *`.execute(trx);
        await writeHotspots(trx, tenantId, d.rows[0], s.regions.map((r, i) => ({ region_key: r.key, label: r.label, assembly_name: r.assembly, child_diagram_code: r.child ?? null, z_order: i, parts: [], shape_type: 'rect' as const, coords_rel: { x: r.x, y: r.y, w: r.w, h: r.h } })));
        installed.push(s.code);
      }
    });
    reply.status(201);
    return { installed, skipped: STARTER_DIAGRAMS.length - installed.length };
  });

  // ── One revision, for the viewer ─────────────────────────────────────
  server.get('/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const { model_id } = z.object({ model_id: uuid.optional() }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const d = await loadDiagram(trx, tenantId, id);
      const hotspots = await sql<any>`select id, region_key, label, assembly_name, shape_type, coords_rel, child_diagram_code, z_order, notes from gereji_diagram_hotspots
        where tenant_id = ${tenantId} and diagram_id = ${id} order by z_order, region_key`.execute(trx);
      const parts = await sql<any>`select hp.hotspot_id, hp.role, hp.quantity, hp.position, hp.sort_order,
          p.id as part_id, p.sku, p.oem_pn, p.name, p.brand, p.list_price, p.currency, p.provenance_tier, p.superseded_by_id, p.product_id, p.aftermarket_refs,
          (select url from gereji_media_assets a where a.tenant_id = p.tenant_id and a.entity_type = 'part' and a.entity_id = p.id order by a.created_at limit 1) as image_url,
          (select bool_or(f.fits) from gereji_part_fitment f where f.tenant_id = p.tenant_id and f.part_id = p.id and f.model_catalog_id = ${model_id ?? null}::uuid and f.fits) as fits_model,
          (select bool_or(not f.fits) from gereji_part_fitment f where f.tenant_id = p.tenant_id and f.part_id = p.id and f.model_catalog_id = ${model_id ?? null}::uuid) as excluded_for_model,
          (select string_agg(distinct f.evidence_note, '; ') from gereji_part_fitment f where f.tenant_id = p.tenant_id and f.part_id = p.id and f.model_catalog_id = ${model_id ?? null}::uuid) as fitment_evidence,
          (select coalesce(sum(s.qty_on_hand), 0)::float8 from inventory_items i join inventory_stock_levels s on s.item_id = i.id and s.tenant_id = i.tenant_id
            where i.tenant_id = p.tenant_id and i.product_id = p.product_id) as on_hand,
          (select sale_price from products pr where pr.tenant_id = p.tenant_id and pr.id = p.product_id) as sale_price
        from gereji_diagram_hotspot_parts hp
        join gereji_diagram_hotspots h on h.id = hp.hotspot_id and h.tenant_id = hp.tenant_id
        join gereji_parts_catalog p on p.id = hp.part_id and p.tenant_id = hp.tenant_id
        where hp.tenant_id = ${tenantId} and h.diagram_id = ${id} order by hp.sort_order`.execute(trx);
      const children = await sql<any>`select id, code, title from gereji_diagrams where tenant_id = ${tenantId} and status = 'published'
        and lower(code) = any(${hotspots.rows.map((h: any) => (h.child_diagram_code ?? '').toLowerCase()).filter(Boolean)})`.execute(trx);
      const parent = d.parent_diagram_code ? (await sql<any>`select id, code, title from gereji_diagrams where tenant_id = ${tenantId} and status = 'published' and lower(code) = lower(${d.parent_diagram_code})`.execute(trx)).rows[0] ?? null : null;
      const model = model_id ? (await sql<any>`select id, make, model, generation, market, prod_year_from, prod_year_to from gereji_model_catalog where tenant_id = ${tenantId} and id = ${model_id}`.execute(trx)).rows[0] ?? null : null;
      const childByCode = new Map(children.rows.map((c: any) => [c.code.toLowerCase(), c]));
      return {
        diagram: d, model, parent,
        hotspots: hotspots.rows.map((h: any) => ({
          ...h, child: h.child_diagram_code ? childByCode.get(h.child_diagram_code.toLowerCase()) ?? null : null,
          parts: parts.rows.filter((p: any) => p.hotspot_id === h.id).map((p: any) => ({
            ...p, hotspot_id: undefined,
            // Fitment for the selected model comes only from catalogue fitment records.
            fitment: !model_id ? 'no_model_selected' : p.fits_model ? 'fits' : p.excluded_for_model ? 'does_not_fit' : 'unconfirmed',
          })),
        })),
      };
    });
  });

  server.get('/:id/revisions', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const d = await loadDiagram(trx, tenantId, id);
      const revs = await sql<any>`select d.id, d.revision, d.status, d.published_at, d.updated_at, u.name as published_by_name,
          (select count(*)::int from gereji_diagram_revision_uses x where x.tenant_id = d.tenant_id and x.diagram_id = d.id) as uses
        from gereji_diagrams d left join users u on u.id = d.published_by and u.tenant_id = d.tenant_id
        where d.tenant_id = ${tenantId} and lower(d.code) = lower(${d.code}) order by d.revision desc`.execute(trx);
      return { code: d.code, revisions: revs.rows };
    });
  });

  // ── Editing ──────────────────────────────────────────────────────────
  server.post('/', async (request, reply) => {
    const body = metaSchema.extend({ code: z.string().trim().min(2).max(80).regex(/^[A-Za-z0-9_-]+$/) }).parse(request.body);
    if (!body.artwork_svg && !body.artwork_url) throw new HttpError(400, 'Add the artwork: an SVG or an uploaded image');
    if (body.artwork_svg) assertSafeSvg(body.artwork_svg);
    if (body.is_generic && body.applies_to.length) throw new HttpError(400, 'A generic diagram applies to no specific model');
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const exists = await sql`select 1 from gereji_diagrams where tenant_id = ${tenantId} and lower(code) = lower(${body.code})`.execute(trx);
      if (exists.rows.length) throw new HttpError(409, `Diagram ${body.code} exists; start a new revision of it instead`);
      await assertModels(trx, tenantId, body.applies_to.map(a => a.model_id));
      const d = await sql<any>`insert into gereji_diagrams (tenant_id, code, title, asset_class, view_type, is_generic, artwork_kind, artwork_svg, artwork_url, rights_label, rights_source, applies_to, parent_diagram_code, notes, revision, status, created_by)
        values (${tenantId}, ${body.code}, ${body.title}, ${body.asset_class}, ${body.view_type}, ${body.is_generic}, ${body.artwork_svg ? 'svg' : 'image'}, ${body.artwork_svg ?? ''}, ${body.artwork_url ?? null},
          ${body.rights_label}, ${body.rights_source ?? null}, ${JSON.stringify(body.applies_to)}::jsonb, ${body.parent_diagram_code ?? null}, ${body.notes ?? null}, 1, 'draft', ${request.user.sub}) returning *`.execute(trx);
      reply.status(201);
      return { diagram: d.rows[0] };
    });
  });

  async function assertModels(trx: any, tenantId: string, ids: string[]) {
    if (!ids.length) return;
    const found = await sql<{ id: string }>`select id from gereji_model_catalog where tenant_id = ${tenantId} and id = any(${ids})`.execute(trx);
    if (found.rows.length !== new Set(ids).size) throw new HttpError(404, 'An applicable model is not in this workspace’s catalogue');
  }

  /** Start the next revision as a draft copy of this one (regions and parts included). */
  server.post('/:id/revise', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const src = await loadDiagram(trx, tenantId, id, true);
      const draft = await sql<any>`select id from gereji_diagrams where tenant_id = ${tenantId} and lower(code) = lower(${src.code}) and status = 'draft'`.execute(trx);
      if (draft.rows[0]) { reply.status(200); return { diagram: await loadDiagram(trx, tenantId, draft.rows[0].id), existing: true }; }
      const max = await sql<{ r: number }>`select max(revision)::int as r from gereji_diagrams where tenant_id = ${tenantId} and lower(code) = lower(${src.code})`.execute(trx);
      const d = await sql<any>`insert into gereji_diagrams (tenant_id, code, title, asset_class, view_type, model_catalog_id, is_generic, artwork_kind, artwork_svg, artwork_url, artwork_width, artwork_height,
          rights_label, rights_source, applies_to, parent_diagram_code, notes, revision, status, created_by)
        select tenant_id, code, title, asset_class, view_type, model_catalog_id, is_generic, artwork_kind, artwork_svg, artwork_url, artwork_width, artwork_height,
          rights_label, rights_source, applies_to, parent_diagram_code, notes, ${Number(max.rows[0].r) + 1}, 'draft', ${request.user.sub}
        from gereji_diagrams where id = ${id} returning *`.execute(trx);
      const nd = d.rows[0];
      const hs = await sql<any>`select * from gereji_diagram_hotspots where tenant_id = ${tenantId} and diagram_id = ${id} order by z_order`.execute(trx);
      for (const h of hs.rows) {
        const ins = await sql<{ id: string }>`insert into gereji_diagram_hotspots (tenant_id, diagram_id, revision, region_key, label, assembly_name, shape_type, coords_rel, part_id, child_diagram_code, fitment_confirmed, z_order, notes)
          values (${tenantId}, ${nd.id}, ${nd.revision}, ${h.region_key}, ${h.label}, ${h.assembly_name}, ${h.shape_type}, ${JSON.stringify(h.coords_rel)}::jsonb, ${h.part_id}, ${h.child_diagram_code}, false, ${h.z_order}, ${h.notes}) returning id`.execute(trx);
        await sql`insert into gereji_diagram_hotspot_parts (tenant_id, hotspot_id, part_id, role, quantity, position, sort_order)
          select tenant_id, ${ins.rows[0].id}, part_id, role, quantity, position, sort_order from gereji_diagram_hotspot_parts where tenant_id = ${tenantId} and hotspot_id = ${h.id}`.execute(trx);
      }
      reply.status(201);
      return { diagram: nd, existing: false };
    });
  });

  server.patch('/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = metaSchema.partial().parse(request.body);
    if (body.artwork_svg) assertSafeSvg(body.artwork_svg);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const d = await loadDiagram(trx, tenantId, id, true);
      if (d.status !== 'draft') throw new HttpError(409, 'Only a draft can be edited; start a new revision');
      const isGeneric = body.is_generic ?? d.is_generic;
      const applies = body.applies_to ?? d.applies_to ?? [];
      if (isGeneric && applies.length) throw new HttpError(400, 'A generic diagram applies to no specific model');
      if (body.applies_to) await assertModels(trx, tenantId, body.applies_to.map(a => a.model_id));
      const set: Record<string, unknown> = { ...body, updated_at: new Date() };
      if (body.applies_to) set.applies_to = JSON.stringify(body.applies_to);
      if (body.artwork_svg) { set.artwork_kind = 'svg'; set.artwork_url = null; }
      else if (body.artwork_url) { set.artwork_kind = 'image'; set.artwork_svg = ''; }
      const cols = Object.keys(set);
      await sql`update gereji_diagrams set ${sql.join(cols.map(k => k === 'applies_to' ? sql`applies_to = ${set[k]}::jsonb` : sql`${sql.ref(k)} = ${set[k]}`))} where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return { diagram: await loadDiagram(trx, tenantId, id) };
    });
  });

  server.put('/:id/hotspots', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const { hotspots } = z.object({ hotspots: z.array(hotspotSchema).max(500) }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const d = await loadDiagram(trx, tenantId, id, true);
      if (d.status !== 'draft') throw new HttpError(409, 'Only a draft can be edited; start a new revision');
      await writeHotspots(trx, tenantId, d, hotspots);
      return { ok: true, regions: hotspots.length };
    });
  });

  server.post('/:id/publish', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const d = await loadDiagram(trx, tenantId, id, true);
      if (d.status === 'published') return { diagram: d, already: true };
      if (d.status !== 'draft') throw new HttpError(409, 'Only a draft can be published');
      const regions = await sql<{ n: number }>`select count(*)::int as n from gereji_diagram_hotspots where tenant_id = ${tenantId} and diagram_id = ${id}`.execute(trx);
      if (!regions.rows[0].n) throw new HttpError(409, 'Draw at least one region before publishing');
      if (!d.artwork_svg && !d.artwork_url) throw new HttpError(409, 'Add the artwork before publishing');
      await sql`update gereji_diagrams set status = 'archived', updated_at = now() where tenant_id = ${tenantId} and lower(code) = lower(${d.code}) and status = 'published'`.execute(trx);
      await sql`update gereji_diagrams set status = 'published', published_at = now(), published_by = ${request.user.sub}, updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return { diagram: await loadDiagram(trx, tenantId, id), already: false };
    });
  });

  /** Discard a draft revision. Drafts something was already quoted or booked from are kept. */
  server.delete('/:id', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const d = await loadDiagram(trx, tenantId, id, true);
      if (d.status !== 'draft') throw new HttpError(409, 'Only a draft can be discarded; withdraw a published diagram instead');
      const used = await sql`select 1 from gereji_diagram_revision_uses where tenant_id = ${tenantId} and diagram_id = ${id} limit 1`.execute(trx);
      if (used.rows.length) throw new HttpError(409, 'Work was already recorded against this draft, so it is kept');
      await sql`delete from gereji_diagrams where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return { deleted: true };
    });
  });

  /** Withdraw the published revision. It stays on the quotes and jobs that used it. */
  server.post('/:id/archive', async (request) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      const d = await loadDiagram(trx, tenantId, id, true);
      if (d.status === 'archived') return { diagram: d, already: true };
      if (d.status !== 'published') throw new HttpError(409, 'Only a published diagram can be withdrawn; discard a draft instead');
      await sql`update gereji_diagrams set status = 'archived', updated_at = now() where tenant_id = ${tenantId} and id = ${id}`.execute(trx);
      return { diagram: await loadDiagram(trx, tenantId, id), already: false };
    });
  });

  /** Record that a quote, job, reservation or calculation came from this revision (any staff role). */
  server.post('/:id/uses', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({ hotspot_id: uuid.optional(), part_id: uuid.optional(), used_for: z.enum(['estimate', 'job_card', 'reservation', 'calculation', 'order']), reference_id: z.string().min(1).max(100) }).parse(request.body);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => {
      await loadDiagram(trx, tenantId, id);
      const r = await sql<{ id: string }>`insert into gereji_diagram_revision_uses (tenant_id, diagram_id, hotspot_id, part_id, used_for, reference_id, created_by)
        values (${tenantId}, ${id}, ${body.hotspot_id ?? null}, ${body.part_id ?? null}, ${body.used_for}, ${body.reference_id}, ${request.user.sub}) returning id`.execute(trx);
      reply.status(201);
      return { id: r.rows[0].id };
    });
  });
}
