/**
 * The platform's public branding (GET /v1/platform/branding), for server-side
 * page titles and link previews: the platform name ("Hudumika Workspace") and
 * the display name and slogan the platform gives each app.
 *
 * Cached in memory for five minutes per server process. A slow or failing API
 * never holds a page up: after 1.5 s the last good copy is used, or defaults.
 */
export interface PlatformBranding {
  platformName: string;
  platformTagline?: string;
  /** Header logo and accent for pages the server renders (BrandingSeed). */
  logoLight?: string;
  accentColor?: string;
  apps: Record<string, { name?: string; slogan?: string }>;
  /** The whole response, for the browser-storage seed of signed-in pages
   *  (platformBrandingEntries in apps/web/src/hooks/useBranding.ts). */
  raw?: Record<string, unknown>;
}

const API = process.env.HUDUMIKA_API_ORIGIN || 'http://127.0.0.1:3001';
const TTL_MS = 5 * 60 * 1000;
const FALLBACK: PlatformBranding = { platformName: 'Hudumika', apps: {} };

let cached: { value: PlatformBranding; at: number } | null = null;
let inflight: Promise<PlatformBranding> | null = null;

export async function platformBranding(): Promise<PlatformBranding> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  inflight ??= fetch(`${API}/v1/platform/branding`, { signal: AbortSignal.timeout(1500), cache: 'no-store' })
    .then(async res => {
      if (!res.ok) throw new Error(`branding ${res.status}`);
      const body = await res.json() as Partial<PlatformBranding>;
      const value: PlatformBranding = {
        platformName: body.platformName || FALLBACK.platformName,
        platformTagline: body.platformTagline,
        logoLight: body.logoLight,
        accentColor: body.accentColor,
        apps: body.apps && typeof body.apps === 'object' ? body.apps : {},
        raw: body as Record<string, unknown>,
      };
      cached = { value, at: Date.now() };
      return value;
    })
    .catch(() => cached?.value ?? FALLBACK)
    .finally(() => { inflight = null; });
  return inflight;
}
