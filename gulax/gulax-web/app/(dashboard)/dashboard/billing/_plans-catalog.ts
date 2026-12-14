export type ApiPackage = {
  id: string
  code: string
  name: string
  monthly_price: number
  annual_price: number
  max_users: number
  included_seats?: number | null
  max_locations?: number | null
  price_flat_monthly?: number | null
  price_flat_annual?: number | null
  price_per_seat?: number | null
  storage_limit_bytes?: number | null
  monthly_ai_credits?: number | null
  currency?: string
  features?: unknown[] | null
  color?: string | null
  popular?: boolean
  is_active?: boolean
  sort_order?: number
}

export type BillingPlanSpec = {
  id: string
  slug: string
  name: string
  currency: string
  price: number
  annualPrice: number
  pricePerSeat: number | null
  maxUsers: number
  maxLocations: number | null
  storageLabel: string | null
  aiCredits: number
  features: string[]
  includeMarketplace: boolean
  includeInsurance: boolean
  includeFinance: boolean
  accent: string
  badge?: string
  tagline: string
}

export type BillingModuleSpec = {
  key: "gms" | "marketplace" | "insurance" | "finance"
  label: string
  shortLabel: string
  desc: string
  href: string
  tone: "brand" | "emerald" | "indigo" | "amber"
}

export const BILLING_MODULES: BillingModuleSpec[] = [
  {
    key: "gms",
    label: "Garage & Service Ops",
    shortLabel: "GMS Core",
    desc: "Job cards, bookings, yard & wash bays, digital service cards & invoicing",
    href: "/dashboard/jobcards",
    tone: "brand",
  },
  {
    key: "marketplace",
    label: "Parts, Hire & Store",
    shortLabel: "Spares",
    desc: "Unified multi-industry catalog, POS, equipment hire & supplier orders",
    href: "/dashboard/marketplace",
    tone: "emerald",
  },
  {
    key: "insurance",
    label: "Cover Insurance",
    shortLabel: "Cover",
    desc: "Policies, claims workflow, garage custody & TIRA certificates",
    href: "/dashboard/insurance",
    tone: "indigo",
  },
  {
    key: "finance",
    label: "Capital Financing",
    shortLabel: "Capital",
    desc: "Equipment, repair, merchant inventory & supplier invoice finance",
    href: "/dashboard/store/finance",
    tone: "amber",
  },
]

function formatStorage(bytes?: number | null): string | null {
  if (!bytes || bytes <= 0) return null
  const gb = Math.round(bytes / (1024 * 1024 * 1024))
  return gb >= 1 ? `${gb} GB Cloud` : `${Math.round(bytes / (1024 * 1024))} MB Cloud`
}

function tierFlags(code: string) {
  const c = code.toLowerCase()
  if (c === "workspace-free") {
    return { includeMarketplace: false, includeInsurance: false, includeFinance: false }
  }
  if (c.startsWith("starter")) {
    return { includeMarketplace: true, includeInsurance: false, includeFinance: false }
  }
  if (c.startsWith("business") || c.startsWith("growth")) {
    return { includeMarketplace: true, includeInsurance: true, includeFinance: false }
  }
  return { includeMarketplace: true, includeInsurance: true, includeFinance: true }
}

const PLAN_TAGLINES: Record<string, string> = {
  "workspace-free": "Single-seat starter workspace to explore core intake & job cards",
  "starter-tzs": "Essential workshop, POS, CRM & local mobile money payments",
  "business-tzs": "Growing multi-bay teams with inventory, warehouse, HR & CRM",
  "scale-tzs": "Multi-branch operations, analytics, consolidation & priority SLA",
  starter: "Global multi-module plan per seat with 10 GB storage",
  growth: "Growing teams with up to 300 seats, alerts & 50 GB storage",
  enterprise: "Unlimited items, storage, custom integrations & dedicated SLA",
}

export function normalizeApiPackage(pkg: ApiPackage): BillingPlanSpec {
  const code = (pkg.code || "").toLowerCase()
  const seats = pkg.included_seats ?? (pkg.max_users > 0 ? pkg.max_users : 999999)
  const monthly = pkg.price_flat_monthly ?? pkg.monthly_price ?? 0
  const annualTotal = pkg.price_flat_annual ?? pkg.annual_price ?? monthly * 10
  const annualMonthlyEq = pkg.price_flat_annual ? Math.round(pkg.price_flat_annual / 12) : annualTotal > monthly * 2 ? Math.round(annualTotal / 12) : annualTotal
  const flags = tierFlags(code)
  const features = Array.isArray(pkg.features)
    ? pkg.features.map(f => (typeof f === "string" ? f : (f as { label?: string; name?: string })?.label ?? (f as { name?: string })?.name ?? "")).filter(Boolean)
    : []

  return {
    id: pkg.id,
    slug: code,
    name: pkg.name,
    currency: (pkg.currency ?? "TZS").toUpperCase(),
    price: Number(monthly),
    annualPrice: Number(annualMonthlyEq),
    pricePerSeat: pkg.price_per_seat != null ? Number(pkg.price_per_seat) : null,
    maxUsers: Number(seats),
    maxLocations: pkg.max_locations != null && pkg.max_locations > 0 ? Number(pkg.max_locations) : null,
    storageLabel: formatStorage(pkg.storage_limit_bytes),
    aiCredits: Number(pkg.monthly_ai_credits ?? 0),
    features: features.length > 0 ? features : ["Hudumika Workspace SSO", "All active industry packs"],
    ...flags,
    accent: pkg.color || "#ff9900",
    badge: pkg.popular ? "Most Popular" : undefined,
    tagline: PLAN_TAGLINES[code] ?? "Unified Hudumika + Gulax multi-industry subscription",
  }
}

/** Synced fallback matching live Hudumika packages table when API fetch isn't available. */
export const BILLING_PLANS: BillingPlanSpec[] = [
  {
    id: "pkg-workspace-free",
    slug: "workspace-free",
    name: "Hudumika Workspace",
    currency: "TZS",
    price: 0,
    annualPrice: 0,
    pricePerSeat: null,
    maxUsers: 1,
    maxLocations: 1,
    storageLabel: null,
    aiCredits: 0,
    features: ["1 team seat", "1 branch location", "Core job cards & intake"],
    includeMarketplace: false,
    includeInsurance: false,
    includeFinance: false,
    accent: "#64748b",
    tagline: PLAN_TAGLINES["workspace-free"],
  },
  {
    id: "pkg-starter-tzs",
    slug: "starter-tzs",
    name: "Starter",
    currency: "TZS",
    price: 29900,
    annualPrice: Math.round(299000 / 12),
    pricePerSeat: null,
    maxUsers: 2,
    maxLocations: 1,
    storageLabel: "10 GB Cloud",
    aiCredits: 0,
    features: ["Basic finance & POS", "Invoices, quotations & CRM", "10 GB Cloud storage", "M-Pesa, Airtel Money, Mixx"],
    includeMarketplace: true,
    includeInsurance: false,
    includeFinance: false,
    accent: "#e8461a",
    tagline: PLAN_TAGLINES["starter-tzs"],
  },
  {
    id: "pkg-business-tzs",
    slug: "business-tzs",
    name: "Business",
    currency: "TZS",
    price: 79000,
    annualPrice: Math.round(790000 / 12),
    pricePerSeat: null,
    maxUsers: 8,
    maxLocations: 3,
    storageLabel: "50 GB Cloud",
    aiCredits: 0,
    features: ["Advanced finance, POS & stock", "CRM, Projects & NexusHR", "50 GB Cloud storage", "Priority support"],
    includeMarketplace: true,
    includeInsurance: true,
    includeFinance: false,
    accent: "#ff9900",
    badge: "Most Popular",
    tagline: PLAN_TAGLINES["business-tzs"],
  },
  {
    id: "pkg-scale-tzs",
    slug: "scale-tzs",
    name: "Scale",
    currency: "TZS",
    price: 199000,
    annualPrice: Math.round(1990000 / 12),
    pricePerSeat: null,
    maxUsers: 25,
    maxLocations: 10,
    storageLabel: "250 GB Cloud",
    aiCredits: 0,
    features: ["Multiple business lines", "Multi-entity consolidation", "250 GB Cloud storage", "Dedicated priority contact"],
    includeMarketplace: true,
    includeInsurance: true,
    includeFinance: true,
    accent: "#6366f1",
    tagline: PLAN_TAGLINES["scale-tzs"],
  },
]

export function selectCurrencyPlans(plans: BillingPlanSpec[], currency: string): BillingPlanSpec[] {
  const cur = (currency || "TZS").toUpperCase()
  const sameCurrency = plans.filter(p => p.currency === cur)
  if (sameCurrency.length >= 2) return sameCurrency
  const usdPlans = plans.filter(p => p.currency === "USD")
  if (cur === "USD" && usdPlans.length > 0) return usdPlans
  const tzsPlans = plans.filter(p => p.currency === "TZS")
  return tzsPlans.length > 0 ? tzsPlans : plans
}

export function planHasModule(plan: BillingPlanSpec, key: BillingModuleSpec["key"]): boolean {
  if (key === "gms") return true
  if (key === "marketplace") return plan.includeMarketplace
  if (key === "insurance") return plan.includeInsurance
  if (key === "finance") return plan.includeFinance
  return false
}

export function normalizePlanSlug(raw: string | null | undefined): string {
  return (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^plan[_-]/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}

export function resolvePlanSpec(raw: string | null | undefined, plans: BillingPlanSpec[] = BILLING_PLANS): BillingPlanSpec | null {
  const norm = normalizePlanSlug(raw)
  if (!norm) return null
  return (
    plans.find(p => p.slug === norm)
    ?? plans.find(p => p.slug.replace(/-tzs$/, "") === norm.replace(/-tzs$/, ""))
    ?? plans.find(p => norm.includes(p.slug) || p.name.toLowerCase() === norm)
    ?? null
  )
}

export function formatPlanName(raw: string | null | undefined, liveSpec?: BillingPlanSpec | null): string {
  if (liveSpec?.name) return liveSpec.name
  if (!raw?.trim()) return "Workspace Plan"
  return raw
    .trim()
    .replace(/^plan[_-]/i, "")
    .replace(/-tzs$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, c => c.toUpperCase())
}
