import { createContext, createElement, forwardRef, useContext, type ForwardRefExoticComponent, type RefAttributes } from 'react';
import * as RR from 'react-router-dom';

/**
 * The app's router, in one place (docs/NEXT_MIGRATION.md, phase 2c/2d).
 *
 * Every page and component imports navigation from here — Link, useNavigate,
 * useParams, useSearchParams, useLocation, Navigate, Routes, Route — never
 * from 'react-router-dom' directly (an ESLint rule enforces it).
 *
 * By default everything is React Router, so the Vite app and the Next
 * catch-all behave exactly as before. A product that has moved onto real
 * Next routes wraps its pages in <RouterAdapterProvider> with an adapter
 * built on next/navigation (apps/next/lib/next-router-adapter.tsx); the five
 * calls below then go through it, and the page code does not change.
 * This module never imports Next itself, so the Vite build is unaffected.
 */
export * from 'react-router-dom';

export interface RouterAdapter {
  useLocation: () => RR.Location;
  useParams: () => Readonly<Record<string, string | undefined>>;
  useSearchParams: () => [URLSearchParams, RR.SetURLSearchParams];
  useNavigate: () => RR.NavigateFunction;
  Link: ForwardRefExoticComponent<RR.LinkProps & RefAttributes<HTMLAnchorElement>>;
}

const AdapterContext = createContext<RouterAdapter | null>(null);

/** Supplies a non-React-Router implementation to everything below it. */
export const RouterAdapterProvider = AdapterContext.Provider;

// Each hook picks its implementation from whether an adapter is present.
// That never changes for a mounted component (the provider sits at the top
// of a route's tree), so the hook order stays stable between renders.
export const useLocation: typeof RR.useLocation = () => {
  const adapter = useContext(AdapterContext);
  return adapter ? adapter.useLocation() : RR.useLocation();
};

export const useParams = (() => {
  const adapter = useContext(AdapterContext);
  return adapter ? adapter.useParams() : RR.useParams();
}) as typeof RR.useParams;

export const useSearchParams: typeof RR.useSearchParams = (defaultInit) => {
  const adapter = useContext(AdapterContext);
  return adapter ? adapter.useSearchParams() : RR.useSearchParams(defaultInit);
};

export const useNavigate: typeof RR.useNavigate = () => {
  const adapter = useContext(AdapterContext);
  return adapter ? adapter.useNavigate() : RR.useNavigate();
};

export const Link = forwardRef<HTMLAnchorElement, RR.LinkProps>(function Link(props, ref) {
  const adapter = useContext(AdapterContext);
  return createElement(adapter ? adapter.Link : RR.Link, { ...props, ref });
});
