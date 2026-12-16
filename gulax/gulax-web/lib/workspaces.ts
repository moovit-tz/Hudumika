import { can, type Permission } from "./permissions"
import type { BusinessType } from "./business"

/**
 * The Gulax workspaces (the switcher, the sidebar title and the breadcrumb all read this, so
 * they can never disagree about where the user is or what the workspace is called).
 */
export type WorkspaceId = "gms" | "marketplace" | "finance" | "insurance" | "anga" | "admin"
export type ModuleFlags = { marketplace?: boolean; insurance?: boolean; finance?: boolean; anga?: boolean; yard?: boolean; wash?: boolean; business?: BusinessType }

export const WORKSPACES: Record<WorkspaceId, { label: string; href: string; module?: keyof ModuleFlags }> = {
  gms:         { label: "Service Operations", href: "/dashboard/gms" },
  marketplace: { label: "Parts & Rentals",     href: "/dashboard/store",         module: "marketplace" },
  finance:     { label: "Asset Finance",        href: "/dashboard/store/finance", module: "finance" },
  insurance:   { label: "Insurance & Claims",            href: "/dashboard/insurance",     module: "insurance" },
  anga:        { label: "Aviation industry",    href: "/dashboard/anga",          module: "anga" },
  admin:       { label: "Workspace Settings",       href: "/dashboard/settings" },
}

const under = (path: string, base: string) => path === base || path.startsWith(base + "/")

const SHOP_PAGES = ["customers", "invoices", "estimates", "assets", "catalogue", "parts", "analytics", "recalls", "suppliers", "transfers", "hire", "unified-catalogue", "anga"]
const desk = (b?: BusinessType) => b === "finance" || b === "insurance"

export function workspaceFor(path: string, modules: ModuleFlags = {}, role = "owner"): WorkspaceId {
  const { business } = modules
  // A shop or dealer has no workshop area: its customers, quotations and invoices sit with its sales.
  if ((business === "parts" || business === "dealer") && SHOP_PAGES.some(s => under(path, "/dashboard/" + s))) return "marketplace"
  if (under(path, "/dashboard/marketplace")) return "marketplace"
  if (["hire", "unified-catalogue", "suppliers", "transfers"].some(segment => under(path, "/dashboard/" + segment))) {
    return moduleOn("marketplace", modules) && can(role, "view:marketplace") ? "marketplace" : "gms"
  }
  if (under(path, "/dashboard/industries") && can(role, "view:settings")) return "admin"
  if (under(path, "/dashboard/store/finance")) return "finance"
  if (under(path, "/dashboard/store")) return "marketplace"
  if (under(path, "/dashboard/insurance")) return "insurance"
  if (under(path, "/dashboard/anga")) return "anga"
  if (["/dashboard/billing", "/dashboard/settings", "/dashboard/team", "/dashboard/business-apps", "/dashboard/admin"].some(b => under(path, b))) return "admin"
  return business === "finance" ? "finance" : business === "insurance" ? "insurance" : business === "parts" || business === "dealer" ? "marketplace" : "gms"
}

/** A workspace whose module is switched off in Settings ▸ Modules is not offered. */
export function moduleOn(id: WorkspaceId, modules: ModuleFlags): boolean {
  const { business = "garage" } = modules
  if (id === "gms" && business !== "garage") return false
  if (id === "marketplace" && desk(business)) return false
  if (id === "finance" && business === "insurance") return false
  if (id === "insurance" && business === "finance") return false
  // A lender's or insurer's own desk is its whole business: the shop switches don't hide it.
  if (id === business) return true
  const m = WORKSPACES[id].module
  return !m || modules[m] !== false
}

export type ProductArea = Exclude<WorkspaceId, "anga">

const areaOrder: ProductArea[] = ["gms", "marketplace", "finance", "insurance", "admin"]
const access: Record<Exclude<ProductArea, "admin">, Permission> = {
  gms: "view:dashboard", marketplace: "view:marketplace", finance: "view:finance", insurance: "view:insurance",
}

/** A customer, or the person who looks after a customer's fleet: they follow their own records and nothing of the business's. */
export const isPortalRole = (role: string) => role === "customer" || role === "fleet_rep"
export const PORTAL_HOME = "/dashboard/customer-portal"
export const portalCanOpen = (path: string) => [PORTAL_HOME, "/dashboard/settings/profile", "/dashboard/settings/security", "/dashboard/notifications"].some(b => path === b || path.startsWith(b + "/"))

export function workspaceHref(id: WorkspaceId, role: string, business: BusinessType = "garage") {
  if (id === "insurance") return business === "insurance" ? "/dashboard/insurance/market/insurer" : "/dashboard/insurance/market"
  if (id === "finance") return business === "finance" ? "/dashboard/store/finance/market/lender" : "/dashboard/store/finance/market"
  if (id === "gms" && isPortalRole(role)) return PORTAL_HOME
  if (id === "gms" && role === "independent_fundi") return "/dashboard/fundi"
  if (id === "admin" && !can(role, "view:settings")) return "/dashboard/billing"
  return WORKSPACES[id].href
}

export function visibleAreas(modules: ModuleFlags, role: string): ProductArea[] {
  if (isPortalRole(role)) return moduleOn("gms", modules) ? ["gms"] : []
  return areaOrder.filter(id => moduleOn(id, modules) && (id === "admin"
    ? can(role, "view:settings") || can(role, "view:billing")
    // A shop's own seller works in the shop area only.
    : (can(role, access[id]) && !(id === "gms" && role === "seller"))))
}
