import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import { isManager } from '../middleware/auth.js';
import { BUILT_IN_INDUSTRIES, type BuiltInIndustryKey } from '../lib/industry-templates.js';

const BUSINESS_MODES = ['solo_fundi', 'service_company', 'parts_seller', 'rental_operator', 'hybrid'] as const;

export async function industriesRoutes(server: FastifyInstance) {
  server.addHook('preHandler', server.authenticate);

  // List available built-in industry catalog + enabled workspace industries
  server.get('/', async (request) => {
    const tenantId = request.gerejiUser.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const enabled = await sql<any>`
        SELECT * FROM gereji_workspace_industries
        WHERE tenant_id = ${tenantId}::uuid
        ORDER BY is_default DESC, display_name ASC
      `.execute(trx);

      const destinations = await sql<any>`
        SELECT id, method, provider_name, account_name, account_number, branch_or_instructions,
               is_verified, is_active, verified_at, created_at
        FROM gereji_payment_destinations
        WHERE tenant_id = ${tenantId}::uuid AND is_active = true
        ORDER BY is_verified DESC, method ASC
      `.execute(trx);

      return {
        available_built_in: Object.values(BUILT_IN_INDUSTRIES).map((i) => ({
          industry_key: i.industry_key,
          display_name: i.display_name,
          asset_identifier_label: i.asset_identifier_label,
          meter_types: i.meter_types,
          terminology: i.terminology,
          qualification_required: i.qualification_required,
        })),
        workspace_industries: enabled.rows,
        default_industry: enabled.rows.find((r: any) => r.is_default)?.industry_key ?? enabled.rows[0]?.industry_key ?? 'cars',
        payment_destinations: destinations.rows,
      };
    });
  });

  // Enable / configure one or more industries (including custom industries) and set default
  server.post('/configure', async (request, reply) => {
    if (!isManager(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Only workspace owners or managers can configure industries' });
    }
    const body = z.object({
      industries: z.array(z.object({
        industry_key: z.string().trim().min(2).max(48).regex(/^[a-z0-9_-]+$/),
        display_name: z.string().trim().min(2).max(120).optional(),
        is_custom: z.boolean().optional(),
        is_default: z.boolean().optional(),
        is_enabled: z.boolean().default(true),
        business_modes: z.array(z.enum(BUSINESS_MODES)).min(1).default(['service_company']),
        asset_identifier_label: z.string().trim().max(80).optional(),
        meter_types: z.array(z.enum(['km', 'miles', 'engine_hours', 'hydraulic_hours', 'flight_hours', 'cycles'])).optional(),
        terminology: z.record(z.string(), z.string()).optional(),
        custom_attributes: z.array(z.object({
          key: z.string().min(1),
          label: z.string().min(1),
          type: z.enum(['text', 'number', 'select', 'boolean']).default('text'),
          options: z.array(z.string()).optional(),
        })).optional(),
      })).min(1),
      default_industry_key: z.string().trim().optional(),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;

    return withTenant(tenantId, async (trx) => {
      if (body.default_industry_key) {
        await sql`
          UPDATE gereji_workspace_industries
          SET is_default = false, updated_at = now()
          WHERE tenant_id = ${tenantId}::uuid
        `.execute(trx);
      }

      const saved: any[] = [];
      for (const item of body.industries) {
        const builtIn = BUILT_IN_INDUSTRIES[item.industry_key as BuiltInIndustryKey];
        const isCustom = item.is_custom ?? !builtIn;
        const displayName = item.display_name ?? builtIn?.display_name ?? item.industry_key;
        const assetLabel = item.asset_identifier_label ?? builtIn?.asset_identifier_label ?? 'Equipment Serial / Tag';
        const meterTypes = item.meter_types ?? builtIn?.meter_types ?? ['km'];
        const terminology = item.terminology ?? builtIn?.terminology ?? {
          asset_singular: 'Equipment',
          asset_plural: 'Equipment',
          work_order_label: 'Service Order',
          technician_label: 'Technician',
        };
        const isDefault = body.default_industry_key
          ? item.industry_key === body.default_industry_key
          : Boolean(item.is_default);

        const res = await sql<any>`
          INSERT INTO gereji_workspace_industries (
            tenant_id, industry_key, display_name, is_custom, is_default, is_enabled,
            business_modes, terminology, asset_identifier_label, meter_types, custom_attributes, created_by
          ) VALUES (
            ${tenantId}::uuid, ${item.industry_key}, ${displayName}, ${isCustom}, ${isDefault}, ${item.is_enabled},
            ${JSON.stringify(item.business_modes)}::jsonb,
            ${JSON.stringify(terminology)}::jsonb,
            ${assetLabel},
            ${JSON.stringify(meterTypes)}::jsonb,
            ${JSON.stringify(item.custom_attributes ?? [])}::jsonb,
            ${actorId}::uuid
          )
          ON CONFLICT (tenant_id, industry_key) DO UPDATE SET
            display_name = EXCLUDED.display_name,
            is_default = EXCLUDED.is_default,
            is_enabled = EXCLUDED.is_enabled,
            business_modes = EXCLUDED.business_modes,
            terminology = EXCLUDED.terminology,
            asset_identifier_label = EXCLUDED.asset_identifier_label,
            meter_types = EXCLUDED.meter_types,
            custom_attributes = EXCLUDED.custom_attributes,
            updated_at = now()
          RETURNING *
        `.execute(trx);
        saved.push(res.rows[0]);
      }

      return { workspace_industries: saved };
    });
  });

  // Verified Workspace Payment Destinations (replaces hard-coded checkout payment numbers)
  server.get('/payment-destinations', async (request) => {
    const tenantId = request.gerejiUser.tenant_id;
    return withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        SELECT id, method, provider_name, account_name, account_number, branch_or_instructions,
               is_verified, is_active, verified_by, verified_at, created_at
        FROM gereji_payment_destinations
        WHERE tenant_id = ${tenantId}::uuid AND is_active = true
        ORDER BY is_verified DESC, method ASC
      `.execute(trx);
      return { destinations: res.rows };
    });
  });

  server.post('/payment-destinations', async (request, reply) => {
    if (!isManager(request.gerejiUser)) {
      return reply.status(403).send({ error: 'Only workspace owners or managers can manage payment destinations' });
    }
    const body = z.object({
      method: z.enum(['mpesa', 'tigopesa', 'airtel', 'bank', 'cash', 'card']),
      provider_name: z.string().trim().min(2).max(120),
      account_name: z.string().trim().min(2).max(140),
      account_number: z.string().trim().min(3).max(80),
      branch_or_instructions: z.string().trim().max(400).optional(),
      is_verified: z.boolean().default(true),
    }).parse(request.body);

    const tenantId = request.gerejiUser.tenant_id;
    const actorId = request.gerejiUser.sub;
    const created = await withTenant(tenantId, async (trx) => {
      const res = await sql<any>`
        INSERT INTO gereji_payment_destinations (
          tenant_id, method, provider_name, account_name, account_number,
          branch_or_instructions, is_verified, verified_by, verified_at, created_by
        ) VALUES (
          ${tenantId}::uuid, ${body.method}, ${body.provider_name}, ${body.account_name}, ${body.account_number},
          ${body.branch_or_instructions ?? null}, ${body.is_verified},
          ${body.is_verified ? actorId : null}::uuid,
          ${body.is_verified ? new Date().toISOString() : null}::timestamptz,
          ${actorId}::uuid
        )
        RETURNING *
      `.execute(trx);
      return res.rows[0];
    });
    return reply.status(201).send({ destination: created });
  });
}
