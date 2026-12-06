import type { FastifyInstance } from 'fastify';
import { withTenant } from '../db/client.js';
import { requireEntitlement } from '../middleware/entitlement.js';

export async function gerejiRoutes(server: FastifyInstance) {
  // Was missing entirely — every Gereji route (this file and gereji-crud)
  // has returned 401 for everyone, always, since request.user was never
  // set before requireEntitlement() checked it. Same bug class found and
  // fixed in ngao-crud/tuma-parcels/legal/crm-tasks this session.
  server.addHook('preHandler', server.authenticate);
  server.addHook('preHandler', requireEntitlement('gereji'));

  // GET /vehicles and /job-cards live in gereji-workshop.routes.ts (enriched
  // for the standalone Gereji app; same response keys).

  /**
   * Who and where: the standalone Gereji app's shell (workspace switcher,
   * user menu) reads this instead of keeping its own users/companies tables.
   * Under the gereji resource so the app needs no broader Ondi scope.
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
      return {
        user: user ? { ...user, email: request.user.email ?? null } : null,
        // A logo still stored inline (pre-938) is megabytes of base64: never ship it.
        tenant: tenant ? { ...tenant, logo_url: tenant.logo_url?.startsWith('data:') ? null : tenant.logo_url } : null,
      };
    });
  });

  // GET /estimates lives in gereji-crud.routes.ts (filters, vehicle and customer, revisions).

  server.get('/warranty', async (request) => {
    return withTenant(request.user.tenant_id, async (trx) => {
      const rows = await trx.selectFrom('gereji_warranty_claims')
        .selectAll()
        .where('tenant_id', '=', request.user.tenant_id)
        .orderBy('created_at', 'desc')
        .limit(100)
        .execute();
      return { claims: rows };
    });
  });

  // GET /insurance/policies and /insurance/claims live in gereji-workshop.routes.ts
  // (enriched with vehicle, customer and claim links; same response keys).
}
