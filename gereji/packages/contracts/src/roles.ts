/**
 * Canonical Gulax role & permission matrix shared across web, api, and mobile.
 * UI layers use this matrix only to hide unavailable controls; API routes MUST
 * still enforce authentication, tenant/ReBAC ownership, and scopes server-side.
 */

export const GULAX_ROLES = [
  'super_admin',
  'owner',
  'admin',
  'manager',
  'receptionist',
  'mechanic',
  'independent_fundi',
  'fleet_rep',
  'customer',
  'seller',
  'insurer',
  'lender',
  'aviation_quality',
] as const;

export type GulaxRole = (typeof GULAX_ROLES)[number];

export type GulaxPermission =
  | 'view:dashboard'
  | 'view:jobcards'
  | 'manage:jobcards'
  | 'view:vehicles'
  | 'manage:vehicles'
  | 'view:passport'
  | 'verify:passport_v2'
  | 'verify:passport_v3'
  | 'view:customers'
  | 'manage:customers'
  | 'view:invoices'
  | 'manage:invoices'
  | 'view:parts'
  | 'manage:parts'
  | 'view:marketplace'
  | 'manage:marketplace'
  | 'buy:trade_price'
  | 'view:insurance'
  | 'manage:insurance'
  | 'decide:insurance'
  | 'view:finance'
  | 'manage:finance'
  | 'decide:finance'
  | 'view:hire'
  | 'manage:hire'
  | 'view:reminders'
  | 'manage:reminders'
  | 'view:fundi_portal'
  | 'manage:fundi_jobs'
  | 'view:anga'
  | 'manage:anga'
  | 'manage:anga-quality'
  | 'view:team'
  | 'manage:team'
  | 'view:settings'
  | 'view:billing'
  | 'manage:billing'
  | 'access:admin';

export const ONDI_TO_GULAX_ROLE: Record<string, GulaxRole> = {
  SUPER_ADMIN: 'super_admin',
  TENANT_ADMIN: 'owner',
  ADMIN: 'owner',
  OWNER: 'owner',
  MANAGER: 'manager',
  FINANCE: 'receptionist',
  SALES: 'receptionist',
  OFFICER: 'receptionist',
  SENIOR: 'mechanic',
  JUNIOR: 'mechanic',
  TECHNICIAN: 'mechanic',
  INDEPENDENT_FUNDI: 'independent_fundi',
  CONTRACTOR: 'independent_fundi',
  FLEET_REP: 'fleet_rep',
  CUSTOMER: 'customer',
  SELLER: 'seller',
  INSURER: 'insurer',
  LENDER: 'lender',
  AVIATION_QUALITY: 'aviation_quality',
};

const ALL_PERMISSIONS: GulaxPermission[] = [
  'view:dashboard',
  'view:jobcards',
  'manage:jobcards',
  'view:vehicles',
  'manage:vehicles',
  'view:passport',
  'verify:passport_v2',
  'verify:passport_v3',
  'view:customers',
  'manage:customers',
  'view:invoices',
  'manage:invoices',
  'view:parts',
  'manage:parts',
  'view:marketplace',
  'manage:marketplace',
  'buy:trade_price',
  'view:insurance',
  'manage:insurance',
  'decide:insurance',
  'view:finance',
  'manage:finance',
  'decide:finance',
  'view:hire',
  'manage:hire',
  'view:reminders',
  'manage:reminders',
  'view:fundi_portal',
  'manage:fundi_jobs',
  'view:anga',
  'manage:anga',
  'manage:anga-quality',
  'view:team',
  'manage:team',
  'view:settings',
  'view:billing',
  'manage:billing',
  'access:admin',
];

export const GULAX_ROLE_PERMISSIONS: Record<GulaxRole, ReadonlySet<GulaxPermission>> = {
  super_admin: new Set(ALL_PERMISSIONS),
  owner: new Set(ALL_PERMISSIONS.filter((p) => p !== 'access:admin' && p !== 'decide:insurance' && p !== 'decide:finance')),
  admin: new Set([
    'view:dashboard',
    'view:jobcards',
    'manage:jobcards',
    'view:vehicles',
    'manage:vehicles',
    'view:passport',
    'verify:passport_v2',
    'view:customers',
    'manage:customers',
    'view:invoices',
    'manage:invoices',
    'view:parts',
    'manage:parts',
    'view:marketplace',
    'manage:marketplace',
    'buy:trade_price',
    'view:insurance',
    'manage:insurance',
    'view:finance',
    'manage:finance',
    'view:hire',
    'manage:hire',
    'view:reminders',
    'manage:reminders',
    'view:team',
    'view:settings',
  ]),
  manager: new Set([
    'view:dashboard',
    'view:jobcards',
    'manage:jobcards',
    'view:vehicles',
    'manage:vehicles',
    'view:passport',
    'verify:passport_v2',
    'view:customers',
    'manage:customers',
    'view:invoices',
    'manage:invoices',
    'view:parts',
    'manage:parts',
    'view:marketplace',
    'manage:marketplace',
    'buy:trade_price',
    'view:insurance',
    'manage:insurance',
    'view:finance',
    'manage:finance',
    'view:hire',
    'manage:hire',
    'view:reminders',
    'manage:reminders',
    'view:team',
  ]),
  receptionist: new Set([
    'view:dashboard',
    'view:jobcards',
    'manage:jobcards',
    'view:vehicles',
    'manage:vehicles',
    'view:passport',
    'view:customers',
    'manage:customers',
    'view:invoices',
    'manage:invoices',
    'view:parts',
    'view:marketplace',
    'view:insurance',
    'view:finance',
    'view:hire',
    'manage:hire',
    'view:reminders',
  ]),
  mechanic: new Set([
    'view:dashboard',
    'view:jobcards',
    'manage:jobcards',
    'view:vehicles',
    'view:passport',
    'verify:passport_v2',
    'view:parts',
    'view:reminders',
    'manage:fundi_jobs',
  ]),
  independent_fundi: new Set([
    'view:dashboard',
    'view:fundi_portal',
    'manage:fundi_jobs',
    'view:passport',
    'verify:passport_v2',
    'view:marketplace',
    'buy:trade_price',
    'view:reminders',
    'manage:reminders',
  ]),
  fleet_rep: new Set([
    'view:dashboard',
    'view:vehicles',
    'view:passport',
    'view:reminders',
    'view:insurance',
    'view:finance',
    'view:marketplace',
  ]),
  customer: new Set([
    'view:passport',
    'view:reminders',
    'view:marketplace',
    'view:insurance',
    'view:finance',
  ]),
  seller: new Set([
    'view:dashboard',
    'view:parts',
    'manage:parts',
    'view:marketplace',
    'manage:marketplace',
    'view:invoices',
    'manage:invoices',
    'view:hire',
    'manage:hire',
    'view:settings',
  ]),
  insurer: new Set(['view:dashboard', 'view:insurance', 'manage:insurance', 'decide:insurance', 'view:passport']),
  lender: new Set(['view:dashboard', 'view:finance', 'manage:finance', 'decide:finance', 'view:passport']),
  aviation_quality: new Set([
    'view:dashboard',
    'view:passport',
    'verify:passport_v2',
    'verify:passport_v3',
    'view:anga',
    'manage:anga-quality',
  ]),
};

export function resolveGulaxRole(rawRole: string | undefined | null): GulaxRole | null {
  if (!rawRole) return null;
  const upper = rawRole.trim().toUpperCase();
  return ONDI_TO_GULAX_ROLE[upper] ?? null;
}

export function hasGulaxPermission(
  role: string | undefined | null,
  permission: GulaxPermission,
  grantedScopes?: readonly string[] | null,
): boolean {
  const resolved = resolveGulaxRole(role);
  if (!resolved) return false;
  if (grantedScopes && grantedScopes.length > 0) {
    if (permission.startsWith('manage:') && !grantedScopes.includes('gereji.write')) {
      return false;
    }
    if (permission === 'manage:anga-quality' && grantedScopes.includes('manage:anga-quality')) {
      return true;
    }
  }
  return GULAX_ROLE_PERMISSIONS[resolved].has(permission);
}
