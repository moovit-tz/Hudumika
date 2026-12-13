import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql, type Transaction } from 'kysely';
import { withTenant } from '../db/client.js';
import { BUILT_IN_INDUSTRIES } from '../lib/industry-templates.js';
import { getStarterServicesForIndustry } from '../lib/industry-services.js';

const uuid = z.string().uuid();
const MANAGER_ROLES = new Set(['OWNER', 'SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE']);
const canManageServices = (user?: { role?: string }) =>
  MANAGER_ROLES.has(String(user?.role ?? '').toUpperCase());

function normalizeServiceCode(raw: string | undefined, industryKey: string, name: string): string {
  if (raw && raw.trim().length > 0) {
    return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-').slice(0, 40);
  }
  const indPrefix = industryKey.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'SVC';
  const namePrefix = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'ITEM';
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${indPrefix}-${namePrefix}-${suffix}`;
}

async function seedIndustryCatalog(
  trx: Transaction<any>,
  tenantId: string,
  actorId: string | undefined,
  industryKey: string,
  currency: string,
  overwriteExisting = false,
): Promise<number> {
  const seeds = getStarterServicesForIndustry(industryKey);
  let inserted = 0;
  for (const s of seeds) {
    const res = overwriteExisting
      ? await sql<{ id: string }>`
          INSERT INTO gereji_service_catalog (
            tenant_id, industry_key, service_code, category, name, description,
            line_type, unit_label, currency, default_price, cost_price,
            estimated_hours, is_taxable, is_active, is_default_preset, sort_order, created_by
          ) VALUES (
            ${tenantId}::uuid, ${industryKey}, ${s.service_code}, ${s.category}, ${s.name}, ${s.description},
            ${s.line_type}, ${s.unit_label}, ${currency}, ${s.default_price}, ${s.cost_price},
            ${s.estimated_hours}, ${s.is_taxable}, true, true, ${s.sort_order}, ${actorId ?? null}::uuid
          )
          ON CONFLICT (tenant_id, industry_key, service_code)
          DO UPDATE SET
            category = EXCLUDED.category,
            name = EXCLUDED.name,
            description = EXCLUDED.description,
            line_type = EXCLUDED.line_type,
            unit_label = EXCLUDED.unit_label,
            default_price = EXCLUDED.default_price,
            cost_price = EXCLUDED.cost_price,
            estimated_hours = EXCLUDED.estimated_hours,
            is_taxable = EXCLUDED.is_taxable,
            sort_order = EXCLUDED.sort_order,
            updated_at = now()
          RETURNING id
        `.execute(trx)
      : await sql<{ id: string }>`
          INSERT INTO gereji_service_catalog (
            tenant_id, industry_key, service_code, category, name, description,
            line_type, unit_label, currency, default_price, cost_price,
            estimated_hours, is_taxable, is_active, is_default_preset, sort_order, created_by
          ) VALUES (
            ${tenantId}::uuid, ${industryKey}, ${s.service_code}, ${s.category}, ${s.name}, ${s.description},
            ${s.line_type}, ${s.unit_label}, ${currency}, ${s.default_price}, ${s.cost_price},
            ${s.estimated_hours}, ${s.is_taxable}, true, true, ${s.sort_order}, ${actorId ?? null}::uuid
          )
          ON CONFLICT (tenant_id, industry_key, service_code) DO NOTHING
          RETURNING id
        `.execute(trx);
    inserted += res.rows.length;
  }
  return inserted;
}

function serializeServiceRow(r: any) {
  return {
    id: r.id,
    tenant_id: r.tenant_id,
    industry_key: r.industry_key,
    service_code: r.service_code,
    category: r.category,
    name: r.name,
    description: r.description ?? null,
    line_type: r.line_type as 'labour' | 'sublet' | 'other',
    unit_label: r.unit_label,
    currency: r.currency,
    default_price: Number(r.default_price ?? 0),
    cost_price: Number(r.cost_price ?? 0),
    estimated_hours: r.estimated_hours == null ? null : Number(r.estimated_hours),
    is_taxable: Boolean(r.is_taxable),
    is_active: Boolean(r.is_active),
    is_default_preset: Boolean(r.is_default_preset),
    sort_order: Number(r.sort_order ?? 0),
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

export async function servicesRoutes(server: FastifyInstance) {
  // GET /v1/gereji/services
  server.get('/', async (request) => {
    const q = z.object({
      industry_key: z.string().trim().max(64).optional(),
      category: z.string().trim().max(120).optional(),
      q: z.string().trim().max(120).optional(),
      active_only: z.enum(['true', 'false']).optional(),
      auto_seed: z.enum(['true', 'false']).optional(),
    }).parse(request.query);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const activeOnly = q.active_only === 'true';
    const allowAutoSeed = q.auto_seed !== 'false';

    return withTenant(tenantId, async (trx) => {
      const wsRows = await sql<{
        industry_key: string;
        display_name: string;
        is_custom: boolean;
        is_default: boolean;
        is_enabled: boolean;
      }>`
        SELECT industry_key, display_name, is_custom, is_default, is_enabled
        FROM gereji_workspace_industries
        WHERE tenant_id = ${tenantId}::uuid
        ORDER BY is_default DESC, is_enabled DESC, display_name ASC
      `.execute(trx);

      const builtIns = Object.values(BUILT_IN_INDUSTRIES);
      const wsMap = new Map(wsRows.rows.map((r) => [r.industry_key, r]));
      const industries = [
        ...builtIns.map((b) => {
          const ws = wsMap.get(b.industry_key);
          return {
            industry_key: b.industry_key,
            display_name: ws?.display_name ?? b.display_name,
            is_custom: false,
            is_enabled: ws ? ws.is_enabled : b.industry_key === 'cars',
            is_default: ws ? ws.is_default : b.industry_key === 'cars',
          };
        }),
        ...wsRows.rows
          .filter((r) => !builtIns.some((b) => b.industry_key === r.industry_key))
          .map((r) => ({
            industry_key: r.industry_key,
            display_name: r.display_name,
            is_custom: true,
            is_enabled: r.is_enabled,
            is_default: r.is_default,
          })),
      ];

      const defaultIndustryKey =
        wsRows.rows.find((r) => r.is_default)?.industry_key ??
        wsRows.rows.find((r) => r.is_enabled)?.industry_key ??
        'cars';

      // Auto-seed requested or enabled industries on first access if empty for this workspace.
      if (allowAutoSeed) {
        const targetKeys =
          q.industry_key && q.industry_key !== 'all'
            ? [q.industry_key]
            : industries.filter((i) => i.is_enabled).map((i) => i.industry_key);

        for (const indKey of targetKeys) {
          const existingCount = await sql<{ n: number }>`
            SELECT count(*)::int AS n FROM gereji_service_catalog
            WHERE tenant_id = ${tenantId}::uuid AND industry_key = ${indKey}
          `.execute(trx);
          if ((existingCount.rows[0]?.n ?? 0) === 0) {
            await seedIndustryCatalog(trx, tenantId, actorId, indKey, 'TZS', false);
          }
        }
      }

      const industryFilter = q.industry_key && q.industry_key !== 'all' ? q.industry_key : null;
      const categoryFilter = q.category && q.category !== 'all' ? q.category : null;
      const searchLike = q.q ? `%${q.q}%` : null;

      const rows = await sql<any>`
        SELECT * FROM gereji_service_catalog
        WHERE tenant_id = ${tenantId}::uuid
          AND (${industryFilter}::text IS NULL OR industry_key = ${industryFilter})
          AND (${categoryFilter}::text IS NULL OR category = ${categoryFilter})
          AND (${activeOnly}::boolean = false OR is_active = true)
          AND (
            ${searchLike}::text IS NULL
            OR name ILIKE ${searchLike}
            OR service_code ILIKE ${searchLike}
            OR category ILIKE ${searchLike}
            OR coalesce(description, '') ILIKE ${searchLike}
          )
        ORDER BY industry_key ASC, sort_order ASC, category ASC, name ASC
      `.execute(trx);

      const services = rows.rows.map(serializeServiceRow);
      const categories = [...new Set(services.map((s) => s.category))];
      const countRes = await sql<{ industry_key: string; total: number; active_total: number }>`
        SELECT industry_key,
               count(*)::int AS total,
               count(*) FILTER (WHERE is_active)::int AS active_total
        FROM gereji_service_catalog
        WHERE tenant_id = ${tenantId}::uuid
        GROUP BY industry_key
      `.execute(trx);
      const countsByIndustry = Object.fromEntries(
        countRes.rows.map((r) => [r.industry_key, { total: r.total, active: r.active_total }]),
      );

      return {
        services,
        categories,
        industries: industries.map((ind) => ({
          ...ind,
          service_count: countsByIndustry[ind.industry_key]?.total ?? 0,
          active_service_count: countsByIndustry[ind.industry_key]?.active ?? 0,
        })),
        default_industry_key: defaultIndustryKey,
        manager_can_edit: canManageServices(request.gerejiUser),
      };
    });
  });

  // POST /v1/gereji/services
  server.post('/', async (request, reply) => {
    if (!canManageServices(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Only workshop owners, admins, managers, or finance can create billable services' });
    }

    const body = z.object({
      industry_key: z.string().trim().min(2).max(64),
      service_code: z.string().trim().max(40).optional(),
      category: z.string().trim().min(2).max(120),
      name: z.string().trim().min(2).max(200),
      description: z.string().trim().max(1500).nullable().optional(),
      line_type: z.enum(['labour', 'sublet', 'other']).default('labour'),
      unit_label: z.string().trim().min(1).max(40).default('service'),
      currency: z.string().trim().min(3).max(8).default('TZS'),
      default_price: z.number().finite().min(0).max(1e12),
      cost_price: z.number().finite().min(0).max(1e12).default(0),
      estimated_hours: z.number().finite().min(0).max(1000).nullable().optional(),
      is_taxable: z.boolean().default(true),
      is_active: z.boolean().default(true),
      sort_order: z.number().int().min(0).max(100000).default(500),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const code = normalizeServiceCode(body.service_code, body.industry_key, body.name);

    return withTenant(tenantId, async (trx) => {
      const dup = await sql<{ id: string }>`
        SELECT id FROM gereji_service_catalog
        WHERE tenant_id = ${tenantId}::uuid
          AND industry_key = ${body.industry_key}
          AND service_code = ${code}
      `.execute(trx);
      if (dup.rows.length > 0) {
        return reply.status(409).send({ error: `Service code "${code}" already exists in ${body.industry_key}` });
      }

      const inserted = await sql<any>`
        INSERT INTO gereji_service_catalog (
          tenant_id, industry_key, service_code, category, name, description,
          line_type, unit_label, currency, default_price, cost_price,
          estimated_hours, is_taxable, is_active, is_default_preset, sort_order, created_by
        ) VALUES (
          ${tenantId}::uuid, ${body.industry_key}, ${code}, ${body.category}, ${body.name}, ${body.description ?? null},
          ${body.line_type}, ${body.unit_label}, ${body.currency.toUpperCase()}, ${body.default_price}, ${body.cost_price},
          ${body.estimated_hours ?? null}, ${body.is_taxable}, ${body.is_active}, false, ${body.sort_order}, ${actorId}::uuid
        )
        RETURNING *
      `.execute(trx);

      reply.status(201);
      return { service: serializeServiceRow(inserted.rows[0]) };
    });
  });

  // PATCH /v1/gereji/services/:id
  server.patch('/:id', async (request, reply) => {
    if (!canManageServices(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Only workshop owners, admins, managers, or finance can update service pricing' });
    }
    const { id } = z.object({ id: uuid }).parse(request.params);
    const body = z.object({
      industry_key: z.string().trim().min(2).max(64).optional(),
      service_code: z.string().trim().min(2).max(40).optional(),
      category: z.string().trim().min(2).max(120).optional(),
      name: z.string().trim().min(2).max(200).optional(),
      description: z.string().trim().max(1500).nullable().optional(),
      line_type: z.enum(['labour', 'sublet', 'other']).optional(),
      unit_label: z.string().trim().min(1).max(40).optional(),
      currency: z.string().trim().min(3).max(8).optional(),
      default_price: z.number().finite().min(0).max(1e12).optional(),
      cost_price: z.number().finite().min(0).max(1e12).optional(),
      estimated_hours: z.number().finite().min(0).max(1000).nullable().optional(),
      is_taxable: z.boolean().optional(),
      is_active: z.boolean().optional(),
      sort_order: z.number().int().min(0).max(100000).optional(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const existing = await sql<any>`
        SELECT * FROM gereji_service_catalog
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
      `.execute(trx);
      if (existing.rows.length === 0) {
        return reply.status(404).send({ error: 'Service not found in this workspace' });
      }
      const cur = existing.rows[0];
      const nextIndustry = body.industry_key ?? cur.industry_key;
      const nextCode = body.service_code
        ? normalizeServiceCode(body.service_code, nextIndustry, body.name ?? cur.name)
        : cur.service_code;

      if (nextIndustry !== cur.industry_key || nextCode !== cur.service_code) {
        const dup = await sql<{ id: string }>`
          SELECT id FROM gereji_service_catalog
          WHERE tenant_id = ${tenantId}::uuid
            AND industry_key = ${nextIndustry}
            AND service_code = ${nextCode}
            AND id != ${id}::uuid
        `.execute(trx);
        if (dup.rows.length > 0) {
          return reply.status(409).send({ error: `Service code "${nextCode}" already exists in ${nextIndustry}` });
        }
      }

      const updated = await sql<any>`
        UPDATE gereji_service_catalog
        SET industry_key = ${nextIndustry},
            service_code = ${nextCode},
            category = ${body.category ?? cur.category},
            name = ${body.name ?? cur.name},
            description = ${body.description !== undefined ? body.description : cur.description},
            line_type = ${body.line_type ?? cur.line_type},
            unit_label = ${body.unit_label ?? cur.unit_label},
            currency = ${(body.currency ?? cur.currency).toUpperCase()},
            default_price = ${body.default_price ?? Number(cur.default_price)},
            cost_price = ${body.cost_price ?? Number(cur.cost_price)},
            estimated_hours = ${body.estimated_hours !== undefined ? body.estimated_hours : cur.estimated_hours},
            is_taxable = ${body.is_taxable ?? cur.is_taxable},
            is_active = ${body.is_active ?? cur.is_active},
            sort_order = ${body.sort_order ?? cur.sort_order},
            updated_at = now()
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        RETURNING *
      `.execute(trx);

      return { service: serializeServiceRow(updated.rows[0]) };
    });
  });

  // DELETE /v1/gereji/services/:id
  server.delete('/:id', async (request, reply) => {
    if (!canManageServices(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Only workshop owners, admins, managers, or finance can remove services' });
    }
    const { id } = z.object({ id: uuid }).parse(request.params);
    const tenantId = request.gerejiUser.tenant_id;

    return withTenant(tenantId, async (trx) => {
      const res = await sql<{ id: string }>`
        DELETE FROM gereji_service_catalog
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        RETURNING id
      `.execute(trx);
      if (res.rows.length === 0) {
        return reply.status(404).send({ error: 'Service not found in this workspace' });
      }
      return { deleted: true, id };
    });
  });

  // POST /v1/gereji/services/seed
  server.post('/seed', async (request, reply) => {
    if (!canManageServices(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Only workshop owners, admins, managers, or finance can seed industry packs' });
    }
    const body = z.object({
      industry_key: z.string().trim().min(2).max(64).optional(),
      scope: z.enum(['single', 'enabled', 'all']).default('single'),
      overwrite_existing: z.boolean().default(false),
    }).parse(request.body ?? {});

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;

    return withTenant(tenantId, async (trx) => {
      let keys: string[] = [];
      if (body.scope === 'all') {
        const ws = await sql<{ industry_key: string }>`
          SELECT industry_key FROM gereji_workspace_industries WHERE tenant_id = ${tenantId}::uuid
        `.execute(trx);
        keys = [...new Set([...Object.values(BUILT_IN_INDUSTRIES).map((b) => b.industry_key), ...ws.rows.map((r) => r.industry_key)])];
      } else if (body.scope === 'enabled') {
        const ws = await sql<{ industry_key: string }>`
          SELECT industry_key FROM gereji_workspace_industries WHERE tenant_id = ${tenantId}::uuid AND is_enabled = true
        `.execute(trx);
        keys = ws.rows.length > 0 ? ws.rows.map((r) => r.industry_key) : ['cars'];
      } else {
        keys = [body.industry_key || 'cars'];
      }

      let seeded = 0;
      for (const k of keys) {
        seeded += await seedIndustryCatalog(trx, tenantId, actorId, k, 'TZS', body.overwrite_existing);
      }

      return { ok: true, industries_seeded: keys, count: seeded };
    });
  });
}
