import { describe, it, expect, vi } from 'vitest';
import { loadMobileEnv } from '../config/env.js';
import {
  createPkcePair,
  exchangeOndiPkceCode,
  refreshMobileSession,
  revokeAndSignOut,
  type TokenStorage,
} from '../auth/ondi-pkce.js';

function memoryStorage(): TokenStorage {
  const map = new Map<string, string>();
  return {
    getItem: async (k) => map.get(k) ?? null,
    setItem: async (k, v) => { map.set(k, v); },
    deleteItem: async (k) => { map.delete(k); },
  };
}

describe('Mobile Ondi PKCE & Session Security', () => {
  it('refuses non-HTTPS or localhost origins in staging/production', () => {
    expect(() =>
      loadMobileEnv({
        EXPO_PUBLIC_APP_ENV: 'production',
        EXPO_PUBLIC_HUDUMIKA_API_URL: 'http://localhost:3001',
        EXPO_PUBLIC_GEREJI_API_URL: 'https://api.gulax.example',
        EXPO_PUBLIC_ONDI_ISSUER: 'https://auth.hudumika.example',
      }),
    ).toThrow(/https/);
  });

  it('generates RFC 7636 S256 PKCE code verifier and challenge', () => {
    const pair = createPkcePair();
    expect(pair.verifier.length).toBeGreaterThanOrEqual(43);
    expect(pair.challenge).not.toBe(pair.verifier);
    expect(pair.challengeMethod).toBe('S256');
  });

  it('exchanges PKCE code and hydrates active workspace identity from Hudumika /v1/gulax/me', async () => {
    const config = loadMobileEnv({ EXPO_PUBLIC_APP_ENV: 'development' });
    const fetchMock = vi.fn(async (url: string | URL) => {
      const s = String(url);
      if (s.endsWith('/.well-known/openid-configuration')) {
        return new Response(JSON.stringify({
          authorization_endpoint: 'http://127.0.0.1:3001/v1/oauth/authorize',
          token_endpoint: 'http://127.0.0.1:3001/v1/oauth/token',
          revocation_endpoint: 'http://127.0.0.1:3001/v1/oauth/revoke',
        }), { status: 200 });
      }
      if (s.endsWith('/v1/oauth/token')) {
        return new Response(JSON.stringify({
          access_token: 'rs256.jwt.token',
          refresh_token: 'refresh-123',
          expires_in: 3600,
        }), { status: 200 });
      }
      if (s.endsWith('/v1/gulax/me')) {
        return new Response(JSON.stringify({
          user: { id: 'u-1', role: 'INDEPENDENT_FUNDI', name: 'Asha Fundi', email: 'asha@example.tz' },
          tenant: { id: 't-1' },
        }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const session = await exchangeOndiPkceCode({
      config,
      code: 'auth-code-1',
      codeVerifier: 'verifier-1',
      redirectUri: 'gulax://auth/callback',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(session.userId).toBe('u-1');
    expect(session.tenantId).toBe('t-1');
    expect(session.role).toBe('INDEPENDENT_FUNDI');
  });

  it('clears stored credentials and fails closed if refresh is revoked or denied', async () => {
    const config = loadMobileEnv({ EXPO_PUBLIC_APP_ENV: 'development' });
    const storage = memoryStorage();
    const session = {
      accessToken: 'expired',
      refreshToken: 'revoked-refresh',
      expiresAtSec: 100,
      userId: 'u-1',
      tenantId: 't-1',
      role: 'CUSTOMER',
      name: 'Customer',
      email: 'c@example.tz',
    };
    await storage.setItem('gulax.ondi.session.v1', JSON.stringify(session));

    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url).endsWith('/.well-known/openid-configuration')) {
        return new Response(JSON.stringify({
          authorization_endpoint: 'http://127.0.0.1:3001/v1/oauth/authorize',
          token_endpoint: 'http://127.0.0.1:3001/v1/oauth/token',
          revocation_endpoint: 'http://127.0.0.1:3001/v1/oauth/revoke',
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 401 });
    });

    await expect(refreshMobileSession({
      config,
      session,
      storage,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })).rejects.toThrow(/re-authentication/);
    expect(await storage.getItem('gulax.ondi.session.v1')).toBeNull();

    await revokeAndSignOut({ config, session, storage, fetchImpl: fetchMock as unknown as typeof fetch });
    expect(await storage.getItem('gulax.ondi.session.v1')).toBeNull();
  });
});
