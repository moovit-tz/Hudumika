/**
 * One workspace, one kind of business (Hudumika: gulax-business.service.ts, which refuses the same
 * calls server-side). Menus, landing pages and proxy.ts all read this file, so a page that isn't in
 * the menu can't be opened by typing its address either.
 */
export const BUSINESS_TYPES = ["garage", "parts", "dealer", "finance", "insurance"] as const
export type BusinessType = (typeof BUSINESS_TYPES)[number]

export const isBusinessType = (v: unknown): v is BusinessType => BUSINESS_TYPES.includes(v as BusinessType)

export const BUSINESS_LABEL: Record<BusinessType, { name: string; does: string }> = {
  garage:    { name: "Garage, car wash or yard", does: "Job cards, wash bays, parking, and spares from your own shops" },
  parts:     { name: "Spare parts seller",       does: "Sell and hire parts at the counter, online and by quotation" },
  dealer:    { name: "Vehicle or equipment dealer", does: "Sell vehicles and machines, and offer customers finance" },
  finance:   { name: "Bank or lender",           does: "Publish loan products and decide on applications" },
  insurance: { name: "Insurer or broker",        does: "Publish cover, quote, issue policies and settle claims" },
}

const TRADERS: BusinessType[] = ["garage", "parts", "dealer"]
const GARAGE: BusinessType[] = ["garage"]

// Longest match wins. Anything not listed is open to every kind of business.
const PAGES: [string, BusinessType[]][] = [
  ...["gms", "jobcards", "vehicles", "services", "yard", "fundi", "field-sync", "warranty", "diagrams", "reminders", "customer-portal", "bookings", "reports", "calculator", "industries"]
    .map((p): [string, BusinessType[]] => [p, GARAGE]),
  ...["store", "marketplace", "hire", "unified-catalogue", "catalogue", "suppliers", "transfers", "parts", "assets", "estimates", "customers", "invoices", "analytics", "recalls"]
    .map((p): [string, BusinessType[]] => [p, TRADERS]),
  ["anga", ["garage", "parts"]],
  ["store/finance", ["finance", "dealer"]],
  ["store/finance/market", [...BUSINESS_TYPES]],
  ["store/finance/market/lender", ["finance", "dealer"]],
  ["store/finance/market/new", ["dealer"]],
  ["insurance", ["insurance"]],
  ["insurance/claims", ["garage", "insurance"]],
  ["insurance/market", [...BUSINESS_TYPES]],
  ["insurance/market/insurer", ["insurance"]],
  ["insurance/market/new", ["dealer", "insurance"]],
  ["insurance/market/reports", ["insurance"]],
]

export function businessCanOpen(type: BusinessType, pathname: string): boolean {
  const p = pathname.replace(/^\/dashboard\/?/, "").replace(/\/+$/, "")
  let best: [string, BusinessType[]] | null = null
  for (const rule of PAGES) if ((p === rule[0] || p.startsWith(rule[0] + "/")) && (!best || rule[0].length > best[0].length)) best = rule
  return !best || best[1].includes(type)
}

/** Lenders and insurers go straight to their desk; the others have several areas to choose from. */
export function businessHome(type: BusinessType): string {
  if (type === "finance") return "/dashboard/store/finance/market/lender"
  if (type === "insurance") return "/dashboard/insurance/market/insurer"
  return "/dashboard"
}
