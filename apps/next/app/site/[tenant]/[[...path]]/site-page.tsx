'use client';

import { useEffect } from 'react';
import { RouteShell } from '../../../../lib/route-shell';
import { setTitleSuffix } from '../../../../../web/src/lib/seo';
import { OneSitePublic, type OneSiteInitialData } from '../../../../../web/src/pages/OneSitePublic';
import { createNextRouterAdapter } from '../../../../lib/next-router-adapter';

// The same paths as OneSitePublic's <Route>s in apps/web/src/App.tsx, most
// specific first, so useParams() returns the names the page reads.
const adapter = createNextRouterAdapter([
  '/site/:tenantSlug/search',
  '/site/:tenantSlug/blog',
  '/site/:tenantSlug/blog/archive/:year/:month',
  '/site/:tenantSlug/blog/author/:authorId',
  '/site/:tenantSlug/blog/:postSlug',
  '/site/:tenantSlug/m/:modelKey',
  '/site/:tenantSlug/m/:modelKey/:entrySlug',
  '/site/:tenantSlug/:pageSlug',
  '/site/:tenantSlug',
]);

export function SitePage({ initial, routeKey, platformName }: { initial: OneSiteInitialData; routeKey: string; platformName: string }) {
  // The browser title keeps the platform suffix the server title has (the
  // SPA learns it from useBranding, which this route does not mount). Runs
  // after OneSitePublic's own title effect and re-applies it with the suffix.
  useEffect(() => { setTitleSuffix(platformName); }, [platformName]);
  return (
    <RouteShell adapter={adapter}>
      {/* Keyed by route: a navigation within the site arrives with fresh
          server data, so the page starts over from it instead of refetching. */}
      <OneSitePublic key={routeKey} initial={initial} />
    </RouteShell>
  );
}
