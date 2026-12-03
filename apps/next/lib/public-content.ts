/**
 * Public content the server reads for link previews and crawlers (phase 2b):
 * platform pages (Terms, Privacy, Why Custodia) and tenants' public sites.
 * Only unauthenticated, published-only API endpoints are called — the same
 * ones the browser pages call.
 *
 * Each response is cached for a minute per server process; a request that
 * takes over 1.5 s or fails resolves to null, and the page falls back to the
 * route-derived title. The page body is still rendered in the browser.
 */
const API = process.env.HUDUMIKA_API_ORIGIN || 'http://127.0.0.1:3001';
const TTL_MS = 60 * 1000;
const MAX_ENTRIES = 500;
const cache = new Map<string, { value: unknown; at: number }>();

async function getJson<T>(path: string): Promise<T | null> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T | null;
  const value = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(1500), cache: 'no-store' })
    .then(res => (res.ok ? res.json() as Promise<T> : null))
    .catch(() => null);
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  cache.set(path, { value, at: Date.now() });
  return value;
}

/** The fields of a CMS page or post that matter for metadata. */
export interface PublicEntry {
  title?: string | null;
  content?: string | null;
  seo_description?: string | null;
  canonical_url?: string | null;
  noindex?: boolean | null;
  og_image?: string | null;
}

export interface PublicSite {
  tenantName?: string;
  settings?: { siteTitle?: string; tagline?: string };
}

const seg = (s: string) => encodeURIComponent(s);

export const platformPage = (slug: string) => getJson<PublicEntry>(`/v1/cms/platform-pages/${seg(slug)}`);
export const publicSite = (tenant: string) => getJson<PublicSite>(`/v1/cms/public/${seg(tenant)}`);
export const publicPage = (tenant: string, slug: string) => getJson<PublicEntry>(`/v1/cms/public/${seg(tenant)}/pages/${seg(slug)}`);
export const publicPost = (tenant: string, slug: string) => getJson<PublicEntry>(`/v1/cms/public/${seg(tenant)}/posts/${seg(slug)}`);
export const publicModelEntry = (tenant: string, model: string, slug: string) =>
  getJson<PublicEntry>(`/v1/cms/public/${seg(tenant)}/m/${seg(model)}/${seg(slug)}`);
