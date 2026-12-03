import type { OneSiteInitialData } from '../../web/src/pages/OneSitePublic';

/**
 * Loads, on the server, exactly what OneSitePublic's own effects would load
 * in the browser for a /site/<tenant>/… route — the same public,
 * published-only endpoints (a preview token is passed through, as the page
 * does). Not cached: the body should show the current published content.
 *
 * Returns null when the route shape is not one OneSitePublic serves, or the
 * site or the requested item does not exist — the caller answers 404.
 */
const API = process.env.HUDUMIKA_API_ORIGIN || 'http://127.0.0.1:3001';

/** GET a public API path on the server, uncached; null on any failure. */
export async function apiGet<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return res.ok ? (await res.json()) as T : null;
  } catch {
    return null;
  }
}

const enc = encodeURIComponent;

export async function loadSiteRoute(tenant: string, path: string[], query: { q?: string; preview?: string }): Promise<OneSiteInitialData | null> {
  const base = `/v1/cms/public/${enc(tenant)}`;
  const previewQS = query.preview ? `?preview=${enc(query.preview)}` : '';
  const [site, archiveMonths] = await Promise.all([
    apiGet<NonNullable<OneSiteInitialData['site']>>(base),
    apiGet<NonNullable<OneSiteInitialData['archiveMonths']>>(`${base}/blog/archive`),
  ]);
  if (!site) return null;
  const data: OneSiteInitialData = { site, archiveMonths: archiveMonths ?? [] };
  const [a, b, c, d] = path;

  if (path.length === 0) return data;
  if (path.length === 1 && a === 'search') {
    data.searchResults = (await apiGet(`${base}/search?q=${enc(query.q ?? '')}`)) ?? [];
    return data;
  }
  if (a === 'blog') {
    if (path.length === 1) return data;
    if (path.length === 4 && b === 'archive') {
      data.archivePosts = (await apiGet(`${base}/blog/archive/${enc(c)}/${enc(d)}`)) ?? [];
      return data;
    }
    if (path.length === 3 && b === 'author') {
      data.authorPage = await apiGet(`${base}/blog/author/${enc(c)}`);
      return data.authorPage ? data : null;
    }
    if (path.length === 2) {
      data.post = await apiGet(`${base}/posts/${enc(b)}${previewQS}`);
      return data.post ? data : null;
    }
    return null;
  }
  if (a === 'm') {
    if (path.length === 2) {
      data.modelIndex = await apiGet(`${base}/m/${enc(b)}`);
      return data.modelIndex ? data : null;
    }
    if (path.length === 3) {
      data.modelEntry = await apiGet(`${base}/m/${enc(b)}/${enc(c)}${previewQS}`);
      return data.modelEntry ? data : null;
    }
    return null;
  }
  if (path.length === 1) {
    data.page = await apiGet(`${base}/pages/${enc(a)}${previewQS}`);
    return data.page ? data : null;
  }
  return null;
}
