import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { withTenant } from '../db/client.js';
import { tenantLogoUrl } from '../lib/tenant-logos.js';
import { z } from 'zod';
import { industryParam, jobInIndustry } from '../lib/gulax-units.js';
import { requireEntitlement } from '../middleware/entitlement.js';
import { requireRole } from '../middleware/rbac.js';
import { BUSINESS_TYPES, BusinessTypeError, businessProfile, declareBusiness, hasTraded } from '../services/gulax-business.service.js';

export async function gulaxRoutes(server: FastifyInstance) {
  // Was missing entirely — every Gulax route (this file and gulax-crud)
  // has returned 401 for everyone, always, since request.user was never
  // set before requireEntitlement() checked it. Same bug class found and
  // fixed in ngao-crud/tuma-parcels/legal/crm-tasks this session.
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gulax'));

  // GET /vehicles and /job-cards live in gulax-workshop.routes.ts (enriched
  // for the standalone Gulax app; same response keys).

  /**
   * Who and where: the standalone Gulax app's shell (workspace switcher,
   * user menu) reads this instead of keeping its own users/companies tables.
   * Under the gulax resource so the app needs no broader Ondi scope.
   */
  server.get('/me', async (request) => {
    return withTenant(request.user.tenant_id, async (trx) => {
      const tenant = await trx.selectFrom('tenants')
        .select(['id', 'name', 'slug', 'logo_url', 'primary_color', 'country', 'plan'])
        .where('id', '=', request.user.tenant_id)
        .executeTakeFirst();
      const user = await trx.selectFrom('users')
        .select(['id', 'name', 'role', 'avatar_url'])
        .where('tenant_id', '=', request.user.tenant_id)
        .where('id', '=', request.user.sub)
        .executeTakeFirst();
      const ts = await trx.selectFrom('tenant_settings')
        .select('settings')
        .where('tenant_id', '=', request.user.tenant_id)
        .executeTakeFirst();
      const rawSettings = ts?.settings ? (typeof ts.settings === 'string' ? JSON.parse(ts.settings) : ts.settings) : null;
      const rawFav = rawSettings?.branding?.favicon ?? rawSettings?.company?.faviconUrl ?? rawSettings?.company?.favicon ?? null;
      let favicon_url = typeof rawFav === 'string' && rawFav.trim()
        ? (rawFav.startsWith('data:') && tenant
            ? tenantLogoUrl(tenant.id, 'favicon', createHash('md5').update(rawFav).digest('hex').slice(0, 12))
            : rawFav)
        : null;
      if (!favicon_url && tenant) {
        const assetFav = await trx.selectFrom('tenant_logo_assets')
          .select(['version'])
          .where('tenant_id', '=', tenant.id)
          .where('slot', '=', 'favicon')
          .executeTakeFirst();
        if (assetFav?.version) {
          favicon_url = tenantLogoUrl(tenant.id, 'favicon', assetFav.version);
        }
      }
      const business = await businessProfile(trx, request.user.tenant_id);
      return {
        // needs_setup: nobody has said what this business does and it has no records yet.
        business: { ...business, needs_setup: !business.declared && !await hasTraded(trx, request.user.tenant_id) },
        user: user ? { ...user, email: request.user.email ?? null } : null,
        // A logo still stored inline (pre-938) is megabytes of base64: never ship it.
        tenant: tenant ? { ...tenant, logo_url: tenant.logo_url?.startsWith('data:') ? null : tenant.logo_url, favicon_url } : null,
      };
    });
  });

  /** First-time setup: what kind of business this workspace is. Chosen once (gulax-business.service.ts). */
  server.post('/business', { preHandler: requireRole('MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN') }, async (request, reply) => {
    const { business_type } = z.object({ business_type: z.enum(BUSINESS_TYPES) }).parse(request.body);
    try {
      return { business: await withTenant(request.user.tenant_id, trx => declareBusiness(trx, request.user.tenant_id, business_type, request.user.sub)) };
    } catch (e) {
      if (e instanceof BusinessTypeError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  });

  // GET /estimates lives in gulax-crud.routes.ts (filters, vehicle and customer, revisions).

  server.get('/warranty', async (request) => {
    const { industry } = z.object({ industry: industryParam.optional() }).parse(request.query);
    return withTenant(request.user.tenant_id, async (trx) => {
      const rows = await trx.selectFrom('gulax_warranty_claims')
        .selectAll()
        .where('tenant_id', '=', request.user.tenant_id)
        .where(jobInIndustry(request.user.tenant_id, industry, 'gulax_warranty_claims'))
        .orderBy('created_at', 'desc')
        .limit(100)
        .execute();
      return { claims: rows };
    });
  });

  // GET /insurance/policies and /insurance/claims live in gulax-workshop.routes.ts
  // (enriched with vehicle, customer and claim links; same response keys).
}
