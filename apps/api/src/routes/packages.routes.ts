import { platformAdminRule, auditPlatformAdminMutations } from '../services/platform-admin-access.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { dbPlatform } from '../db/client.js';
import type { Package, TenantPlan } from '@hudumika/types';
import { SIGNUP_BASE_PLAN_CODES } from '@hudumika/types';

const packageCreateSchema = z.object({
  code: z.string().trim().min(1).max(50),
  name: z.string().trim().min(1).max(200),
  monthly_price: z.number().optional(),
  annual_price: z.number().optional(),
  max_users: z.number().int().optional(),
  price_per_seat: z.number().nullable().optional(),
  extra_seat_price: z.number().nullable().optional(),
  extra_seat_threshold: z.number().int().nullable().optional(),
  monthly_item_limit: z.number().int().nullable().optional(),
  storage_limit_bytes: z.number().nullable().optional(),
  monthly_ai_credits: z.number().int().min(0).optional(),
  byok_ai_allowed: z.boolean().optional(),
  currency: z.enum(['USD', 'TZS']).optional(),
  included_seats: z.number().int().nullable().optional(),
  max_locations: z.number().int().nullable().optional(),
  price_flat_monthly: z.number().nullable().optional(),
  price_flat_annual: z.number().nullable().optional(),
  features: z.array(z.any()).optional(),
  color: z.string().max(20).optional(),
  popular: z.boolean().optional(),
  sort_order: z.number().int().optional(),
});
const packagePatchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  monthly_price: z.number().optional(),
  annual_price: z.number().optional(),
  max_users: z.number().int().optional(),
  price_per_seat: z.number().nullable().optional(),
  extra_seat_price: z.number().nullable().optional(),
  extra_seat_threshold: z.number().int().nullable().optional(),
  monthly_item_limit: z.number().int().nullable().optional(),
  storage_limit_bytes: z.number().nullable().optional(),
  monthly_ai_credits: z.number().int().min(0).optional(),
  byok_ai_allowed: z.boolean().optional(),
  currency: z.enum(['USD', 'TZS']).optional(),
  included_seats: z.number().int().nullable().optional(),
  max_locations: z.number().int().nullable().optional(),
  price_flat_monthly: z.number().nullable().optional(),
  price_flat_annual: z.number().nullable().optional(),
  features: z.array(z.any()).optional(),
  color: z.string().max(20).optional(),
  popular: z.boolean().optional(),
  sort_order: z.number().int().optional(),
  is_active: z.boolean().optional(),
});

function toPackage(r: any, gulaxFeatures?: string[]): Package {
  return {
    id: r.id,
    code: r.code as TenantPlan,
    name: r.name,
    monthly_price: Number(r.monthly_price),
    annual_price: Number(r.annual_price),
    max_users: r.max_users,
    price_per_seat: r.price_per_seat !== null && r.price_per_seat !== undefined ? Number(r.price_per_seat) : null,
    extra_seat_price: r.extra_seat_price !== null && r.extra_seat_price !== undefined ? Number(r.extra_seat_price) : null,
    extra_seat_threshold: r.extra_seat_threshold ?? null,
    monthly_item_limit: r.monthly_item_limit ?? null,
    storage_limit_bytes: r.storage_limit_bytes !== null && r.storage_limit_bytes !== undefined ? Number(r.storage_limit_bytes) : null,
    monthly_ai_credits: r.monthly_ai_credits ?? 0,
    byok_ai_allowed: r.byok_ai_allowed ?? false,
    currency: r.currency ?? 'USD',
    included_seats: r.included_seats ?? null,
    max_locations: r.max_locations ?? null,
    price_flat_monthly: r.price_flat_monthly !== null && r.price_flat_monthly !== undefined ? Number(r.price_flat_monthly) : null,
    price_flat_annual: r.price_flat_annual !== null && r.price_flat_annual !== undefined ? Number(r.price_flat_annual) : null,
    features: r.features,
    color: r.color || '#0d7a6b',
    popular: r.popular,
    is_active: r.is_active,
    sort_order: r.sort_order,
    ...(gulaxFeatures ? { gulax_features: gulaxFeatures } : {}),
  };
}

export async function packagesRoutes(fastify: FastifyInstance) {
  auditPlatformAdminMutations(fastify);
  /**
   * GET /v1/packages
   * Public — the signup wizard and Subscription/SuperAdmin pages fetch this
   * as the single source of truth for plan tiers and pricing.
   */
  fastify.get('/', async () => {
    const rows = await dbPlatform.selectFrom('packages').selectAll()
      .where('is_active', '=', true)
      .orderBy('sort_order', 'asc')
      .execute();
    // What each plan really opens in Gulax, so Gulax's own plans page can't promise something the plan doesn't grant.
    const grants = await dbPlatform.selectFrom('package_features').select(['package_code', 'feature_key'])
      .where(eb => eb.or([eb('feature_key', '=', 'gulax'), eb('feature_key', 'like', 'gulax.%')])).execute();

    return { data: rows.map(r => toPackage(r, grants.filter(g => g.package_code === r.code).map(g => g.feature_key))) };
  });

  fastify.get('/signup', async () => {
    const rows = await dbPlatform.selectFrom('packages').selectAll()
      .where('is_active', '=', true)
      .where('code', 'in', SIGNUP_BASE_PLAN_CODES)
      .orderBy('sort_order', 'asc')
      .execute();
    return { data: rows.map(r => toPackage(r)) };
  });

  /**
   * GET /v1/packages/all — every package, active or not (SuperAdmin only).
   * The public GET / above deliberately hides inactive packages from
   * signup/pricing surfaces (a dormant tier like 'free', 'scale' isn't for
   * sale yet) — but SuperAdmin's own Packages console needs to see and
   * reactivate them, not just the ones already live.
   */
  fastify.get('/all', { preHandler: [fastify.authenticate, platformAdminRule({ perm: 'billing.view' })] }, async () => {
    const rows = await dbPlatform.selectFrom('packages').selectAll()
      .select(eb => [
        eb.selectFrom('tenants').select(({ fn }) => fn.countAll().as('count'))
          .whereRef('tenants.plan', '=', 'packages.code').as('tenant_count'),
        eb.selectFrom('tenant_product_subscriptions').select(({ fn }) => fn.countAll().as('count'))
          .whereRef('tenant_product_subscriptions.package_code', '=', 'packages.code').as('subscription_count'),
        eb.exists(eb.selectFrom('commercial_products').select('id')
          .whereRef('commercial_products.default_package_code', '=', 'packages.code')).as('standalone_offer'),
        eb.exists(eb.selectFrom('industry_registry').select('key')
          .whereRef('industry_registry.default_package_code', '=', 'packages.code')).as('industry_offer'),
      ])
      .orderBy('sort_order', 'asc')
      .execute();

    return { data: rows.map(row => ({
      ...toPackage(row),
      tenant_count: Number(row.tenant_count),
      subscription_count: Number(row.subscription_count),
      standalone_offer: row.standalone_offer,
      industry_offer: row.industry_offer,
    })) };
  });

  /**
   * POST /v1/packages — create a new package (SuperAdmin only).
   */
  fastify.post('/', { preHandler: [fastify.authenticate, platformAdminRule({ perm: 'billing.change' })] }, async (request, reply) => {
    const body = packageCreateSchema.parse(request.body);

    // HUD-0107: a reused `code` (packages.code is unique — PATCH/DELETE
    // below both key off it) used to reach Postgres with no local catch at
    // all, so a duplicate crashed as index.ts's generic sanitized 500
    // instead of a specific, actionable error — the exact "duplicate key
    // reported as an opaque 500" shape crm-labels.routes.ts and
    // crm-smart-views.routes.ts's own POST handlers already guard against
    // elsewhere in this codebase.
    try {
      const row = await dbPlatform.insertInto('packages')
        .values({
          code: body.code.trim(),
          name: body.name.trim(),
          monthly_price: body.monthly_price ?? 0,
          annual_price: body.annual_price ?? 0,
          max_users: body.max_users ?? 0,
          price_per_seat: body.price_per_seat ?? null,
          extra_seat_price: body.extra_seat_price ?? null,
          extra_seat_threshold: body.extra_seat_threshold ?? null,
          monthly_item_limit: body.monthly_item_limit ?? null,
          storage_limit_bytes: body.storage_limit_bytes != null ? String(body.storage_limit_bytes) : null,
          monthly_ai_credits: body.monthly_ai_credits ?? 0,
          byok_ai_allowed: body.byok_ai_allowed ?? false,
          currency: body.currency ?? 'USD',
          included_seats: body.included_seats ?? null,
          max_locations: body.max_locations ?? null,
          price_flat_monthly: body.price_flat_monthly ?? null,
          price_flat_annual: body.price_flat_annual ?? null,
          features: JSON.stringify(body.features ?? []) as unknown as string[],
          color: body.color ?? '#0d7a6b',
          popular: body.popular ?? false,
          sort_order: body.sort_order ?? 99,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      reply.status(201);
      return toPackage(row);
    } catch (err: any) {
      if (err.message?.includes('duplicate key')) return reply.status(400).send({ error: `A package with code "${body.code.trim()}" already exists` });
      throw err;
    }
  });

  /**
   * PATCH /v1/packages/:code — update pricing/features/display (SuperAdmin only).
   */
  fastify.patch<{ Params: { code: string } }>(
    '/:code',
    { preHandler: [fastify.authenticate, platformAdminRule({ perm: 'billing.change' })] },
    async (request, reply) => {
      const { code } = request.params;
      const body = packagePatchSchema.parse(request.body);

      const updates: Record<string, unknown> = { updated_at: new Date() };
      if (body.name !== undefined) updates.name = body.name;
      if (body.monthly_price !== undefined) updates.monthly_price = body.monthly_price;
      if (body.annual_price !== undefined) updates.annual_price = body.annual_price;
      if (body.max_users !== undefined) updates.max_users = body.max_users;
      if (body.price_per_seat !== undefined) updates.price_per_seat = body.price_per_seat;
      if (body.extra_seat_price !== undefined) updates.extra_seat_price = body.extra_seat_price;
      if (body.extra_seat_threshold !== undefined) updates.extra_seat_threshold = body.extra_seat_threshold;
      if (body.monthly_item_limit !== undefined) updates.monthly_item_limit = body.monthly_item_limit;
      if (body.storage_limit_bytes !== undefined) updates.storage_limit_bytes = body.storage_limit_bytes != null ? String(body.storage_limit_bytes) : null;
      if (body.monthly_ai_credits !== undefined) updates.monthly_ai_credits = body.monthly_ai_credits;
      if (body.byok_ai_allowed !== undefined) updates.byok_ai_allowed = body.byok_ai_allowed;
      if (body.currency !== undefined) updates.currency = body.currency;
      if (body.included_seats !== undefined) updates.included_seats = body.included_seats;
      if (body.max_locations !== undefined) updates.max_locations = body.max_locations;
      if (body.price_flat_monthly !== undefined) updates.price_flat_monthly = body.price_flat_monthly;
      if (body.price_flat_annual !== undefined) updates.price_flat_annual = body.price_flat_annual;
      if (body.features !== undefined) updates.features = JSON.stringify(body.features);
      if (body.color !== undefined) updates.color = body.color;
      if (body.popular !== undefined) updates.popular = body.popular;
      if (body.sort_order !== undefined) updates.sort_order = body.sort_order;
      if (body.is_active !== undefined) updates.is_active = body.is_active;

      const row = await dbPlatform.updateTable('packages').set(updates)
        .where('code', '=', code)
        .returningAll()
        .executeTakeFirst();
      if (!row) return reply.status(404).send({ error: 'Package not found' });

      return toPackage(row);
    }
  );

  /**
   * DELETE /v1/packages/:code — soft delete (is_active=false), preserving
   * platform_transactions history that references this package_code.
   */
  fastify.delete<{ Params: { code: string } }>(
    '/:code',
    { preHandler: [fastify.authenticate, platformAdminRule({ perm: 'billing.change' })] },
    async (request, reply) => {
      const { code } = request.params;
      const row = await dbPlatform.updateTable('packages').set({ is_active: false, updated_at: new Date() })
        .where('code', '=', code)
        .returningAll()
        .executeTakeFirst();
      if (!row) return reply.status(404).send({ error: 'Package not found' });

      reply.status(204);
      return null;
    }
  );
}
