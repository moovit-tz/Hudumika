import { env, trustedOrigins } from '../config/env.js';

/** Same "public origin the app is actually reachable at" derivation
 *  landed-cost-share.routes.ts already uses for its QR codes — PUBLIC_APP_URL
 *  if set, else the first configured CORS origin (already the frontend URL
 *  in every real deployment). WebAuthn ties every credential to this origin
 *  and its hostname (the RP ID) for the life of that credential, so it must
 *  be stable, not derived from a spoofable request header. */
export function webauthnOrigin(): string {
  return (env.PUBLIC_APP_URL || env.CORS_ORIGINS.split(',')[0] || '').trim().replace(/\/+$/, '');
}

const underDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** The RP ID for an app hosted at `appHost`: `configured` when it is that
 *  host or a parent domain of it (browsers refuse anything else), else the
 *  host itself. Returns whether `configured` had to be ignored. */
export function resolveRpID(appHost: string, configured?: string | null): { rpID: string; ignored: boolean } {
  const c = configured?.trim().toLowerCase();
  if (!c) return { rpID: appHost, ignored: false };
  return underDomain(appHost, c) ? { rpID: c, ignored: false } : { rpID: appHost, ignored: true };
}

/** The origins (deduplicated) whose host is the RP ID or under it. */
export function originsUnder(rpID: string, origins: string[]): string[] {
  return [...new Set(origins)].filter(origin => {
    try { return underDomain(new URL(origin).hostname, rpID); } catch { return false; }
  });
}

/**
 * The RP ID every passkey is bound to. WEBAUTHN_RP_ID, when set, must be the
 * app host's own name or a parent of it (browsers refuse anything else); then
 * a passkey registered on app.hudumika.com also works on custodia.hudumika.com.
 * Otherwise the app host itself, as before.
 */
export function webauthnRpID(): string {
  try {
    const host = new URL(webauthnOrigin()).hostname;
    const { rpID, ignored } = resolveRpID(host, env.WEBAUTHN_RP_ID);
    if (ignored) console.error(`[webauthn-config] WEBAUTHN_RP_ID "${env.WEBAUTHN_RP_ID}" is not ${host} or a parent domain of it — ignored; passkeys use ${host}.`);
    return rpID;
  } catch {
    // Falling back silently used to hide a real deployment misconfiguration
    // (neither PUBLIC_APP_URL nor CORS_ORIGINS set/parseable): every passkey
    // would register against RP ID "localhost", which won't match the site's
    // actual domain and makes every WebAuthn ceremony fail there with no clue
    // why. Still degrades rather than crashing, but now says so loudly.
    console.error('[webauthn-config] Could not derive a WebAuthn RP ID from PUBLIC_APP_URL/CORS_ORIGINS — falling back to "localhost". Passkeys will not work correctly unless this is actually a local dev environment.');
    return 'localhost';
  }
}

export const WEBAUTHN_RP_NAME = 'Hudumika';

/**
 * Every origin a passkey ceremony may come from: the app's own, plus each
 * trusted app host (CORS origins, APP_HOSTS) under the RP ID. With
 * WEBAUTHN_RP_ID=hudumika.com that is app., custodia., source. …; without it,
 * only hosts equal to the app's own name (in development: every localhost
 * port, so the Vite and Next servers both work).
 */
export function webauthnExpectedOrigins(): string[] {
  return originsUnder(webauthnRpID(), [webauthnOrigin(), ...trustedOrigins()]);
}

/**
 * Validates a request's `Origin`/`Referer`-derived value against
 * env.CORS_ORIGINS (the same static allowlist index.ts's own CORS plugin
 * checks first, before the SuperAdmin-configurable DB-backed list layered
 * on top of it) before using it to build a payment gateway's post-checkout
 * redirect URL. Several routes (developer.routes.ts's prepaid top-up,
 * billing.routes.ts's ESB top-up) built that URL straight from
 * `request.headers.origin || request.headers.referer` with no validation
 * at all — a header any non-browser caller sets freely — so a crafted
 * request could make the gateway send a real paying user back to an
 * attacker's domain after a genuine transaction. Returns the request's own
 * origin only when it's an origin this deployment actually trusts;
 * otherwise falls back to webauthnOrigin() (PUBLIC_APP_URL, or the first
 * configured CORS origin), the same safe default every other "build a
 * link back to our own app" call site in this codebase already uses.
 */
export function trustedRedirectOrigin(requestOrigin: string | string[] | undefined): string {
  const raw = (Array.isArray(requestOrigin) ? requestOrigin[0] : requestOrigin ?? '').trim();
  if (!raw) return webauthnOrigin();
  // A Referer header carries a full URL with a path (unlike Origin, which
  // is already bare) — normalize both to just the origin before checking.
  let candidate: string;
  try { candidate = new URL(raw).origin; } catch { return webauthnOrigin(); }
  const allowed = env.CORS_ORIGINS.split(',').map(o => o.trim());
  return allowed.includes(candidate) ? candidate : webauthnOrigin();
}
