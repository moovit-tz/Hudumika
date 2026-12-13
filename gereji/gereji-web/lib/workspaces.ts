import { can, type Permission } from "./permissions"

/**
 * The Gulax workspaces (the switcher, the sidebar title and the breadcrumb all read this, so
 * they can never disagree about where the user is or what the workspace is called).
 */
export type WorkspaceId = "gms" | "marketplace" | "finance" | "insurance" | "anga" | "admin"
export type ModuleFlags = { marketplace?: boolean; insurance?: boolean; finance?: boolean; anga?: boolean }

export const WORKSPACES: Record<WorkspaceId, { label: string; href: string; module?: keyof ModuleFlags }> = {
  gms:         { label: "Service Operations", href: "/dashboard/gms" },
  marketplace: { label: "Parts & Rentals",     href: "/dashboard/store",         module: "marketplace" },
  finance:     { label: "Asset Finance",        href: "/dashboard/store/finance", module: "finance" },
  insurance:   { label: "Insurance & Claims",            href: "/dashboard/insurance",     module: "insurance" },
  anga:        { label: "Aviation industry",    href: "/dashboard/anga",          module: "anga" },
  admin:       { label: "Workspace Settings",       href: "/dashboard/settings" },
}

const under = (path: string, base: string) => path === base || path.startsWith(base + "/")

export function workspaceFor(path: string, modules: ModuleFlags = {}, role = "owner"): WorkspaceId {
  if (under(path, "/dashboard/marketplace")) return "marketplace"
  if (["hire", "unified-catalogue", "suppliers", "transfers"].some(segment => under(path, "/dashboard/" + segment))) {
    return moduleOn("marketplace", modules) && can(role, "view:marketplace") ? "marketplace" : "gms"
  }
  if (under(path, "/dashboard/industries") && can(role, "view:settings")) return "admin"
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

export type ProductArea = Exclude<WorkspaceId, "anga">

const areaOrder: ProductArea[] = ["gms", "marketplace", "finance", "insurance", "admin"]
const access: Record<Exclude<ProductArea, "admin">, Permission> = {
  gms: "view:dashboard", marketplace: "view:marketplace", finance: "view:finance", insurance: "view:insurance",
}

export function workspaceHref(id: WorkspaceId, role: string) {
  if (id === "marketplace" && role === "customer") return "/dashboard/marketplace"
  if (id === "insurance" && role === "insurer") return "/dashboard/insurance/market/insurer"
  if (id === "finance" && role === "lender") return "/dashboard/store/finance/market/lender"
  if (id === "gms" && role === "customer") return "/dashboard/customer-portal"
  if (id === "gms" && role === "independent_fundi") return "/dashboard/fundi"
  if (id === "admin" && !can(role, "view:settings")) return "/dashboard/billing"
  return WORKSPACES[id].href
}

export function visibleAreas(modules: ModuleFlags, role: string) {
  return areaOrder.filter(id => moduleOn(id, modules) && (id === "admin"
    ? can(role, "view:settings") || can(role, "view:billing")
    : can(role, access[id]) || (id === "gms" && role === "customer")))
}
