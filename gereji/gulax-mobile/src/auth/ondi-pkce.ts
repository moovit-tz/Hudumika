import crypto from 'node:crypto';
import type { MobileEnvConfig } from '../config/env.js';

export const MOBILE_ONDI_SCOPES =
  'openid profile email offline_access gereji.read gereji.write customers.read';

export interface MobileOndiSession {
  accessToken: string;
  refreshToken: string | null;
  expiresAtSec: number;
  userId: string;
  tenantId: string;
  role: string;
  name: string;
  email: string;
}

export interface TokenStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

const SESSION_KEY = 'gulax.ondi.session.v1';

export function base64UrlEncode(buf: Uint8Array): string {
  const b64 = Buffer.from(buf).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function createPkcePair(randomBytesFn: (len: number) => Uint8Array = (n) => crypto.randomBytes(n)) {
  const verifier = base64UrlEncode(randomBytesFn(32));
  const digest = crypto.createHash('sha256').update(verifier).digest();
  const challenge = base64UrlEncode(digest);
  const state = base64UrlEncode(randomBytesFn(16));
  return { verifier, challenge, challengeMethod: 'S256' as const, state };
}

export async function discoverOndiEndpoints(
  issuer: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ authorization_endpoint: string; token_endpoint: string; revocation_endpoint?: string }> {
  const res = await fetchImpl(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`);
  if (!res.ok) {
    throw new Error(`Ondi discovery failed (${res.status})`);
  }
  const doc = (await res.json()) as {
    authorization_endpoint?: string;
    token_endpoint?: string;
    revocation_endpoint?: string;
  };
  if (!doc.authorization_endpoint || !doc.token_endpoint) {
    throw new Error('Ondi discovery metadata is incomplete');
  }
  return {
    authorization_endpoint: doc.authorization_endpoint,
    token_endpoint: doc.token_endpoint,
    revocation_endpoint: doc.revocation_endpoint,
  };
}

export async function exchangeOndiPkceCode(params: {
  config: MobileEnvConfig;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}): Promise<MobileOndiSession> {
  const fetchFn = params.fetchImpl ?? fetch;
  const oidc = await discoverOndiEndpoints(params.config.ondiIssuer, fetchFn);
  const tokenRes = await fetchFn(oidc.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: params.config.ondiClientId,
      code: params.code,
      code_verifier: params.codeVerifier,
      redirect_uri: params.redirectUri,
    }).toString(),
  });
  if (!tokenRes.ok) {
    throw new Error(`Ondi token exchange failed (${tokenRes.status})`);
  }
  const tokens = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!tokens.access_token) {
    throw new Error('Ondi token response missing access_token');
  }

  return hydrateSessionFromHudumika(params.config.hudumikaApiUrl, tokens.access_token, tokens.refresh_token ?? null, tokens.expires_in ?? 3600, fetchFn);
}

export async function hydrateSessionFromHudumika(
  hudumikaApiUrl: string,
  accessToken: string,
  refreshToken: string | null,
  expiresInSec: number,
  fetchImpl: typeof fetch = fetch,
): Promise<MobileOndiSession> {
  const meRes = await fetchImpl(`${hudumikaApiUrl.replace(/\/+$/, '')}/v1/gulax/me`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!meRes.ok) {
    throw new Error(`Identity verification failed (${meRes.status})`);
  }
  const me = (await meRes.json()) as {
    user?: { id?: string; role?: string; name?: string; email?: string | null };
    tenant?: { id?: string };
  };
  if (!me.user?.id || !me.tenant?.id) {
    throw new Error('Ondi user has no active workspace entitlement for Gulax');
  }
  return {
    accessToken,
    refreshToken,
    expiresAtSec: Math.floor(Date.now() / 1000) + expiresInSec,
    userId: me.user.id,
    tenantId: me.tenant.id,
    role: String(me.user.role ?? ''),
    name: me.user.name ?? '',
    email: me.user.email ?? '',
  };
}

export async function refreshMobileSession(params: {
  config: MobileEnvConfig;
  session: MobileOndiSession;
  storage?: TokenStorage;
  fetchImpl?: typeof fetch;
}): Promise<MobileOndiSession> {
  if (!params.session.refreshToken) {
    if (params.storage) await params.storage.deleteItem(SESSION_KEY);
    throw new Error('Refresh token missing; re-authentication required');
  }
  const fetchFn = params.fetchImpl ?? fetch;
  const oidc = await discoverOndiEndpoints(params.config.ondiIssuer, fetchFn);
  const res = await fetchFn(oidc.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: params.config.ondiClientId,
      refresh_token: params.session.refreshToken,
    }).toString(),
  });
  if (!res.ok) {
    if (params.storage) await params.storage.deleteItem(SESSION_KEY);
    throw new Error(`Session refresh refused (${res.status}); re-authentication required`);
  }
  const body = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!body.access_token) {
    if (params.storage) await params.storage.deleteItem(SESSION_KEY);
    throw new Error('Refresh response missing access_token');
  }
  const refreshed = await hydrateSessionFromHudumika(
    params.config.hudumikaApiUrl,
    body.access_token,
    body.refresh_token ?? params.session.refreshToken,
    body.expires_in ?? 3600,
    fetchFn,
  );
  if (params.storage) await saveSession(params.storage, refreshed);
  return refreshed;
}

export async function revokeAndSignOut(params: {
  config: MobileEnvConfig;
  session: MobileOndiSession | null;
  storage: TokenStorage;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchFn = params.fetchImpl ?? fetch;
  if (params.session?.accessToken) {
    try {
      const oidc = await discoverOndiEndpoints(params.config.ondiIssuer, fetchFn);
      if (oidc.revocation_endpoint) {
        await fetchFn(oidc.revocation_endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            token: params.session.refreshToken ?? params.session.accessToken,
            client_id: params.config.ondiClientId,
          }).toString(),
        });
      }
    } catch {
      /* always clear local credentials even if network is offline */
    }
  }
  await params.storage.deleteItem(SESSION_KEY);
}

export async function saveSession(storage: TokenStorage, session: MobileOndiSession): Promise<void> {
  await storage.setItem(SESSION_KEY, JSON.stringify(session));
}

export async function loadSession(storage: TokenStorage): Promise<MobileOndiSession | null> {
  const raw = await storage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as MobileOndiSession;
  } catch {
    return null;
  }
}
