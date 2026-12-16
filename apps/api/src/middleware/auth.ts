import { sql } from 'kysely';
import { loginEmail } from '../lib/login-email.js';
import type { FastifyRequest, FastifyReply, FastifyInstance } from 'fastify';
import type { JWTPayload } from '@hudumika/types';
import { createHash } from 'crypto';
import { dbPlatform, withTenant } from '../db/client.js';
import { isMeteredPath, checkUsageLimit } from '../lib/usage.js';
import { verifyCsrf } from './csrf.js';
import { enforceIdempotency, registerIdempotencyHooks } from './idempotency.js';
import { getPlatformSecuritySettings, ipMatchesAllowlist, isPlatformInMaintenance } from '../lib/platform-settings.js';
import { verifyJwt, issuerUrl } from '../lib/oidc.js';
import { isOauthAccessTokenRevoked } from '../routes/ondi-oauth.routes.js';
import { oauthOperationForRequest, oauthResourceForPath } from '../lib/ondi-oauth-access.js';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: JWTPayload;
    user: JWTPayload;
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    /** Non-null only when this request authenticated via an x-api-key header
     *  (see apiKeyAuth below) — the feature keys that key is scoped to.
     *  requireEntitlement() additionally restricts to this list when set. */
    apiKeyScopes?: string[] | null;
  }
}

/**
 * An 'ORG'-role token (see organizations.routes.ts / org.routes.ts, migration
 * 230) carries no tenant_id claim at all — structurally different from every
 * other login this API issues. `request.user` stays typed as JWTPayload
 * everywhere (changing that would ripple `user.tenant_id` type errors across
 * the ~100 route files that read it directly), so nothing stops an org token
 * from being replayed against an ordinary tenant-scoped route and hitting
 * `user.tenant_id` as `undefined` at runtime unless it's rejected before any
 * route handler runs. This allowlist is that rejection, checked once here
 * rather than trusted to every route file individually — the same reasoning
 * that produced the CUSTOMER-role allowlist in support.routes.ts, just at
 * the one shared chokepoint every route's preHandler already passes through.
 */
/**
 * A `typ: 'twofa_setup'` token (auth.routes.ts POST /login, issued when
 * SuperAdmin ▸ Settings ▸ Security & Sessions' 2FA policy is "Required" and
 * this account hasn't enrolled yet) is a real, verified identity — but it
 * proved only a password, not a second factor, so it must not reach
 * anything beyond finishing that enrollment. Same allowlist shape as
 * ORG_ALLOWED_ROUTES, checked at the same chokepoint.
 */
const TWOFA_SETUP_ALLOWED_ROUTES: { method: string; url: string }[] = [
  { method: 'POST', url: '/v1/security/2fa/setup' },
  { method: 'POST', url: '/v1/security/2fa/verify' },
  { method: 'POST', url: '/auth/logout' },
  { method: 'POST', url: '/v1/auth/logout' },
];

const ORG_ALLOWED_ROUTES: { method: string; url: string }[] = [
  { method: 'GET', url: '/v1/org/me' },
  { method: 'GET', url: '/v1/org/workspaces' },
  { method: 'GET', url: '/v1/org/customers' },
  { method: 'POST', url: '/v1/org/claim' },
  { method: 'GET', url: '/v1/org/shipments' },
  { method: 'GET', url: '/v1/org/invoices' },
  { method: 'GET', url: '/v1/org/documents' },
  { method: 'GET', url: '/v1/org/documents/:id/download' },
  { method: 'PUT', url: '/v1/org/documents/:id/share' },
  { method: 'GET', url: '/v1/org/tickets' },
  { method: 'POST', url: '/v1/org/tickets' },
  { method: 'GET', url: '/v1/org/tickets/:id' },
  { method: 'POST', url: '/v1/org/tickets/:id/reply' },
  { method: 'GET', url: '/v1/org/seal-lots' },
  { method: 'POST', url: '/v1/org/seal-lots/:lotId/dispatch-request' },
  { method: 'GET', url: '/v1/org/dispatch-requests' },
  // Session-cookie migration: an org session needs somewhere to clear its
  // own cookies server-side (authRoutes is mounted at both prefixes — see
  // index.ts). Everything else /auth/logout does (hr_devices revocation) is
  // staff-only and skipped for an ORG actor inside the handler itself.
  { method: 'POST', url: '/auth/logout' },
  { method: 'POST', url: '/v1/auth/logout' },
];

import fp from 'fastify-plugin';

export function hashApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey).digest('hex');
}

/** Blocks the request with 503 when Platform Settings ▸ Maintenance Mode is
 *  on — the same app_status/SUPER_ADMIN-bypass shape entitlement.ts's
 *  checkEntitlement() already applies per-app (line ~68-74), generalized to
 *  the whole platform. Lives here, not a separate global hook, because this
 *  is the one preHandler every protected route already runs (see
 *  enforceUsageGate below for the established precedent) — and because
 *  /v1/auth/* routes never call authenticate() at all (there's no token yet
 *  at login), they're naturally exempt without any route-prefix allowlist. */
async function enforceMaintenanceGate(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  if (request.user.role === 'SUPER_ADMIN') return false;
  // Runs on every authenticated request. It used to read and parse the whole
  // platform settings row — ~9 MB, because SuperAdmin branding stores every
  // app's logo there — uncached, adding most of a second to each API call
  // (perf audit 2026-11-16). The cached read is invalidated by the SuperAdmin
  // settings save that flips this switch.
  if (await isPlatformInMaintenance()) {
    reply.status(503).send({ error: 'Hudumika is temporarily down for maintenance. Please check back shortly.', code: 'PLATFORM_MAINTENANCE' });
    return true;
  }
  return false;
}

/**
 * OWNER is the person who owns the workspace. Route checks across the API name TENANT_ADMIN as a
 * workspace's highest role, so an owner acts with it: same tenant, same limits, nothing wider.
 * No API can assign OWNER (every role field is a closed list), so this can't be used to gain rights.
 */
function ownerActsAsTenantAdmin(request: FastifyRequest) {
  if ((request.user?.role as string) === 'OWNER') request.user.role = 'TENANT_ADMIN' as JWTPayload['role'];
}

/** Blocks the request with 403 if this tenant has been suspended
 *  (tenants.active = false, set from SuperAdmin ▸ Companies). Login itself
 *  already refuses a suspended tenant's staff (auth.routes.ts POST /login),
 *  but that alone doesn't stop a token issued *before* suspension from
 *  continuing to work for the rest of its lifetime — this is the actual
 *  enforcement point, re-checked on every request the same way
 *  enforceMaintenanceGate/enforceUsageGate below already are. */
async function enforceTenantSuspension(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  // An 'ORG' token carries no tenant_id claim (see ORG_ALLOWED_ROUTES above) —
  // nothing to look up, and not the kind of "tenant" this suspends anyway.
  if (request.user.role === 'SUPER_ADMIN' || !request.user.tenant_id) return false;
  const tenant = await dbPlatform.selectFrom('tenants').select('active')
    .where('id', '=', request.user.tenant_id).executeTakeFirst();
  if (tenant && tenant.active === false) {
    reply.status(403).send({ error: "This organization's account has been suspended. Contact Hudumika support.", code: 'TENANT_SUSPENDED' });
    return true;
  }
  return false;
}

/** Blocks the request with 403 if SuperAdmin ▸ Settings ▸ Security & Sessions
 *  has an IP allowlist configured and this request's IP isn't on it. Empty
 *  list = disabled, the untouched default. SUPER_ADMIN is exempt — an IP
 *  allowlist is meant to protect tenant accounts, and a typo in this exact
 *  field must never be able to lock the platform's own operators out of the
 *  console that would fix it. */
async function enforceIpAllowlist(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  if (request.user.role === 'SUPER_ADMIN') return false;
  const { ipAllowlist } = await getPlatformSecuritySettings();
  if (ipAllowlist.length === 0) return false;
  if (!ipMatchesAllowlist(request.ip, ipAllowlist)) {
    reply.status(403).send({ error: 'Access from this network is not permitted.', code: 'IP_NOT_ALLOWED' });
    return true;
  }
  return false;
}

/** Blocks the request with 402 if this tenant is over its plan's monthly item cap.
 *  Only applies to POST requests on metered routes — see isMeteredPath(). */
async function enforceUsageGate(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  if (request.method !== 'POST' || !isMeteredPath(request.routeOptions?.url || request.raw.url)) return false;
  const gate = await checkUsageLimit(request.user.tenant_id, request.user.role);
  if (gate.exceeded) {
    reply.status(402).send({ error: 'USAGE_LIMIT_EXCEEDED', message: gate.message, used: gate.used, limit: gate.limit });
    return true;
  }
  return false;
}

export const authPlugin = fp(async (fastify: FastifyInstance) => {
  fastify.decorateRequest('apiKeyScopes', null);

  fastify.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const apiKeyHeader = request.headers['x-api-key'];
    if (typeof apiKeyHeader === 'string' && apiKeyHeader.length > 0) {
      const keyHash = hashApiKey(apiKeyHeader);
      // Structurally pre-tenant: the tenant isn't known until this lookup
      // resolves, so it can't be scoped in advance — dbPlatform, not db.
      const row = await dbPlatform.selectFrom('api_keys')
        .selectAll()
        .where('key_hash', '=', keyHash)
        .where('revoked_at', 'is', null)
        .executeTakeFirst();

      if (!row) {
        return reply.status(401).send({ error: 'Unauthorized: Invalid or revoked API key' });
      }

      /**
       * An expired key is not a valid key.
       *
       * Revocation was the only way a key ever stopped working, so every key
       * ever issued stayed live until somebody remembered to go and kill it.
       * A null expiry still means "never", which is what every existing key
       * has — this only enforces a date once one has been set.
       */
      if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
        return reply.status(401).send({
          error: `Unauthorized: this API key expired on ${new Date(row.expires_at).toISOString().slice(0, 10)}.`,
        });
      }

      /**
       * A read-only key may only make safe requests.
       *
       * Scopes are entitlement feature keys, so a key scoped to 'onsite' could
       * read a server and also delete it. Checked here rather than per-route
       * because "does this request write" is a property of the method, and one
       * place that cannot be forgotten beats every handler remembering.
       */
      if (row.read_only && !['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
        return reply.status(403).send({
          error: `This API key is read-only, so it cannot ${request.method} ${request.url}.`,
        });
      }

      request.user = {
        sub: `apikey:${row.id}`,
        tenant_id: row.tenant_id,
        role: row.acting_role as JWTPayload['role'],
        email: '',
        name: row.name,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      };
      request.apiKeyScopes = row.scopes;

      dbPlatform.updateTable('api_keys').set({ last_used_at: new Date() }).where('id', '=', row.id).execute().catch(() => {});
      if (await enforceTenantSuspension(request, reply)) return;
      if (await enforceIpAllowlist(request, reply)) return;
      if (await enforceMaintenanceGate(request, reply)) return;
      if (await enforceUsageGate(request, reply)) return;
      if (await enforceIdempotency(request, reply)) return;
      return;
    }

    // Ondi OAuth access tokens are RS256 JWTs, distinct from Hudumika's
    // session JWTs. Decode only to select the verifier; all claims below are
    // trusted only after verifyJwt() validates the signature and expiry.
    const authorization = request.headers.authorization;
    const bearer = typeof authorization === 'string' && /^Bearer\s/i.test(authorization) ? authorization.slice(7).trim() : '';
    let oauthCandidate = false;
    if (bearer) {
      try {
        const payload = JSON.parse(Buffer.from(bearer.split('.')[1] ?? '', 'base64url').toString('utf8'));
        oauthCandidate = payload?.token_use === 'access';
      } catch { /* The normal JWT verifier will return the standard 401 below. */ }
    }

    if (oauthCandidate) {
      const claims = await verifyJwt(bearer);
      if (!claims || claims.token_use !== 'access' || claims.iss !== issuerUrl() ||
          typeof claims.sub !== 'string' || typeof claims.tenant_id !== 'string' ||
          typeof claims.aud !== 'string' || typeof claims.jti !== 'string' ||
          typeof claims.iat !== 'number' || typeof claims.exp !== 'number') {
        return reply.status(401).send({ error: 'Unauthorized: Invalid or expired Ondi access token' });
      }

      const client = await dbPlatform.selectFrom('ondi_oauth_clients').select('client_id')
        .where('client_id', '=', claims.aud).where('registered_via', '!=', 'mcp_dcr').executeTakeFirst();
      if (!client) return reply.status(401).send({ error: 'Unauthorized: Unknown Ondi OAuth client' });

      const revoked = await isOauthAccessTokenRevoked(claims.jti);
      if (revoked === null) return reply.status(503).send({ error: 'OAuth token revocation check is temporarily unavailable' });
      if (revoked) return reply.status(401).send({ error: 'Unauthorized: Ondi access token has been revoked' });

      // A deleted consent immediately removes API access, including from
      // already-issued tokens. This closes the gap between consent revocation
      // and the token's one-hour expiry.
      const grant = await withTenant(claims.tenant_id, trx => trx.selectFrom('ondi_oauth_consents')
        .select('scopes').where('user_id', '=', claims.sub).where('client_id', '=', claims.aud).executeTakeFirst());
      // Gulax was Gereji (migration 1014): a token or consent from before the rename still
      // carries gereji.* scopes; read them as the gulax.* scopes they became.
      const renamedScope = (s: string) => (s.startsWith('gereji.') ? `gulax.${s.slice(7)}` : s);
      const tokenScopes = String(claims.scope ?? '').split(' ').filter(Boolean).map(renamedScope);
      const grantedScopes: string[] = (grant
        ? (Array.isArray(grant.scopes) ? grant.scopes : JSON.parse(String(grant.scopes ?? '[]')))
        : []).map(renamedScope);
      if (!grant || tokenScopes.some(scope => !grantedScopes.includes(scope))) {
        return reply.status(401).send({ error: 'Unauthorized: Ondi app access has not been granted or has been revoked' });
      }

      const path = request.routeOptions?.url || request.url;
      const resource = oauthResourceForPath(path);
      if (!resource) return reply.status(403).send({ error: 'This API route is not enabled for Ondi app access' });
      const operation = oauthOperationForRequest(request.method, path);
      const resourceScopes = await dbPlatform.selectFrom('oauth_resource_scopes')
        .select(['scope', 'operation', 'is_active', 'requires_tenant_approval', 'requires_hudumika_verification'])
        .where('resource', '=', resource).execute();
      const requiredScopes = resourceScopes.filter(row => row.operation === operation);
      const ownsRequiredScope = requiredScopes.length > 0 && requiredScopes.every(row =>
        row.is_active && !row.requires_tenant_approval && !row.requires_hudumika_verification &&
        tokenScopes.includes(row.scope) && grantedScopes.includes(row.scope));
      if (!ownsRequiredScope) {
        return reply.status(403).send({ error: 'The Ondi access token does not have all required scopes for this API resource', resource, operation });
      }

      const user = await withTenant(claims.tenant_id, trx => trx.selectFrom('users')
        .select(['id', 'tenant_id', 'role', 'email', 'name', 'active'])
        .where('id', '=', claims.sub).executeTakeFirst());
      if (!user || !user.active) return reply.status(401).send({ error: 'Unauthorized: Workspace account is inactive' });

      request.user = {
        sub: user.id,
        tenant_id: user.tenant_id,
        role: user.role as JWTPayload['role'],
        email: loginEmail(user),
        name: user.name,
        iat: Number(claims.iat),
        exp: Number(claims.exp),
      };
      ownerActsAsTenantAdmin(request);
      request.apiKeyScopes = null;
      if (await enforceTenantSuspension(request, reply)) return;
      if (await enforceIpAllowlist(request, reply)) return;
      if (await enforceMaintenanceGate(request, reply)) return;
      if (await enforceUsageGate(request, reply)) return;
      if (await enforceIdempotency(request, reply)) return;
      return;
    }

    try {
      await request.jwtVerify();
    } catch (err) {
      return reply.status(401).send({ error: 'Unauthorized: Invalid or expired token' });
    }
    ownerActsAsTenantAdmin(request);

    // Cookie-priority extraction (lib/cookies.ts's extractToken) means the
    // absence of an Authorization header is exactly the signal that this
    // request's credential was the ambient session cookie, not something
    // explicitly attached — the double-submit CSRF check only applies to
    // that case (see middleware/csrf.ts's own doc comment for why).
    if (!verifyCsrf(request, reply, !request.headers.authorization)) return;

    // A refresh token is not a key to the API. It is long-lived on purpose and
    // only /auth/refresh accepts it; without this check the split between the
    // two lifetimes would buy nothing.
    if ((request.user as any).typ === 'refresh') {
      return reply.status(401).send({ error: 'Unauthorized: refresh tokens cannot be used for API requests' });
    }

    // A Bliss meeting-guest token (calls.routes.ts's calls-public routes,
    // GUEST role comment in @hudumika/types) was never a real login and has
    // zero legitimate REST surface — unlike ORG it gets no allowlist at all.
    // Its only valid use is the /v1/calls/signal WebSocket, which verifies
    // it separately, inline, and never goes through this decorator. Checked
    // here, at the one chokepoint every authenticated route already passes
    // through, so no individual route file can forget it.
    if ((request.user as any).typ === 'guest') {
      return reply.status(401).send({ error: 'Unauthorized: guest sessions cannot be used for API requests' });
    }

    // See TWOFA_SETUP_ALLOWED_ROUTES above. Falls through to the gates below
    // (tenant suspension, IP allowlist, maintenance) rather than returning
    // early — same shape as the ORG check just below — since none of those
    // should be bypassable just because 2FA enrollment isn't finished yet.
    if ((request.user as any).typ === 'twofa_setup') {
      const url = request.routeOptions?.url;
      const allowed = TWOFA_SETUP_ALLOWED_ROUTES.some(r => r.method === request.method && r.url === url);
      // The token is valid and identifies the user; it simply is not
      // authorized for this route until enrollment is complete. Returning
      // 401 makes the SPA treat this restricted setup session as expired,
      // attempt refresh, then clear the user's login state.
      if (!allowed) return reply.status(403).send({ error: 'Finish setting up two-factor authentication before accessing this page', code: 'TWOFA_SETUP_REQUIRED' });
    }

    // See ORG_ALLOWED_ROUTES above — an org token has no tenant_id claim and
    // must never reach a route that assumes one.
    if ((request.user.role as string) === 'ORG') {
      const url = request.routeOptions?.url;
      const allowed = ORG_ALLOWED_ROUTES.some(r => r.method === request.method && r.url === url);
      // ORG credentials are valid but intentionally limited to the org
      // portal. This is authorization failure, not an expired session.
      if (!allowed) return reply.status(403).send({ error: 'Not available for this account type' });
    }

    // Access tokens now expire, but expiry alone cannot end a session early —
    // device_id (see auth.routes.ts login / hr_devices.revoked_at) is what
    // "Sign Out" in Workspace ▸ Security revokes, re-checked live on every
    // request rather than trusting what the token claimed at sign-in.
    if (request.user.device_id) {
      // Also structurally pre-tenant-context for this check — it exists to
      // catch a revoked session regardless of what the token itself claims.
      const device = await dbPlatform.selectFrom('hr_devices').select(['revoked_at', 'last_used_at'])
        .where('id', '=', request.user.device_id).executeTakeFirst();
      if (device?.revoked_at) {
        return reply.status(401).send({ error: 'Unauthorized: Session has been signed out' });
      }

      // Session-timeout policy (Ondi M8, Enterprise ▸ Policies) — previously
      // saved (tenant_settings.settings.sessionPolicy.timeoutMinutes) but
      // never actually read back anywhere, so setting it did nothing. Wired
      // in here rather than left decorative, using the exact same "re-check
      // live on every request" shape the revocation check above already
      // proved out. last_used_at is bumped at login and on every token
      // refresh (auth.routes.ts) — a refresh only happens while the SPA is
      // actively in use, so its age is a real idle-time signal, not always
      // "now". A tenant with no policy configured enforces nothing (the
      // untouched default), same as before this existed.
      if (device?.last_used_at) {
        // Only the policy key: the tenant's settings row also carries its
        // base64 logos and favicon, which this per-request check never needs.
        const settingsRow = await dbPlatform.selectFrom('tenant_settings')
          .select(sql<any>`settings -> 'sessionPolicy'`.as('sessionPolicy'))
          .where('tenant_id', '=', request.user.tenant_id).executeTakeFirst();
        const settings = settingsRow ? { sessionPolicy: settingsRow.sessionPolicy } : null;
        // A tenant's own policy wins when set; otherwise fall back to
        // SuperAdmin ▸ Settings ▸ Security & Sessions' platform-wide default
        // (also previously saved and never read) — same "untouched default
        // enforces nothing" rule if neither is configured.
        let timeoutMinutes: number | undefined = settings?.sessionPolicy?.timeoutMinutes;
        if (typeof timeoutMinutes !== 'number' || timeoutMinutes <= 0) {
          const platformHours = (await getPlatformSecuritySettings()).sessionTimeoutHours;
          timeoutMinutes = platformHours > 0 ? platformHours * 60 : undefined;
        }
        if (typeof timeoutMinutes === 'number' && timeoutMinutes > 0) {
          const idleMs = Date.now() - new Date(device.last_used_at).getTime();
          if (idleMs > timeoutMinutes * 60 * 1000) {
            return reply.status(401).send({ error: 'Unauthorized: Session expired due to inactivity' });
          }
        }
      }
    }

    if (await enforceTenantSuspension(request, reply)) return;
    if (await enforceIpAllowlist(request, reply)) return;
    if (await enforceMaintenanceGate(request, reply)) return;
    if (await enforceUsageGate(request, reply)) return;
    await enforceIdempotency(request, reply);
  });

  registerIdempotencyHooks(fastify);
});
