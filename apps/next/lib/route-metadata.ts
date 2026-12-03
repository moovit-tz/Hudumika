import type { Metadata } from 'next';
import { APP_LABELS } from '../../web/src/lib/appDefaults';
import { appForHost } from '../../web/src/lib/appEntry';
import { fullTitle, routeTitle } from '../../web/src/lib/seo';
import { platformBranding } from './platform-branding';
import { platformPage, publicModelEntry, publicPage, publicPost, publicSite, type PublicEntry } from './public-content';

export const DEFAULT_DESCRIPTION = 'Hudumika — multi-tenant logistics, customs clearance, finance and HR platform for Tanzania and East Africa: customs declarations, landed-cost calculators, freight tracking, payroll and compliance in one workspace.';

/** Routes that render a platform CMS page (useCMSPage(slug) in the browser). */
const PLATFORM_PAGES: Record<string, string> = { terms: 'terms', privacy: 'privacy', 'why-complyos': 'why-complyos' };

interface PublicMeta { title: string; description?: string; siteName?: string; entry?: PublicEntry | null }

const plain = (html?: string | null) => (html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Public pages whose title comes from their content, mirroring the page's
 * own usePageSEO call: platform pages, and tenants' public sites
 * (OneSitePublic.tsx: "<page> · <site>", description from the page's
 * seo_description, a post's text, or the site tagline). null = not one.
 */
async function publicMetadata(parts: string[]): Promise<PublicMeta | null> {
  const platformSlug = parts.length === 1 ? PLATFORM_PAGES[parts[0]] : undefined;
  if (platformSlug) {
    const page = await platformPage(platformSlug);
    return page?.title ? { title: page.title, description: page.seo_description || undefined, entry: page } : null;
  }
  if (parts[0] !== 'site' || !parts[1]) return null;
  const tenant = parts[1];
  const site = await publicSite(tenant);
  if (!site) return null;
  const siteName = site.settings?.siteTitle || site.tenantName || '';
  const tagline = site.settings?.tagline || undefined;
  const [, , a, b, c] = parts;
  let entry: PublicEntry | null = null;
  let description: string | undefined;
  if (parts.length === 3 && a !== 'search' && a !== 'blog') {
    entry = await publicPage(tenant, a);
    description = entry?.seo_description || tagline;
  } else if (parts.length === 4 && a === 'blog') {
    entry = await publicPost(tenant, b);
    description = plain(entry?.content).slice(0, 200) || tagline;
  } else if (parts.length === 5 && a === 'm') {
    entry = await publicModelEntry(tenant, b, c);
    description = tagline;
  } else {
    description = tagline;
  }
  const active = entry?.title;
  return {
    title: active ? (siteName ? `${active} · ${siteName}` : active) : (siteName || 'Site'),
    description: description || siteName || undefined,
    siteName: siteName || undefined,
    entry,
  };
}

/**
 * Title, description and link-preview tags for any path on any host, rendered
 * into the first HTML.
 *
 * The title uses the same rules as the browser — <AutoSEO/> (lib/seo.ts
 * routeTitle) with the same names (platform branding over APP_LABELS), or the
 * page's own usePageSEO for content pages — so the browser keeps it rather
 * than replacing it a moment later. On a product host the bare "/" is that
 * product (proxy.ts redirects it there too).
 */
export async function routeMetadata(host: string, proto: string, slug: string[]): Promise<Metadata> {
  const product = appForHost(host);
  const parts = slug.map(s => { try { return decodeURIComponent(s); } catch { return s; } });
  let pathname = '/' + parts.join('/');
  if (pathname === '/' && product) pathname = `/${product}`;
  const url = host ? `${proto}://${host}${parts.length ? pathname : '/'}` : undefined;

  const branding = await platformBranding();
  const pub = await publicMetadata(pathname.split('/').filter(Boolean));
  if (pub) {
    const title = fullTitle(pub.title, branding.platformName);
    const description = pub.description || DEFAULT_DESCRIPTION;
    const e = pub.entry;
    return {
      ...(host ? { metadataBase: new URL(`${proto}://${host}`) } : {}),
      title,
      description,
      ...(e?.noindex ? { robots: { index: false, follow: false } } : {}),
      ...(e?.canonical_url ? { alternates: { canonical: e.canonical_url } } : {}),
      openGraph: {
        type: 'website', siteName: pub.siteName || branding.platformName, title: pub.title, description,
        ...(url ? { url: e?.canonical_url || url } : {}),
        ...(e?.og_image ? { images: [e.og_image] } : {}),
      },
    };
  }

  const appName = (segment: string): string | null =>
    segment in APP_LABELS ? (branding.apps[segment]?.name || APP_LABELS[segment as keyof typeof APP_LABELS]) : null;
  const title = fullTitle(routeTitle(pathname, appName), branding.platformName);
  const first = pathname.split('/').filter(Boolean)[0];
  const name = first ? appName(first) : null;
  const slogan = first && name ? branding.apps[first]?.slogan : undefined;
  const description = name && slogan ? `${name}: ${slogan}. ${DEFAULT_DESCRIPTION}` : DEFAULT_DESCRIPTION;

  return {
    title,
    description,
    openGraph: { type: 'website', siteName: branding.platformName, title, description, ...(url ? { url } : {}) },
  };
}
