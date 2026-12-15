import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';

/**
 * Gulax list imports, /v1/gulax/imports (migration 1041).
 *
 * The record of each spreadsheet import into a Gulax list. The rows themselves are written by the Gulax
 * web app through each list's own endpoints (so an imported product is checked exactly like one typed in);
 * this route only keeps the log: what each row did and the values it replaced, which is what an undo needs.
 */

const KINDS = ['products', 'equipment', 'services', 'vehicles'] as const;
const uuid = z.string().uuid();
const T = (r: FastifyRequest) => r.user.tenant_id;

const item = z.object({
  id: z.string().min(1).max(80),
  action: z.enum(['created', 'updated']),
  key: z.string().max(200).default(''),
  label: z.string().max(300).default(''),
  before: z.record(z.string(), z.unknown()).optional(),
});
const failure = z.object({ row: z.number().int().min(1), key: z.string().max(200).default(''), error: z.string().max(500) });

export async function gulaxImportRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));
  server.setErrorHandler((error: any, _req, reply) => {
    if (error?.name === 'ZodError') return reply.status(400).send({ error: error.issues?.[0]?.message ?? 'Validation failed', details: error.issues });
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) server.log.error(error);
    return reply.status(status).send({ error: status < 500 ? error.message : 'Unable to process the request.' });
  });

  // Recent imports for one list (newest first), without the per-row detail.
  server.get('/', async (request) => {
    const q = z.object({ kind: z.enum(KINDS).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }).parse(request.query);
    const tenantId = T(request);
    return withTenant(tenantId, async trx => ({
      imports: (await sql<any>`
        select id, kind, file_name, sheet_name, on_match, status, rows_total, rows_created, rows_updated, rows_skipped, rows_failed,
               created_by_name, created_at, undone_at
          from gulax_list_imports
         where tenant_id = ${tenantId} and (${q.kind ?? null}::text is null or kind = ${q.kind ?? null})
         order by created_at desc limit ${q.limit}`.execute(trx)).rows,
    }));
  });

  server.get('/:id', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    const row = await withTenant(tenantId, async trx =>
      (await sql<any>`select * from gulax_list_imports where tenant_id = ${tenantId} and id = ${id}`.execute(trx)).rows[0]);
    if (!row) return reply.status(404).send({ error: 'Import not found' });
    return { import: row };
  });

  // Record an import once its rows have been written.
  server.post('/', async (request, reply) => {
    const b = z.object({
      kind: z.enum(KINDS),
      file_name: z.string().trim().min(1).max(200),
      sheet_name: z.string().trim().max(120).optional().nullable(),
      on_match: z.enum(['update', 'skip']).default('update'),
      rows_total: z.number().int().min(0).max(100000),
      rows_skipped: z.number().int().min(0).max(100000).default(0),
      items: z.array(item).max(5000),
      failures: z.array(failure).max(5000).default([]),
    }).parse(request.body);
    const tenantId = T(request);
    const created = b.items.filter(i => i.action === 'created').length;
    const updated = b.items.length - created;
    const row = await withTenant(tenantId, async trx => (await sql<any>`
      insert into gulax_list_imports (tenant_id, kind, file_name, sheet_name, on_match, rows_total, rows_created, rows_updated, rows_skipped, rows_failed,
        items, failures, created_by, created_by_name)
      values (${tenantId}, ${b.kind}, ${b.file_name}, ${b.sheet_name ?? null}, ${b.on_match}, ${b.rows_total}, ${created}, ${updated}, ${b.rows_skipped},
        ${b.failures.length}, ${JSON.stringify(b.items)}::jsonb, ${JSON.stringify(b.failures)}::jsonb, ${request.user.sub},
        ${request.user.name || request.user.email || null})
      returning id, kind, status, rows_total, rows_created, rows_updated, rows_skipped, rows_failed, created_at`.execute(trx)).rows[0]);
    reply.status(201);
    return { import: row };
  });

  // Claim an import for undoing, so two people pressing Undo at once can't both reverse it. A claim
  // left behind by a crashed undo can be taken again after ten minutes. Returns the rows to reverse.
  server.post('/:id/undo', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = T(request);
    const row = await withTenant(tenantId, async trx => (await sql<any>`
      update gulax_list_imports set status = 'undoing', undo_started_at = now()
       where tenant_id = ${tenantId} and id = ${id}
         and (status = 'applied' or (status = 'undoing' and undo_started_at < now() - interval '10 minutes'))
      returning id, kind, items`.execute(trx)).rows[0]);
    if (!row) return reply.status(409).send({ error: 'This import is already undone, or being undone' });
    return { import: row };
  });

  // Finish an undo, with what happened to each row the import had written.
  server.post('/:id/undone', async (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params);
    const b = z.object({
      results: z.array(z.object({ id: z.string().min(1).max(80), ok: z.boolean(), error: z.string().max(500).optional() })).max(5000),
    }).parse(request.body);
    const tenantId = T(request);
    const all = b.results.every(r => r.ok);
    const row = await withTenant(tenantId, async trx => (await sql<any>`
      update gulax_list_imports
         set status = ${all ? 'undone' : 'partly_undone'}, undo_items = ${JSON.stringify(b.results)}::jsonb, undone_at = now(), undone_by = ${request.user.sub}
       where tenant_id = ${tenantId} and id = ${id} and status = 'undoing'
      returning id, status, undone_at`.execute(trx)).rows[0]);
    if (!row) return reply.status(409).send({ error: 'This import is not being undone' });
    return { import: row };
  });
}
