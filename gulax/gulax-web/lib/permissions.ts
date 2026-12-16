// ─── Role definitions ───────────────────────────────────────────────────────

export const USER_ROLES = [
  "super_admin",
  "owner",
  "admin",
  "mechanic",
  "receptionist",
  "independent_fundi",
  "fleet_rep",
  "customer",
  "seller",
  "insurer",
  "lender",
  "aviation_quality",
] as const

export type UserRole = typeof USER_ROLES[number]

// ─── Permission keys ─────────────────────────────────────────────────────────

export type Permission =
  | "view:dashboard"
  | "view:jobcards"    | "manage:jobcards"
  | "view:vehicles"    | "manage:vehicles"
  | "view:customers"   | "manage:customers"
  | "view:invoices"    | "manage:invoices"
  | "view:parts"       | "manage:parts"
  | "view:analytics"
  | "view:marketplace" | "manage:marketplace"
  | "view:insurance"   | "manage:insurance"
  | "view:finance"     | "manage:finance"
  | "view:anga"        | "manage:anga"      | "manage:anga-quality"
  | "view:team"        | "manage:team"
  | "view:tasks"       | "manage:tasks"
  | "view:billing"     | "manage:billing"
  | "view:settings"    | "manage:settings"
  | "access:admin"

// ─── Role → permission matrix ─────────────────────────────────────────────────

const ALL: Permission[] = [
  "view:dashboard",
  "view:jobcards",    "manage:jobcards",
  "view:vehicles",    "manage:vehicles",
  "view:customers",   "manage:customers",
  "view:invoices",    "manage:invoices",
  "view:parts",       "manage:parts",
  "view:analytics",
  "view:marketplace", "manage:marketplace",
  "view:insurance",   "manage:insurance",
  "view:finance",     "manage:finance",
  "view:anga",        "manage:anga",       "manage:anga-quality",
  "view:team",        "manage:team",
  "view:tasks",       "manage:tasks",
  "view:billing",     "manage:billing",
  "view:settings",    "manage:settings",
  "access:admin",
]

const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  super_admin: ALL,

  owner: ALL.filter(p => p !== "access:admin"),

  admin: [
    "view:dashboard",
    "view:jobcards",    "manage:jobcards",
    "view:vehicles",    "manage:vehicles",
    "view:customers",   "manage:customers",
    "view:invoices",    "manage:invoices",
    "view:parts",       "manage:parts",
    "view:analytics",
    "view:marketplace", "manage:marketplace",
    "view:insurance",   "manage:insurance",
    "view:finance",     "manage:finance",
    "view:anga",        "manage:anga",
    "view:team",
    "view:tasks",       "manage:tasks",
    "view:settings",
  ],

  mechanic: [
    "view:dashboard",
    "view:jobcards",  "manage:jobcards",
    "view:vehicles",
    "view:customers",
    "view:invoices",
    "view:parts",
    "view:tasks",     "manage:tasks",
  ],

  receptionist: [
    "view:dashboard",
    "view:jobcards",  "manage:jobcards",
    "view:vehicles",  "manage:vehicles",
    "view:customers", "manage:customers",
    "view:invoices",  "manage:invoices",
    "view:insurance",
    "view:tasks",
  ],

  independent_fundi: [
    "view:dashboard",
    "view:marketplace",
    "view:tasks", "manage:tasks",
  ],

  fleet_rep: [
    "view:dashboard",
    "view:vehicles",
    "view:insurance",
    "view:finance",
    "view:marketplace",
  ],

  // Insurance and finance belong to the business; its customers only shop and follow their own jobs.
  customer: [
    "view:marketplace",
  ],

  seller: [
    "view:dashboard",
    "view:parts",     "manage:parts",
    "view:marketplace", "manage:marketplace",
    "view:invoices",  "manage:invoices",
    "view:settings",
  ],

  insurer: [
    "view:dashboard",
    "view:insurance", "manage:insurance",
  ],

  lender: [
    "view:dashboard",
    "view:finance",   "manage:finance",
  ],

  aviation_quality: [
    "view:dashboard",
    "view:anga",      "manage:anga-quality",
  ],
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function can(role: string, permission: Permission): boolean {
  const perms = ROLE_PERMISSIONS[role as UserRole]
  return perms?.includes(permission) ?? false
}

export function canAny(role: string, permissions: Permission[]): boolean {
  return permissions.some(p => can(role, p))
}

// ─── UI metadata ─────────────────────────────────────────────────────────────

export const ROLE_LABELS: Record<string, string> = {
  super_admin:       "Super Admin",
  owner:             "Owner",
  admin:             "Admin",
  mechanic:          "Mechanic",
  receptionist:      "Receptionist",
  independent_fundi: "Independent Fundi",
  fleet_rep:         "Fleet Representative",
  customer:          "Customer",
  seller:            "Parts Seller",
  insurer:           "Insurer Partner",
  lender:            "Lender Partner",
  aviation_quality:  "Aviation Quality",
}

export const ROLE_BADGE: Record<string, string> = {
  super_admin:       "g-badge-red",
  owner:             "g-badge-blue",
  admin:             "g-badge-orange",
  mechanic:          "g-badge-green",
  receptionist:      "g-badge-gray",
  independent_fundi: "g-badge-orange",
  fleet_rep:         "g-badge-blue",
  customer:          "g-badge-green",
  seller:            "g-badge-blue",
  insurer:           "g-badge-blue",
  lender:            "g-badge-blue",
  aviation_quality:  "g-badge-red",
}

/*
 * Role access matrix (human-readable summary)
 *
 * Feature              super_admin  owner   admin   mechanic  receptionist
 * ─────────────────────────────────────────────────────────────────────────
 * Dashboard            ✓            ✓       ✓       ✓         ✓
 * Job Cards (r/w)      ✓            ✓       ✓       ✓         ✓
 * Vehicles (r/w)       ✓            ✓       ✓       view      ✓
 * Customers (r/w)      ✓            ✓       ✓       view      ✓
 * Invoices (r/w)       ✓            ✓       ✓       view      ✓
 * Parts (r/w)          ✓            ✓       ✓       view      –
 * Analytics            ✓            ✓       ✓       –         –
 * Marketplace (r/w)    ✓            ✓       ✓       –         –
 * Insurance (r/w)      ✓            ✓       ✓       –         view
 * Asset Financing      ✓            ✓       ✓       –         –
 * Aviation Parts (r/w) ✓            ✓       ✓       –         –
 * ANGA Quality (QA)    ✓            ✓       –       –         –
 * Team (manage)        ✓            ✓       view    –         –
 * Tasks (r/w)          ✓            ✓       ✓       ✓         view
 * Billing              ✓            ✓       –       –         –
 * Settings (manage)    ✓            ✓       view    –         –
 * Super Admin panel    ✓            –       –       –         –
 */
