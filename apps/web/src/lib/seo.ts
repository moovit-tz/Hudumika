/**
 * Page title and meta description, applied in one place.
 *
 * Two callers write here and they must not fight:
 *
 *   usePageSEO(...)  a page stating its own title
 *   <AutoSEO/>       the fallback, derived from the route
 *
 * React runs child effects before parent ones, so on every navigation the
 * page's own call lands first and AutoSEO's second. Without a guard the
 * fallback would overwrite the specific title every time. A page therefore
 * *claims* the pathname it titled, and AutoSEO stands down for that path
 * only — on the next navigation the claim no longer matches, so the fallback
 * takes over again automatically. No cleanup, no ordering assumptions beyond
 * the one React guarantees.
 */

let suffix = 'Hudumika';
let claimedPath: string | null = null;
let lastTitle = '';

/**
 * The platform name, from tenant branding.
 *
 * Branding used to assign document.title directly, which clobbered the page's
 * own title every time it applied. It sets the suffix here instead, and the
 * current title is re-rendered so a rename takes effect immediately without
 * the page having to re-run.
 */
export function setTitleSuffix(next: string) {
  suffix = next || 'Hudumika';
  apply(lastTitle);
}

function apply(title: string, description?: string) {
  lastTitle = title;
  document.title = fullTitle(title, suffix);
  if (description === undefined) return;
  let meta = document.querySelector('meta[name="description"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'description');
    document.head.appendChild(meta);
  }
  meta.setAttribute('content', description);
}

/** A page stating its own title. Wins over the derived one for this path. */
export function claimSEO(pathname: string, title: string, description?: string) {
  claimedPath = pathname;
  apply(title, description);
}

/** The derived fallback. Silently defers to a page that titled this path. */
export function fallbackSEO(pathname: string, title: string, description?: string) {
  if (claimedPath === pathname) return;
  apply(title, description);
}

/**
 * Turns a route into something readable: the last meaningful segment, with
 * ids and other opaque segments skipped so a detail route reads as its
 * section rather than as a uuid.
 */
export function titleFromPath(pathname: string): string | null {
  const segments = pathname.split('/').filter(Boolean).filter(s => !isOpaque(s));
  const last = segments[segments.length - 1];
  if (!last) return null;
  // `nexushr` is the HR app's route and id, kept for existing links; its
  // customer-facing name is Axis.
  const ACRONYMS: Record<string, string> = { pos: 'POS', hr: 'HR', crm: 'CRM', sms: 'SMS', ess: 'ESS', sso: 'SSO', api: 'API', gl: 'GL', fx: 'FX', dg: 'DG', eir: 'EIR', rls: 'RLS', nexushr: 'Axis' };
  return ACRONYMS[last.toLowerCase()] ?? last
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

/**
 * The derived title for a route, without the platform suffix:
 * /nexushr/employment → "Employment · Axis", /complyos → "Custodia".
 *
 * Shared by <AutoSEO/> in the browser and by the Next server's
 * generateMetadata, so the title in the first HTML is the one the browser
 * keeps. `appName` returns the display name for a known first path segment,
 * or null when the segment is not an app.
 */
export function routeTitle(pathname: string, appName: (segment: string) => string | null): string {
  const parts = pathname.split('/').filter(Boolean);
  const name = parts[0] ? appName(parts[0]) : null;
  // An app's own index route reads as just the app, not "Nexushr · Axis" —
  // also when the path segment is an old name (/complyos is Custodia).
  const pageName = name && parts.length === 1 ? null : titleFromPath(pathname);
  if (!pageName) return name ?? '';
  if (!name || pageName.toLowerCase() === name.toLowerCase()) return name ?? pageName;
  return `${pageName} · ${name}`;
}

/** The full document title, as apply() writes it. */
export function fullTitle(title: string, platformName: string): string {
  const suffix = platformName || 'Hudumika';
  return title ? `${title} · ${suffix}` : suffix;
}

/** uuids, numeric ids and hashes carry nothing a reader wants in a tab. */
function isOpaque(segment: string): boolean {
  return /^[0-9]+$/.test(segment)
    || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)
    || /^[0-9a-f]{16,}$/i.test(segment);
}
