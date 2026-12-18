import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'crypto';
import { Redis } from 'ioredis';
import { dbPlatform, withTenant } from '../db/client.js';
import { verifyPassword } from '../lib/password.js';
import { signJwt, verifyJwt, verifyPkce, issuerUrl } from '../lib/oidc.js';
import { recordAuthEvent } from '../lib/audit-chain.js';
import { emitDomainEventStandalone } from '../services/domain-events.service.js';
import { env } from '../config/env.js';
import { OIDC_IDENTITY_SCOPES, grantedScopes } from '../lib/ondi-oauth-access.js';

/**
 * Ondi's OAuth 2.0 / OpenID Connect provider (M6) — authorization code +
 * PKCE, first-party client auto-approval, RS256 ID tokens. Makes Ondi
 * *capable* of being the platform's SSO; does not touch /auth/login or any
 * existing session — that cutover is M7, separate and later. Every route
 * here issues its own OAuth tokens, never a platform session cookie.
 */
// ioredis reconnects on its own retry strategy after a transient error —
// this used to call .disconnect() (which cancels that strategy) and null
// the reference on the very first error, so a momentary Redis blip left
// every route below permanently 503ing until the process restarted, even
// once Redis was healthy again. Keeping the instance and gating on
// `.status` instead lets it recover on its own.
let redisClient: Redis | null = null;
try {
  redisClient = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, connectTimeout: 1500, enableOfflineQueue: false });
  redisClient.on('error', () => { /* ioredis logs and retries internally; an unhandled listener would crash the process */ });
} catch { redisClient = null; }
function redisReady(client: Redis | null): client is Redis { return !!client && client.status === 'ready'; }

/** `null` means revocation state could not be checked and callers must fail closed. */
export async function isOauthAccessTokenRevoked(jti: string): Promise<boolean | null> {
  if (!redisReady(redisClient)) return null;
  return (await redisClient.get(revokedKey(jti))) !== null;
}

const AUTH_CODE_TTL = 120;
const ACCESS_TOKEN_TTL = 60 * 60;
const REFRESH_TOKEN_TTL = 30 * 24 * 60 * 60;
const codeKey = (code: string) => `ondi:oauth:code:${code}`;
const refreshKey = (token: string) => `ondi:oauth:refresh:${token}`;
const revokedKey = (jti: string) => `ondi:oauth:revoked:${jti}`;

const authorizeQuerySchema = z.object({
  client_id: z.string().min(1),
  redirect_uri: z.string().url(),
  scope: z.string().default('openid'),
  state: z.string().optional(),
  nonce: z.string().optional(),
  code_challenge: z.string().optional(),
  code_challenge_method: z.enum(['S256']).optional(),
  response_type: z.literal('code').default('code'),
});

async function loadClient(clientId: string) {
  // Clients from the MCP gateway's open registration endpoint (migration 914)
  // only ever get MCP tokens from /v1/mcp/oauth/*. Treating them as unknown
  // here keeps open registration from becoming a way to request the REST API
  // scopes this provider grants.
  return dbPlatform.selectFrom('ondi_oauth_clients').selectAll().where('client_id', '=', clientId)
    .where('registered_via', '!=', 'mcp_dcr').executeTakeFirst();
}

async function unavailableApiScope(scopes: string[]): Promise<string | null> {
  const apiScopes = [...new Set(scopes.filter(s => !OIDC_IDENTITY_SCOPES.has(s)))];
  if (apiScopes.length === 0) return null;
  const registered = await dbPlatform.selectFrom('oauth_resource_scopes')
    .select(['scope', 'requires_tenant_approval', 'requires_hudumika_verification', 'is_active'])
    .where('scope', 'in', apiScopes).execute();
  const byScope = new Map(registered.map(row => [row.scope, row]));
  return apiScopes.find(scopeName => {
    const row = byScope.get(scopeName);
    return !row || !row.is_active || row.requires_tenant_approval || row.requires_hudumika_verification;
  }) ?? null;
}

function claimsForUser(user: any, scopes: string[]) {
  const claims: Record<string, unknown> = { sub: user.id, tenant_id: user.tenant_id, role: user.role };
  if (scopes.includes('profile')) claims.name = user.name;
  if (scopes.includes('email')) claims.email = user.email;
  return claims;
}

export async function ondiOauthRoutes(fastify: FastifyInstance) {
  fastify.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_request, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(String(body))));
  });

  /**
   * GET /v1/ondi/oauth/authorize/info
   * Authenticated (existing Hudumika session) — what the consent screen
   * needs to render, or a signal to skip it entirely.
   */
  fastify.get('/authorize/info', { preHandler: fastify.authenticate }, async (request, reply) => {
    const q = authorizeQuerySchema.safeParse(request.query);
    if (!q.success) return reply.status(400).send({ error: 'Invalid authorization request', details: q.error.flatten() });
    const { client_id, redirect_uri, scope } = q.data;

    const client = await loadClient(client_id);
    if (!client) return reply.status(400).send({ error: 'Unknown client_id' });
    const redirectUris = Array.isArray(client.redirect_uris) ? client.redirect_uris : JSON.parse(client.redirect_uris ?? '[]');
    if (!redirectUris.includes(redirect_uri)) return reply.status(400).send({ error: 'redirect_uri is not registered for this client' });

    const scopes = scope.split(' ').filter(Boolean);
    const unavailable = await unavailableApiScope(scopes);
    if (unavailable) return reply.status(400).send({ error: 'invalid_scope', error_description: `The requested scope is unknown or requires an approval flow that is not available: ${unavailable}` });
    const user = request.user;
    const existingConsent = await withTenant(user.tenant_id, trx => trx.selectFrom('ondi_oauth_consents')
      .select('scopes').where('user_id', '=', user.sub).where('client_id', '=', client_id).executeTakeFirst());
    const grantedScopes: string[] = existingConsent ? (Array.isArray(existingConsent.scopes) ? existingConsent.scopes : JSON.parse(existingConsent.scopes ?? '[]')) : [];
    const alreadyConsented = scopes.every(s => grantedScopes.includes(s));

    // Who is sharing, from which workspace, and what each API scope means.
    const account = await withTenant(user.tenant_id, trx => trx.selectFrom('users').select(['id', 'name', 'email'])
      .where('id', '=', user.sub).where('tenant_id', '=', user.tenant_id).executeTakeFirst());
    const tenant = await dbPlatform.selectFrom('tenants').select('name').where('id', '=', user.tenant_id).executeTakeFirst();
    const apiScopes = scopes.filter(s => !OIDC_IDENTITY_SCOPES.has(s));
    const described = apiScopes.length === 0 ? [] : await dbPlatform.selectFrom('oauth_resource_scopes')
      .select(['scope', 'description']).where('scope', 'in', apiScopes).execute();

    return {
      client: { client_id: client.client_id, name: client.name, logo_url: client.logo_url, first_party: client.first_party },
      account: account ? { id: account.id, name: account.name, email: account.email } : null,
      workspace: tenant?.name ?? null,
      scopes,
      scope_descriptions: Object.fromEntries(described.map(row => [row.scope, row.description])),
      // First-party apps can skip consent for sign-in identity only. Data/API
      // scopes require an explicit grant once; a saved grant can then be
      // reused until the user revokes it.
      auto_approve: alreadyConsented || (client.first_party && scopes.every(s => OIDC_IDENTITY_SCOPES.has(s))),
    };
  });

  /**
   * POST /v1/ondi/oauth/authorize/approve
   * Authenticated — issues a real authorization code and records consent.
   */
  fastify.post('/authorize/approve', { preHandler: fastify.authenticate }, async (request, reply) => {
    if (!redisReady(redisClient)) return reply.status(503).send({ error: 'Sign-in is temporarily unavailable. Try again shortly.' });
    const q = authorizeQuerySchema.safeParse(request.body);
    if (!q.success) return reply.status(400).send({ error: 'Invalid authorization request', details: q.error.flatten() });
    const { client_id, redirect_uri, scope, state, nonce, code_challenge, code_challenge_method } = q.data;

    const client = await loadClient(client_id);
    if (!client) return reply.status(400).send({ error: 'Unknown client_id' });
    const redirectUris = Array.isArray(client.redirect_uris) ? client.redirect_uris : JSON.parse(client.redirect_uris ?? '[]');
    if (!redirectUris.includes(redirect_uri)) return reply.status(400).send({ error: 'redirect_uri is not registered for this client' });

    // A public client (no client_secret_hash — a native app or SPA that
    // can't hold a secret) has nothing else authenticating its /token call:
    // without a mandatory PKCE challenge here, a code intercepted off the
    // redirect (a malicious app on the same device, a leaky browser history)
    // could be redeemed by anyone. A confidential client's secret already
    // serves that purpose, so PKCE stays optional there.
    if (!client.client_secret_hash && !code_challenge) {
      reply.status(400);
      return { error: 'invalid_request', error_description: 'code_challenge (PKCE) is required for this client.' };
    }

    const user = request.user;
    const requested = scope.split(' ').filter(Boolean);
    // The person may untick data permissions on the consent screen. Only codes the app asked for
    // can be granted, and the sign-in ones always are; with no list, everything asked for is.
    const ticked = z.array(z.string()).optional().safeParse((request.body as Record<string, unknown> | undefined)?.granted_scopes);
    if (!ticked.success) return reply.status(400).send({ error: 'Invalid authorization request', details: ticked.error.flatten() });
    const scopes = grantedScopes(requested, ticked.data);

    // OIDC identity scopes are handled by /userinfo. API scopes must exist in
    // the platform catalogue and must not depend on approval workflows that
    // are not yet implemented (for example payroll, identity, or banking).
    const unavailable = await unavailableApiScope(scopes);
    if (unavailable) return reply.status(400).send({ error: 'invalid_scope', error_description: `The requested scope is unknown or requires an approval flow that is not available: ${unavailable}` });

    await withTenant(user.tenant_id, trx => trx.insertInto('ondi_oauth_consents').values({
      tenant_id: user.tenant_id, user_id: user.sub, client_id, scopes: JSON.stringify(scopes),
    }).onConflict(oc => oc.columns(['user_id', 'client_id']).doUpdateSet({ scopes: JSON.stringify(scopes), granted_at: new Date() })).execute());

    emitDomainEventStandalone(user.tenant_id, {
      type: 'ondi.oauth_consent_granted', sourceApp: 'ondi', entityType: 'oauth_consent', entityId: null,
      payload: { clientId: client_id, clientName: client.name, scopes },
      actorId: user.sub,
    }).catch(err => console.error('[Ondi] oauth_consent_granted emit failed:', err?.message));

    const code = crypto.randomBytes(32).toString('base64url');
    await redisClient.set(codeKey(code), JSON.stringify({
      userId: user.sub, tenantId: user.tenant_id, clientId: client_id, redirectUri: redirect_uri,
      scope: scopes.join(' '), nonce, codeChallenge: code_challenge, codeChallengeMethod: code_challenge_method,
    }), 'EX', AUTH_CODE_TTL);

    await recordAuthEvent(user.tenant_id, user.sub, 'login_success', { metadata: { via: 'oauth_authorize', client_id } });

    const url = new URL(redirect_uri);
    url.searchParams.set('code', code);
    if (state) url.searchParams.set('state', state);
    return { redirect_url: url.toString() };
  });

  /**
   * POST /v1/ondi/oauth/token
   */
  fastify.post('/token', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!redisReady(redisClient)) return reply.status(503).send({ error: 'temporarily_unavailable' });
    const body = z.object({
      grant_type: z.enum(['authorization_code', 'refresh_token']),
      code: z.string().optional(),
      redirect_uri: z.string().optional(),
      code_verifier: z.string().optional(),
      refresh_token: z.string().optional(),
      client_id: z.string().min(1),
      client_secret: z.string().optional(),
    }).parse(request.body);

    const client = await loadClient(body.client_id);
    if (!client) return reply.status(401).send({ error: 'invalid_client' });
    if (client.client_secret_hash) {
      if (!body.client_secret || !verifyPassword(body.client_secret, client.client_secret_hash)) {
        return reply.status(401).send({ error: 'invalid_client' });
      }
    }

    let userId: string, tenantId: string, scope: string, nonce: string | undefined;

    if (body.grant_type === 'authorization_code') {
      if (!body.code) return reply.status(400).send({ error: 'invalid_request', error_description: 'code is required' });
      const raw = await redisClient.get(codeKey(body.code));
      if (!raw) return reply.status(400).send({ error: 'invalid_grant', error_description: 'Code is invalid or expired' });
      await redisClient.del(codeKey(body.code)); // single use

      const grant = JSON.parse(raw) as { userId: string; tenantId: string; clientId: string; redirectUri: string; scope: string; nonce?: string; codeChallenge?: string; codeChallengeMethod?: string };
      if (grant.clientId !== body.client_id) return reply.status(400).send({ error: 'invalid_grant' });
      if (body.redirect_uri && grant.redirectUri !== body.redirect_uri) return reply.status(400).send({ error: 'invalid_grant', error_description: 'redirect_uri mismatch' });
      if (grant.codeChallenge) {
        if (!body.code_verifier || !verifyPkce(body.code_verifier, grant.codeChallenge)) {
          return reply.status(400).send({ error: 'invalid_grant', error_description: 'PKCE verification failed' });
        }
      }
      userId = grant.userId; tenantId = grant.tenantId; scope = grant.scope; nonce = grant.nonce;
    } else {
      if (!body.refresh_token) return reply.status(400).send({ error: 'invalid_request', error_description: 'refresh_token is required' });
      const raw = await redisClient.get(refreshKey(body.refresh_token));
      if (!raw) return reply.status(400).send({ error: 'invalid_grant', error_description: 'Refresh token is invalid or expired' });
      const grant = JSON.parse(raw) as { userId: string; tenantId: string; clientId: string; scope: string };
      if (grant.clientId !== body.client_id) return reply.status(400).send({ error: 'invalid_grant' });
      userId = grant.userId; tenantId = grant.tenantId; scope = grant.scope;
    }

    const user = await withTenant(tenantId, trx => trx.selectFrom('users').selectAll().where('id', '=', userId).executeTakeFirst());
    if (!user || !user.active) return reply.status(400).send({ error: 'invalid_grant', error_description: 'Account is no longer active' });

    const scopes = scope.split(' ').filter(Boolean);
    const now = Math.floor(Date.now() / 1000);
    const issuer = issuerUrl();
    const accessJti = crypto.randomUUID();

    const accessToken = await signJwt({
      iss: issuer, sub: user.id, aud: body.client_id, tenant_id: user.tenant_id, role: user.role,
      scope: scopes.join(' '), token_use: 'access', jti: accessJti, iat: now, exp: now + ACCESS_TOKEN_TTL,
    });

    let idToken: string | undefined;
    if (scopes.includes('openid')) {
      idToken = await signJwt({
        iss: issuer, aud: body.client_id, iat: now, exp: now + ACCESS_TOKEN_TTL,
        ...(nonce ? { nonce } : {}),
        ...claimsForUser(user, scopes),
      });
    }

    const newRefreshToken = crypto.randomBytes(32).toString('base64url');
    await redisClient.set(refreshKey(newRefreshToken), JSON.stringify({ userId: user.id, tenantId: user.tenant_id, clientId: body.client_id, scope: scopes.join(' ') }), 'EX', REFRESH_TOKEN_TTL);
    // Old refresh token, if this was a refresh grant, is single-use — issued
    // fresh above, and the one just spent was already deleted by whoever
    // reads it next; simplest correct behaviour is just not re-storing it.
    if (body.grant_type === 'refresh_token' && body.refresh_token) await redisClient.del(refreshKey(body.refresh_token));

    return {
      access_token: accessToken,
      ...(idToken ? { id_token: idToken } : {}),
      refresh_token: newRefreshToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL,
      scope: scopes.join(' '),
    };
  });

  /**
   * GET /v1/ondi/oauth/userinfo — Bearer access_token, not a platform
   * session cookie.
   */
  fastify.get('/userinfo', async (request, reply) => {
    const auth = request.headers.authorization;
    if (!auth || !/^Bearer\s/i.test(auth)) return reply.status(401).send({ error: 'invalid_token' });
    const token = auth.slice(7);
    const claims = await verifyJwt(token);
    if (!claims || claims.token_use !== 'access') return reply.status(401).send({ error: 'invalid_token' });
    if (claims.jti && redisClient && await redisClient.get(revokedKey(claims.jti))) return reply.status(401).send({ error: 'invalid_token' });

    const user = await withTenant(claims.tenant_id, trx => trx.selectFrom('users').selectAll().where('id', '=', claims.sub).executeTakeFirst());
    if (!user || !user.active) return reply.status(401).send({ error: 'invalid_token' });

    const scopes = String(claims.scope ?? '').split(' ').filter(Boolean);
    return claimsForUser(user, scopes);
  });

  /**
   * POST /v1/ondi/oauth/introspect (RFC 7662)
   */
  fastify.post('/introspect', async (request, reply) => {
    const { token, client_id, client_secret } = z.object({
      token: z.string().min(1),
      client_id: z.string().min(1),
      client_secret: z.string().optional(),
    }).parse(request.body);

    // RFC 7662 §2.1 requires the introspection endpoint to authenticate its
    // caller. Without this, anyone holding a token string (or scanning
    // random ones) could probe token validity/claims with no registration
    // at all. Same client-auth shape as /token above: a confidential client
    // proves its secret; a public client is identified by client_id alone.
    const client = await loadClient(client_id);
    if (!client) return reply.status(401).send({ error: 'invalid_client' });
    if (client.client_secret_hash) {
      if (!client_secret || !verifyPassword(client_secret, client.client_secret_hash)) {
        return reply.status(401).send({ error: 'invalid_client' });
      }
    }

    const claims = await verifyJwt(token);
    if (!claims) return { active: false };
    if (claims.jti && redisClient && await redisClient.get(revokedKey(claims.jti))) return { active: false };
    // HUD-0104: the client-auth check above stops an unregistered caller
    // from probing token validity, but until now said nothing about
    // *which* registered client was asking — any client, using its own
    // valid credentials, could introspect a token minted for a completely
    // different client and learn its owning user, scopes and lifetime.
    // RFC 7662's own security considerations assume the caller is either
    // the resource server or the token's own client; scoping the response
    // to `aud === client_id` closes the gap the same "don't distinguish
    // revoked from not-yours" way `active: false` already treats an
    // invalid/revoked token, rather than a distinguishable 403.
    if (claims.aud !== client_id) return { active: false };
    return { active: true, sub: claims.sub, aud: claims.aud, iss: claims.iss, exp: claims.exp, iat: claims.iat, scope: claims.scope, token_use: claims.token_use };
  });

  /**
   * GET /v1/ondi/oauth/consents — Ondi Personal ▸ Apps. Every third-party
   * (or first-party) app this user has ever granted access to, for their
   * own "what have I authorized" review. Two queries rather than one join:
   * ondi_oauth_consents is RLS-scoped per-tenant (withTenant), while
   * ondi_oauth_clients is a platform-global table read via dbPlatform —
   * simplest to fetch each on its own connection and merge in JS.
   */
  fastify.get('/consents', { preHandler: fastify.authenticate }, async (request) => {
    const user = request.user;
    const consents = await withTenant(user.tenant_id, trx => trx.selectFrom('ondi_oauth_consents')
      .select(['id', 'client_id', 'scopes', 'granted_at'])
      .where('user_id', '=', user.sub)
      .orderBy('granted_at', 'desc')
      .execute());
    if (consents.length === 0) return [];

    const clientIds = [...new Set(consents.map(c => c.client_id))];
    const clients = await dbPlatform.selectFrom('ondi_oauth_clients')
      .select(['client_id', 'name', 'logo_url', 'first_party'])
      .where('client_id', 'in', clientIds)
      .execute();
    const byId = new Map(clients.map(c => [c.client_id, c]));

    return consents.map(c => ({
      id: c.id,
      client_id: c.client_id,
      client_name: byId.get(c.client_id)?.name ?? c.client_id,
      logo_url: byId.get(c.client_id)?.logo_url ?? null,
      first_party: byId.get(c.client_id)?.first_party ?? false,
      scopes: Array.isArray(c.scopes) ? c.scopes : JSON.parse(c.scopes ?? '[]'),
      granted_at: c.granted_at,
    }));
  });

  /**
   * GET /v1/ondi/oauth/clients/first-party — Ondi Personal ▸ Apps's
   * "Connect a Hudumika app" picker. Only the name/logo a picker needs, and
   * only first-party clients — third-party apps are never self-connectable
   * this way, see POST /consents/preauthorize below.
   */
  fastify.get('/clients/first-party', { preHandler: fastify.authenticate }, async () => {
    return dbPlatform.selectFrom('ondi_oauth_clients')
      .select(['client_id', 'name', 'logo_url'])
      .where('first_party', '=', true)
      .orderBy('name', 'asc')
      .execute();
  });

  /**
   * POST /v1/ondi/oauth/consents/preauthorize — self-service "connect" for
   * one of Hudumika's own first-party apps. A first-party client already
   * auto-approves at /authorize/info (no consent screen ever shown to the
   * user), so this doesn't grant anything a visit to that app wouldn't
   * already grant automatically — it just creates that same consent row up
   * front, so the app shows on this user's Authorized Apps list before
   * they've actually opened it. Deliberately first-party-only: an arbitrary
   * third-party client cannot be self-approved this way, only Hudumika's
   * own apps (registering *those* is the separate, admin-gated
   * POST /v1/ondi/oauth-clients in ondi.routes.ts).
   */
  fastify.post('/consents/preauthorize', { preHandler: fastify.authenticate }, async (request, reply) => {
    const { client_id } = z.object({ client_id: z.string().min(1) }).parse(request.body);
    const client = await loadClient(client_id);
    if (!client || !client.first_party) {
      return reply.status(400).send({ error: "Only Hudumika's own apps can be connected this way." });
    }

    const user = request.user;
    const scopes = ['openid', 'profile', 'email'];
    await withTenant(user.tenant_id, trx => trx.insertInto('ondi_oauth_consents').values({
      tenant_id: user.tenant_id, user_id: user.sub, client_id, scopes: JSON.stringify(scopes),
    }).onConflict(oc => oc.columns(['user_id', 'client_id']).doUpdateSet({ scopes: JSON.stringify(scopes), granted_at: new Date() })).execute());

    await recordAuthEvent(user.tenant_id, user.sub, 'oauth_consent_granted', { metadata: { via: 'oauth_preauthorize', client_id } });

    emitDomainEventStandalone(user.tenant_id, {
      type: 'ondi.oauth_consent_granted', sourceApp: 'ondi', entityType: 'oauth_consent', entityId: null,
      payload: { clientId: client_id, clientName: client.name, scopes },
      actorId: user.sub,
    }).catch(err => console.error('[Ondi] oauth_consent_granted emit failed:', err?.message));

    return { success: true };
  });

  /**
   * DELETE /v1/ondi/oauth/consents/:id — revoke a standing grant. Clears
   * the consent row so the next /authorize prompts again; does not reach
   * into Redis for any access/refresh token already issued under it (no
   * index from consent → token exists), so an already-live token from this
   * app keeps working until it naturally expires — same limitation noted
   * on POST /revoke above, not a new gap introduced here.
   */
  fastify.delete<{ Params: { id: string } }>('/consents/:id', { preHandler: fastify.authenticate }, async (request, reply) => {
    const user = request.user;
    return withTenant(user.tenant_id, async (trx) => {
      const deleted = await trx.deleteFrom('ondi_oauth_consents')
        .where('id', '=', request.params.id)
        .where('user_id', '=', user.sub)
        .returning(['id', 'client_id'])
        .executeTakeFirst();
      if (!deleted) { reply.status(404); return { error: 'Not found' }; }
      await recordAuthEvent(user.tenant_id, user.sub, 'oauth_consent_revoked', { metadata: { consent_id: request.params.id } });

      const client = await loadClient(deleted.client_id);
      emitDomainEventStandalone(user.tenant_id, {
        type: 'ondi.oauth_consent_revoked', sourceApp: 'ondi', entityType: 'oauth_consent', entityId: null,
        payload: { clientId: deleted.client_id, clientName: client?.name ?? deleted.client_id },
        actorId: user.sub,
      }).catch(err => console.error('[Ondi] oauth_consent_revoked emit failed:', err?.message));

      return { success: true };
    });
  });

  /**
   * POST /v1/ondi/oauth/revoke (RFC 7009)
   */
  fastify.post('/revoke', async (request) => {
    const { token } = z.object({ token: z.string().min(1) }).parse(request.body);
    if (!redisReady(redisClient)) return { success: true };
    // A refresh token is opaque (not a JWT) — try deleting it as one directly.
    await redisClient.del(refreshKey(token));
    // An access token is a JWT — mark its jti revoked for however long it
    // would otherwise have been valid, rather than trying to delete
    // something that isn't stored anywhere to begin with.
    const claims = await verifyJwt(token);
    if (claims?.jti && typeof claims.exp === 'number') {
      const ttl = Math.max(1, claims.exp - Math.floor(Date.now() / 1000));
      await redisClient.set(revokedKey(claims.jti), '1', 'EX', ttl);
    }
    return { success: true };
  });
}
