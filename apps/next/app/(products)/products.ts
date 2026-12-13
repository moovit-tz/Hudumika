/**
 * The signed-in products on their own Next routes (phase 2d), generated from
 * App.tsx's shell routes: the URL prefixes it mounts each shell at, the roles
 * its <RequireRoles> asks for (none = any signed-in staff member; customers
 * get their own portal there), and paths under a prefix that App.tsx routes
 * elsewhere (those go to the browser-only app).
 */
import type { UserRole } from '@hudumika/types';
import { ALL_STAFF, FIN_ROLES } from '../../../web/src/lib/permissions';

export type ProductId = 'hub' | 'signin' | 'customer' | 'console' | 'finops' | 'clearos' | 'nexushr' | 'bliss' | 'cloud' | 'complyos' | 'seal' | 'email' | 'crm' | 'contacts' | 'store' | 'ondi' | 'tracking' | 'cargotracker' | 'cms' | 'studio' | 'onsite' | 'hudubi' | 'petti' | 'sms' | 'developer' | 'travel' | 'tuma' | 'lexcore' | 'ngao' | 'gereji' | 'zentra' | 'pulse' | 'calendar' | 'tasks' | 'projects' | 'notes' | 'sign' | 'lens' | 'design-system';

export interface Product { prefixes: string[]; roles?: readonly UserRole[]; exclude?: string[] }

export const PRODUCTS: Record<ProductId, Product> = {
  // The hub at exactly "/" (App.tsx's HubPage): no prefix, so every link out
  // of it is a Next navigation to that product's route.
  'hub': { prefixes: [] },
  // The sign-in page at "/" for a visitor with no session (load.tsx renderSignIn).
  'signin': { prefixes: [] },
  // The customer portal (App.tsx's CustomerPortalShell): a CUSTOMER account
  // gets it on every path, so all of its navigation stays in the page.
  'customer': { prefixes: ['/'], roles: ['CUSTOMER'] },
  // The staff console; who may open which section is the console's own
  // check (GET /v1/staff/me), as in App.tsx.
  'console': { prefixes: ['/console'] },
  'finops': { prefixes: ['/finance', '/finops'], roles: FIN_ROLES },
  'clearos': { prefixes: ['/clearos'] },
  'nexushr': { prefixes: ['/nexushr'] },
  'bliss': { prefixes: ['/bliss'] },
  'cloud': { prefixes: ['/cloud'] },
  'complyos': { prefixes: ['/complyos'] },
  'seal': { prefixes: ['/seal'] },
  'email': { prefixes: ['/email'] },
  'crm': { prefixes: ['/crm'] },
  'contacts': { prefixes: ['/contacts'] },
  'store': { prefixes: ['/store'] },
  'ondi': { prefixes: ['/ondi'] },
  'tracking': { prefixes: ['/tracking'] },
  'cargotracker': { prefixes: ['/cargotracker'] },
  'cms': { prefixes: ['/cms'] },
  'studio': { prefixes: ['/studio'] },
  'onsite': { prefixes: ['/onsite'] },
  'hudubi': { prefixes: ['/hudubi'] },
  'petti': { prefixes: ['/petti'] },
  'sms': { prefixes: ['/sms'] },
  'developer': { prefixes: ['/developer'] },
  'travel': { prefixes: ['/travel'] },
  'tuma': { prefixes: ['/tuma'] },
  'lexcore': { prefixes: ['/lexcore'] },
  'ngao': { prefixes: ['/ngao'] },
  'gereji': { prefixes: ['/gulax', '/gereji'] },
  'zentra': { prefixes: ['/zentra'] },
  'pulse': { prefixes: ['/pulse'] },
  'calendar': { prefixes: ['/calendar'] },
  'tasks': { prefixes: ['/tasks'] },
  'projects': { prefixes: ['/projects'] },
  'notes': { prefixes: ['/notes'] },
  'sign': { prefixes: ['/sign'], exclude: ['/sign/verify', '/sign/public'] },
  'lens': { prefixes: ['/lens'], roles: ['SUPER_ADMIN'] },
  'design-system': { prefixes: ['/design-system'], roles: ALL_STAFF },
};

/** Whether this account may open the product (App.tsx's routing rules). */
export function canOpen(product: Product, role: UserRole): boolean {
  return product.roles ? product.roles.includes(role) : role !== 'CUSTOMER';
}

/** Paths under the product's prefix that App.tsx serves with another page. */
export function isExcluded(product: Product, pathname: string): boolean {
  return !!product.exclude?.some(p => pathname === p || pathname.startsWith(`${p}/`));
}
