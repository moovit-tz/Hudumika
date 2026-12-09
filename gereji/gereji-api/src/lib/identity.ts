import crypto from 'node:crypto';

/**
 * Who is calling: resolved by Hudumika, never by gereji-api alone.
 *
 * gereji-web forwards the user's Ondi access token. Ondi signs those RS256, and only Hudumika
 * can answer everything a token needs before it is trusted: signature and expiry, revocation
 * (held in Hudumika's Redis), the user's consent and scopes for this app, whether the account is
 * still active, whether the workspace is suspended, and whether the workspace is entitled to
 * Gulax (plan, add-ons, overrides). `GET /v1/gereji/me` runs all of that, so its answer is the
 * identity, and its 403 is the entitlement refusal.
 *
 * Successful answers are cached for at most CACHE_TTL_MS (and never past the token's own expiry),
 * so a revoked token or a switched-off workspace stops working within that window. Failures are
 * never cached. If Hudumika cannot be reached the request is refused (503): fail closed.
 */

export interface ResolvedIdentity {
  sub: string;
  tenant_id: string;
  /** Hudumika role, upper case (SUPER_ADMIN, ADMIN, MANAGER, CUSTOMER …). */
  role: string;
  email: string;
  name: string;
  /** Scopes the token carries (`gereji.read`, `gereji.write` …); null when the token has no scope claim. */
  scopes: string[] | null;
}

export type IdentityResult =
  | { ok: true; identity: ResolvedIdentity }
  | { ok: false; status: 401 | 403 | 503; error: string };

export type IdentityResolver = (token: string) => Promise<IdentityResult>;

const CACHE_TTL_MS = 30_000;
const CACHE_MAX = 5_000;
const TIMEOUT_MS = 5_000;

/** Reads a claim from a token Hudumika has already accepted. Never used to decide trust on its own. */
function claimsOf(token: string): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) ?? {};
  } catch {
    return {};
  }
}

export function hudumikaIdentityResolver(
  baseUrl = process.env.HUDUMIKA_API_URL ?? 'http://127.0.0.1:3001',
  fetchImpl: typeof fetch = fetch,
): IdentityResolver & { clear: () => void } {
  const base = baseUrl.replace(/\/+$/, '');
  const cache = new Map<string, { identity: ResolvedIdentity; until: number }>();

  const resolver = async (token: string): Promise<IdentityResult> => {
    const key = crypto.createHash('sha256').update(token).digest('hex');
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && hit.until > now) return { ok: true, identity: hit.identity };
    if (hit) cache.delete(key);

    let res: Response;
    try {
      res = await fetchImpl(`${base}/v1/gereji/me`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { ok: false, status: 503, error: 'Identity service (Hudumika) is unreachable' };
    }

    if (res.status === 401 || res.status === 404) {
      return { ok: false, status: 401, error: 'Invalid, expired or revoked sign-in' };
    }
    if (res.status === 403) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, status: 403, error: body.error ?? 'Gulax is not enabled for this workspace, or this sign-in lacks access' };
    }
    if (!res.ok) {
      return { ok: false, status: 503, error: `Identity service (Hudumika) answered ${res.status}` };
    }

    const body = (await res.json().catch(() => null)) as
      | { user: { id: string; name?: string; role?: string; email?: string | null } | null; tenant: { id: string } | null }
      | null;
    if (!body?.user?.id || !body.tenant?.id) {
      return { ok: false, status: 401, error: 'Sign-in has no workspace user' };
    }

    const claims = claimsOf(token);
    const identity: ResolvedIdentity = {
      sub: body.user.id,
      tenant_id: body.tenant.id,
      role: String(body.user.role ?? '').toUpperCase(),
      email: body.user.email ?? '',
      name: body.user.name ?? '',
      scopes: typeof claims.scope === 'string' ? claims.scope.split(' ').filter(Boolean) : null,
    };

    const exp = typeof claims.exp === 'number' ? claims.exp * 1000 : now + CACHE_TTL_MS;
    const until = Math.min(now + CACHE_TTL_MS, exp);
    if (until > now) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
      cache.set(key, { identity, until });
    }
    return { ok: true, identity };
  };

  return Object.assign(resolver, { clear: () => cache.clear() });
}
