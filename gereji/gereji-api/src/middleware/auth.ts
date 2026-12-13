import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import { withTenant } from '../db/client.js';
import type { IdentityResolver } from '../lib/identity.js';

export interface GerejiJwtUser {
  sub: string;
  tenant_id: string;
  role: string;
  email: string;
  name: string;
  scopes?: string[];
  customer_id?: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    gerejiUser: GerejiJwtUser;
  }
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export const MANAGER_ROLES = new Set(['MANAGER', 'ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN', 'OWNER']);
export const STAFF_ROLES = new Set([
  'SUPER_ADMIN', 'TENANT_ADMIN', 'ADMIN', 'OWNER', 'MANAGER',
  'FINANCE', 'SALES', 'OFFICER', 'SENIOR', 'JUNIOR', 'TECHNICIAN',
]);
export const AVIATION_QUALITY_ROLES = new Set(['SUPER_ADMIN', 'TENANT_ADMIN', 'ADMIN', 'OWNER', 'MANAGER', 'AVIATION_QUALITY']);

export function isManager(user: GerejiJwtUser): boolean {
  return MANAGER_ROLES.has(String(user.role).toUpperCase());
}

export function isStaff(user: GerejiJwtUser): boolean {
  return STAFF_ROLES.has(String(user.role).toUpperCase());
}

export function isCustomerOrFleet(user: GerejiJwtUser): boolean {
  const r = String(user.role).toUpperCase();
  return r === 'CUSTOMER' || r === 'FLEET_REP';
}

export function canSignOffAviationQuality(user: GerejiJwtUser): boolean {
  if (AVIATION_QUALITY_ROLES.has(String(user.role).toUpperCase())) return true;
  return (user.scopes ?? []).includes('manage:anga-quality');
}

/** Hudumika roles that keep their own meaning in Gulax, whatever Gulax profile the user also has. */
const KEEP_ROLE = new Set(['SUPER_ADMIN', 'TENANT_ADMIN', 'ADMIN', 'OWNER', 'MANAGER']);

/**
 * A Gulax profile narrows what an ordinary member is (customer, fleet rep, fundi, technician,
 * aviation quality). Workspace admins and managers stay what Hudumika says they are.
 */
export function gulaxRoleFor(hudumikaRole: string, profiles: Array<{ profile_type: string; customer_id: string | null }>) {
  const base = hudumikaRole.toUpperCase();
  const has = (t: string) => profiles.find((p) => p.profile_type === t);
  const customer = has('customer');
  const extraScopes = has('aviation_quality') ? ['manage:anga-quality'] : [];
  if (KEEP_ROLE.has(base)) return { role: base, customer_id: customer?.customer_id ?? null, extraScopes };
  if (customer || base === 'CUSTOMER') return { role: 'CUSTOMER', customer_id: customer?.customer_id ?? null, extraScopes };
  if (has('fleet_rep')) return { role: 'FLEET_REP', customer_id: null, extraScopes };
  if (has('independent_fundi')) return { role: 'INDEPENDENT_FUNDI', customer_id: null, extraScopes };
  if (has('company_technician')) return { role: 'TECHNICIAN', customer_id: null, extraScopes };
  if (has('aviation_quality')) return { role: 'AVIATION_QUALITY', customer_id: null, extraScopes };
  return { role: base, customer_id: null, extraScopes };
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function registerAuth(server: FastifyInstance, resolveIdentity: IdentityResolver) {
  server.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !/^Bearer\s+\S/i.test(authHeader)) {
      return reply.status(401).send({ error: 'Authentication required' });
    }
    const result = await resolveIdentity(authHeader.replace(/^Bearer\s+/i, '').trim());
    if (!result.ok) return reply.status(result.status).send({ error: result.error });
    const id = result.identity;

    // An Ondi app token may only change data if the user granted this app write access.
    if (id.scopes && !SAFE_METHODS.has(request.method) && !id.scopes.includes('gereji.write')) {
      return reply.status(403).send({ error: 'This sign-in can read Gulax but was not granted write access' });
    }

    let profiles: Array<{ profile_type: string; customer_id: string | null }>;
    try {
      profiles = await withTenant(id.tenant_id, async (trx) => (await sql<{ profile_type: string; customer_id: string | null }>`
        SELECT profile_type, customer_id::text AS customer_id FROM gereji_profiles
        WHERE tenant_id = ${id.tenant_id}::uuid AND user_id = ${id.sub}::uuid AND status = 'active'
      `.execute(trx)).rows);
    } catch (err) {
      request.log.error({ err }, 'gulax profile lookup failed');
      return reply.status(503).send({ error: 'Could not load your Gulax profile' });
    }

    const mapped = gulaxRoleFor(id.role, profiles);
    request.gerejiUser = {
      sub: id.sub,
      tenant_id: id.tenant_id,
      role: mapped.role,
      email: id.email,
      name: id.name,
      scopes: [...(id.scopes ?? []), ...mapped.extraScopes],
      customer_id: mapped.customer_id,
    };
  });
}

export function requireRole(allowed: string[]) {
  const set = new Set(allowed.map((r) => r.toUpperCase()));
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const role = String(request.gerejiUser?.role ?? '').toUpperCase();
    if (!set.has(role)) {
      return reply.status(403).send({ error: 'Insufficient role permissions for this action' });
    }
  };
}
