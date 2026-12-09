/**
 * The Gulax workspaces (the switcher, the sidebar title and the breadcrumb all read this, so
 * they can never disagree about where the user is or what the workspace is called).
 */
export type WorkspaceId = "gms" | "marketplace" | "finance" | "insurance" | "anga" | "admin"
export type ModuleFlags = { marketplace?: boolean; insurance?: boolean; finance?: boolean; anga?: boolean }

export const WORKSPACES: Record<WorkspaceId, { label: string; href: string; module?: keyof ModuleFlags }> = {
  gms:         { label: "Operations & Service", href: "/dashboard/gms" },
  marketplace: { label: "Spares & Rentals",     href: "/dashboard/store",         module: "marketplace" },
  finance:     { label: "Asset Finance",        href: "/dashboard/store/finance", module: "finance" },
  insurance:   { label: "Insurance",            href: "/dashboard/insurance",     module: "insurance" },
  anga:        { label: "Aviation industry",    href: "/dashboard/anga",          module: "anga" },
  admin:       { label: "Administration",       href: "/dashboard/settings" },
}

const under = (path: string, base: string) => path === base || path.startsWith(base + "/")

export function workspaceFor(path: string): WorkspaceId {
  if (under(path, "/dashboard/store/finance")) return "finance"
  if (under(path, "/dashboard/store")) return "marketplace"
  if (under(path, "/dashboard/insurance")) return "insurance"
  if (under(path, "/dashboard/anga")) return "anga"
  if (["/dashboard/billing", "/dashboard/settings", "/dashboard/team", "/dashboard/admin"].some(b => under(path, b))) return "admin"
  return "gms"
}

/** A workspace whose module is switched off in Settings ▸ Modules is not offered. */
export function moduleOn(id: WorkspaceId, modules: ModuleFlags): boolean {
  const m = WORKSPACES[id].module
  return !m || modules[m] !== false
}
