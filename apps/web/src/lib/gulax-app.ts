import { ENV } from './env.js';

/**
 * Gulax is one app: the standalone Next.js app (gulax/gulax-app) on Hudumika's API.
 * Hudumika's Gulax tile and any /gulax/* link hand the browser to it through its Ondi
 * entry (/auth/ondi?next=…), so a Hudumika-signed-in user lands there without a second login.
 *
 * Base URL: VITE_GULAX_URL / NEXT_PUBLIC_GULAX_URL; in development, the Gulax dev server on
 * port 3000. With neither (a production build without the variable), this returns null and the
 * older in-Hudumika Gulax pages keep working.
 */
export function gulaxAppBase(): string | null {
  if (ENV.GULAX_URL) return ENV.GULAX_URL.replace(/\/+$/, '');
  return ENV.DEV ? 'http://localhost:3000' : null;
}

// Hudumika's old /gulax paths → the Gulax app's pages.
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

/** The Gulax app URL for a Hudumika /gulax/* path, or null when no Gulax app is configured. */
export function gulaxAppUrl(hudumikaPath = '/gulax'): string | null {
  const base = gulaxAppBase();
  if (!base) return null;
  const rest = hudumikaPath.replace(/^\/(?:gulax|gulax)\/?/, '').replace(/\/+$/, '');
  const next = PATHS[rest] ?? '/dashboard';
  return `${base}/auth/ondi?next=${encodeURIComponent(next)}`;
}
