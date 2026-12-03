'use client';

import NextLink from 'next/link';
import { usePathname, useRouter, useSearchParams as useNextSearchParams } from 'next/navigation';
import { forwardRef, useMemo } from 'react';
import { createPath, matchPath, type Location, type LinkProps, type NavigateFunction, type To } from 'react-router-dom';
import type { RouterAdapter } from '../../web/src/lib/router';

/**
 * React Router's API on top of next/navigation, for pages that render under a
 * real Next route (phase 2d). The page code keeps calling useParams/Link/…
 * from apps/web/src/lib/router.ts; <RouterAdapterProvider value={adapter}>
 * points those calls here.
 *
 * `patterns` are the React Router paths the page was written against (the
 * same strings as its <Route path> in App.tsx), so useParams returns the
 * param names the page expects. Most specific first.
 */
export function createNextRouterAdapter(patterns: string[]): RouterAdapter {
  const href = (to: To) => (typeof to === 'string' ? to : createPath(to));

  function useLocation(): Location {
    const pathname = usePathname() ?? '/';
    const params = useNextSearchParams();
    const qs = params?.toString() ?? '';
    return useMemo(() => ({ pathname, search: qs ? `?${qs}` : '', hash: '', state: null, key: 'default' }), [pathname, qs]);
  }

  function useParams() {
    const pathname = usePathname() ?? '/';
    return useMemo(() => {
      for (const pattern of patterns) {
        const match = matchPath({ path: pattern, end: true }, pathname);
        if (match) return match.params;
      }
      return {};
    }, [pathname]);
  }

  function useSearchParams(): ReturnType<RouterAdapter['useSearchParams']> {
    const router = useRouter();
    const pathname = usePathname() ?? '/';
    const params = useNextSearchParams();
    const qs = params?.toString() ?? '';
    return useMemo(() => {
      const current = new URLSearchParams(qs);
      const set: ReturnType<RouterAdapter['useSearchParams']>[1] = (next, opts) => {
        const value = typeof next === 'function' ? next(new URLSearchParams(qs)) : next;
        const search = new URLSearchParams(value as ConstructorParameters<typeof URLSearchParams>[0]).toString();
        const url = search ? `${pathname}?${search}` : pathname;
        if (opts?.replace) router.replace(url); else router.push(url);
      };
      return [current, set];
    }, [qs, pathname, router]);
  }

  function useNavigate(): NavigateFunction {
    const router = useRouter();
    return useMemo(() => ((to: To | number, opts?: { replace?: boolean }) => {
      if (typeof to === 'number') { window.history.go(to); return; }
      if (opts?.replace) router.replace(href(to)); else router.push(href(to));
    }) as NavigateFunction, [router]);
  }

  const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link({ to, replace, reloadDocument, state: _state, preventScrollReset, relative: _relative, viewTransition: _vt, discover: _discover, prefetch: _prefetch, ...rest }, ref) {
    const target = href(to);
    if (reloadDocument) return <a ref={ref} href={target} {...rest} />;
    return <NextLink ref={ref} href={target} replace={replace} scroll={!preventScrollReset} prefetch={false} {...rest} />;
  });

  return { useLocation, useParams, useSearchParams, useNavigate, Link };
}
