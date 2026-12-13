export type BillingPlanSpec = {
  id: string
  slug: string
  name: string
  price: number
  annualPrice: number
  maxUsers: number
  maxVehicles: number
  features: string[]
  includeMarketplace: boolean
  includeInsurance: boolean
  includeFinance: boolean
  accent: string
  badge?: string
  tagline: string
}

export type BillingModuleSpec = {
  key: "gms" | "marketplace" | "insurance" | "finance" | "anga"
  label: string
  shortLabel: string
  desc: string
  href: string
  tone: "brand" | "emerald" | "indigo" | "amber" | "sky"
  addOnOnly?: boolean
}

export const BILLING_MODULES: BillingModuleSpec[] = [
  {
    key: "gms",
    label: "Garage Management",
    shortLabel: "GMS Core",
    desc: "Job cards, service bays, vehicles, customers & invoicing",
    href: "/dashboard/jobcards",
    tone: "brand",
  },
  {
    key: "marketplace",
    label: "Spares Marketplace",
    shortLabel: "Spares",
    desc: "Storefront listings, online orders, POS & supplier catalog",
    href: "/dashboard/marketplace",
    tone: "emerald",
  },
  {
    key: "insurance",
    label: "Cover Insurance",
    shortLabel: "Cover",
    desc: "Policies, claims workflow, custody & TIRA certificates",
    href: "/dashboard/insurance",
    tone: "indigo",
  },
  {
    key: "finance",
    label: "Asset Financing",
    shortLabel: "Capital",
    desc: "Workshop equipment, repair & inventory financing ledger",
    href: "/dashboard/finance",
    tone: "amber",
  },
  {
    key: "anga",
    label: "Aviation MRO (ANGA)",
    shortLabel: "ANGA",
    desc: "Serialized airframe parts, trace certificates & AOG dispatch",
    href: "/dashboard/parts",
    tone: "sky",
    addOnOnly: true,
  },
]

export const BILLING_PLANS: BillingPlanSpec[] = [
  {
    id: "plan_starter",
    slug: "starter",
    name: "Starter",
    price: 29000,
    annualPrice: 23200,
    maxUsers: 3,
    maxVehicles: 50,
    features: [
      "Job Cards & Invoices",
      "Parts Inventory",
      "Vehicle History",
      "3 team members",
      "50 vehicles",
      "Email support",
    ],
    includeMarketplace: false,
    includeInsurance: false,
    includeFinance: false,
    accent: "#64748b",
    tagline: "Single-bay workshops digitizing intake & job cards",
  },
  {
    id: "plan_growth",
    slug: "growth",
    name: "Growth",
    price: 59000,
    annualPrice: 47200,
    maxUsers: 10,
    maxVehicles: 200,
    features: [
      "Everything in Starter",
      "Spares Marketplace",
      "Supplier listings",
      "10 team members",
      "200 vehicles",
      "AI Diagnostics",
      "Priority support",
    ],
    includeMarketplace: true,
    includeInsurance: false,
    includeFinance: false,
    accent: "#3f434b",
    tagline: "Multi-bay garages selling parts & tracking fleets",
  },
  {
    id: "plan_professional",
    slug: "professional",
    name: "Professional",
    price: 99000,
    annualPrice: 79200,
    maxUsers: 25,
    maxVehicles: 999999,
    features: [
      "Everything in Growth",
      "Insurance Services",
      "TIRA integration",
      "Claims management",
      "25 team members",
      "Unlimited vehicles",
      "Custom reports",
    ],
    includeMarketplace: true,
    includeInsurance: true,
    includeFinance: false,
    accent: "#ff9900",
    badge: "Most Popular",
    tagline: "Full service centers with insurance & unlimited assets",
  },
  {
    id: "plan_enterprise",
    slug: "enterprise",
    name: "Enterprise",
    price: 179000,
    annualPrice: 143200,
    maxUsers: 999999,
    maxVehicles: 999999,
    features: [
      "Everything in Professional",
      "Asset Financing",
      "Loan applications & approvals",
      "Repayment scheduling",
      "Unlimited users",
      "Multi-location",
      "Dedicated account manager",
    ],
    includeMarketplace: true,
    includeInsurance: true,
    includeFinance: true,
    accent: "#6366f1",
    tagline: "Multi-branch operations, Capital finance & ANGA add-ons",
  },
]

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

export function resolvePlanSpec(raw: string | null | undefined): BillingPlanSpec | null {
  const norm = normalizePlanSlug(raw)
  if (!norm) return null
  return (
    BILLING_PLANS.find(p => p.slug === norm || norm.includes(p.slug) || p.name.toLowerCase() === norm) ?? null
  )
}

export function formatPlanName(raw: string | null | undefined): string {
  if (!raw?.trim()) return "Workspace Plan"
  return raw
    .trim()
    .replace(/^plan[_-]/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, c => c.toUpperCase())
}
