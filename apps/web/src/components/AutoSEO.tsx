import { useEffect } from 'react';
import { useLocation } from '../lib/router.js';
import { APP_LABELS } from '../lib/appDefaults.js';
import { useBranding } from '../hooks/useBranding.js';
import { fallbackSEO, routeTitle } from '../lib/seo.js';
import type { AppId } from '@hudumika/types';

/**
 * Gives every route a title without the page doing anything.
 *
 * 233 of 244 pages set none, so all 379 routes shared one tab title and one
 * bookmark name. Rather than annotate every page — which the next page added
 * would immediately fall out of — this derives one from the route and the app
 * it belongs to: /nexushr/employment becomes "Employment · NexusHR".
 *
 * The app name comes from the same branding lookup the sidebar uses, so a
 * tenant that renames an app gets that name in the tab too. A page wanting
 * something better calls usePageSEO and this defers to it.
 *
 * Mounted once inside the router. New routes are covered the moment they exist.
 */
export function AutoSEO() {
  const { pathname } = useLocation();
  const branding = useBranding();

  useEffect(() => {
    // Same rule as the Next server's generateMetadata (lib/seo.ts routeTitle).
    const title = routeTitle(pathname, segment => segment in APP_LABELS
      ? branding.getAppName(segment as AppId, APP_LABELS[segment as AppId])
      : null);
    fallbackSEO(pathname, title);
  }, [pathname, branding]);

  return null;
}
