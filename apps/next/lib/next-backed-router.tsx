'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, type ReactNode } from 'react';
import { Router, createPath, type Navigator, type To } from 'react-router';

/**
 * A real React Router (v7 <Router>) whose location is Next's URL, for the
 * signed-in products on their own Next routes (phase 2d). The shells keep
 * their <Routes>, <Navigate>, <Outlet> and useParams unchanged.
 *
 * Navigation within `prefixes` (this product's own paths) uses the History
 * API, which Next keeps usePathname/useSearchParams in step with, so moving
 * between pages of one product is instant and costs no server round trip.
 * Anything else goes through Next's router: another product, or a page that
 * still runs in the catch-all app.
 */
export function NextBackedRouter({ prefixes, children }: { prefixes: string[]; children: ReactNode }) {
  const pathname = usePathname() ?? '/';
  const params = useSearchParams();
  const router = useRouter();
  const search = params?.toString() ? `?${params.toString()}` : '';

  const location = useMemo(() => ({ pathname, search, hash: '', state: null, key: 'default' }), [pathname, search]);

  const navigator = useMemo<Navigator>(() => {
    const href = (to: To) => (typeof to === 'string' ? to : createPath(to));
    const local = (url: string) => {
      const path = new URL(url, window.location.href).pathname;
      return prefixes.some(p => p === '/' || path === p || path.startsWith(`${p}/`));
    };
    const go = (to: To, replace: boolean) => {
      const url = href(to);
      const here = window.location.pathname + window.location.search;
      if (local(url)) window.history[replace ? 'replaceState' : 'pushState'](null, '', url);
      // The page that is already open (e.g. "/" right after signing in on
      // it): render it again on the server, now with the new session.
      else if (new URL(url, window.location.href).pathname + new URL(url, window.location.href).search === here) router.refresh();
      else if (replace) router.replace(url);
      else router.push(url);
    };
    return {
      createHref: href,
      push: to => go(to, false),
      replace: to => go(to, true),
      go: delta => window.history.go(delta),
    };
  }, [router, prefixes]);

  return <Router location={location} navigator={navigator}>{children}</Router>;
}
