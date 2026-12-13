import { ENV } from './env.js';

/**
 * Gulax is one app: the standalone Next.js app (gereji/gereji-app) on Hudumika's API.
 * Hudumika's Gulax tile and any /gereji/* link hand the browser to it through its Ondi
 * entry (/auth/ondi?next=…), so a Hudumika-signed-in user lands there without a second login.
 *
 * Base URL: VITE_GEREJI_URL / NEXT_PUBLIC_GEREJI_URL; in development, the Gulax dev server on
 * port 3000. With neither (a production build without the variable), this returns null and the
 * older in-Hudumika Gulax pages keep working.
 */
export function gerejiAppBase(): string | null {
  if (ENV.GEREJI_URL) return ENV.GEREJI_URL.replace(/\/+$/, '');
  return ENV.DEV ? 'http://localhost:3000' : null;
}

// Hudumika's old /gereji paths → the Gulax app's pages.
const PATHS: Record<string, string> = {
  '': '/dashboard',
  'job-cards': '/dashboard/jobcards',
  vehicles: '/dashboard/vehicles',
  estimates: '/dashboard/estimates',
  insurance: '/dashboard/insurance',
  warranty: '/dashboard/jobcards',
  'anga/aog': '/dashboard/anga/aog',
  'anga/rfqs': '/dashboard/anga/rfqs',
  'anga/quotes': '/dashboard/anga/quotes',
  'anga/parts': '/dashboard/anga',
  'anga/customers': '/dashboard/anga/customers',
  'anga/suppliers': '/dashboard/anga/suppliers',
  'anga/locations': '/dashboard/anga',
  'anga/goods-receipts': '/dashboard/anga/receiving',
  'anga/stock-units': '/dashboard/anga/inventory',
  'anga/rental': '/dashboard/anga',
};

/** The Gulax app URL for a Hudumika /gereji/* path, or null when no Gulax app is configured. */
export function gerejiAppUrl(hudumikaPath = '/gulax'): string | null {
  const base = gerejiAppBase();
  if (!base) return null;
  const rest = hudumikaPath.replace(/^\/(?:gereji|gulax)\/?/, '').replace(/\/+$/, '');
  const next = PATHS[rest] ?? '/dashboard';
  return `${base}/auth/ondi?next=${encodeURIComponent(next)}`;
}
