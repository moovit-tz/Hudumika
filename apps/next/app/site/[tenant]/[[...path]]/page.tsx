import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { platformBranding } from '../../../../lib/platform-branding';
import { routeMetadata } from '../../../../lib/route-metadata';
import { loadSiteRoute } from '../../../../lib/site-data';
import { SitePage } from './site-page';

/**
 * Tenants' public sites (OneSite) — the first product on a real Next route
 * (phase 2d pilot, docs/NEXT_MIGRATION.md). The content is loaded here on the
 * server and rendered into the HTML, so visitors and crawlers get the page
 * body without waiting for the app; the browser then takes over with the
 * same OneSitePublic component the Vite app uses.
 */
type Props = {
  params: Promise<{ tenant: string; path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { tenant, path = [] } = await params;
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? '';
  return routeMetadata(host, h.get('x-forwarded-proto') ?? 'http', ['site', tenant, ...path]);
}

export default async function Page({ params, searchParams }: Props) {
  const { tenant: rawTenant, path: rawPath = [] } = await params;
  const sp = await searchParams;
  const tenant = decode(rawTenant);
  const path = rawPath.map(decode);
  const query = { q: one(sp.q), preview: one(sp.preview) };
  const [initial, branding] = await Promise.all([loadSiteRoute(tenant, path, query), platformBranding()]);
  if (!initial) notFound();
  const qs = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => !!e[1])).toString();
  const routeKey = `/site/${tenant}/${path.join('/')}?${qs}`;
  return <SitePage initial={initial} routeKey={routeKey} platformName={branding.platformName} />;
}
