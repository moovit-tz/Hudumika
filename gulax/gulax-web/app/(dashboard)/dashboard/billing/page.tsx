import Link from "next/link"
import { Layers, Users2, Car, Sparkles, Building2 } from "lucide-react"
import { requirePermission } from "@/lib/require-permission"
import { getWorkspace, currencyFor } from "@/lib/data/workspace"
import { getSettings } from "@/lib/data/settings"
import { listTeam } from "@/lib/data/team"
import { getOverview } from "@/lib/data/overview"
import { listBranches } from "@/lib/data/branches"
import { fetchLiveAddons, fetchLivePlans, fetchEnabledIndustries } from "@/lib/data/billing"
import { buildPageMetadata } from "@/lib/seo"
import {
  BILLING_MODULES,
  formatPlanName,
  resolvePlanSpec,
  type BillingModuleSpec,
} from "./_plans-catalog"
import { ChromiumIsometricStack } from "./_iso-stack-graphic"

export const metadata = buildPageMetadata({
  title: "Billing & Subscription",
  description: "View your current Gulax workspace subscription tier, active modules, capacity usage and manage billing in Hudumika.",
  index: false,
})

function pct(used: number, max: number | undefined | null): number {
  if (!max || max >= 999999) return used > 0 ? 18 : 6
  return Math.max(4, Math.min(100, Math.round((used / max) * 100)))
}

/** Gulax is part of the workspace's Hudumika subscription; plans and payments live in Hudumika billing. */
export default async function BillingPage() {
  await requirePermission("view:billing")

  const workspace = await getWorkspace().catch(() => null)
  const currency = currencyFor(workspace?.company?.country)

  const [settingsRes, teamRes, overviewRes, branchesRes, livePlansRes, addonsRes, industriesRes] = await Promise.allSettled([
    getSettings(),
    listTeam(),
    getOverview(14),
    listBranches(),
    fetchLivePlans(currency),
    fetchLiveAddons(),
    fetchEnabledIndustries(),
  ])

  const company = workspace?.company ?? null
  const business = workspace?.business.type ?? "garage"
  const garage = business === "garage"
  // Only the areas this kind of business works in.
  const areas = BILLING_MODULES.filter(m => garage || (business === "finance" ? m.key === "finance" : business === "insurance" ? m.key === "insurance" : m.key !== "gms"))
  const settings = settingsRes.status === "fulfilled" ? settingsRes.value : null
  const members = teamRes.status === "fulfilled" ? teamRes.value : []
  const overview = overviewRes.status === "fulfilled" ? overviewRes.value : null
  const branches = branchesRes.status === "fulfilled" ? branchesRes.value : []
  const allPlans = livePlansRes.status === "fulfilled" ? livePlansRes.value.allPlans : undefined
  const addons = addonsRes.status === "fulfilled" ? addonsRes.value : []
  const activeAddons = addons.filter(a => a.purchased)
  const enabledIndustries = industriesRes.status === "fulfilled" ? industriesRes.value : []

  const planSpec = resolvePlanSpec(company?.plan, allPlans)
  const planTitle = formatPlanName(company?.plan, planSpec)
  const rateCurrency = planSpec?.currency ?? currency

  const enabledMap: Record<BillingModuleSpec["key"], boolean> = {
    gms: true,
    marketplace: Boolean(settings?.modules?.marketplace),
    insurance: Boolean(settings?.modules?.insurance),
    finance: Boolean(settings?.modules?.finance),
  }

  const activeModuleCount = areas.filter(m => enabledMap[m.key]).length
  const activeMembers = members.filter(m => m.active).length
  const totalVehicles = overview?.stats.totalVehicles ?? 0
  const branchCount = branches.length

  const slabItems = areas.map(m => ({
    key: m.key,
    label: m.shortLabel,
    active: enabledMap[m.key],
    tone: m.tone,
  }))

  const details: [string, string, string][] = [
    ["Branches", `${branchCount}${planSpec?.maxLocations ? ` of ${planSpec.maxLocations}` : ""}`, "/dashboard/settings/locations"],
    ...(garage ? [["Industries", enabledIndustries.length ? `${enabledIndustries.length} turned on` : "None chosen yet", "/dashboard/industries"] as [string, string, string]] : []),
    ["Add-ons", activeAddons.length ? `${activeAddons.length} active` : "None", "/dashboard/settings/integrations"],
    ["Sales tax", settings?.sales_tax ? `${settings.sales_tax.code} (${settings.sales_tax.rate}%)` : "Not set", "/dashboard/settings"],
    ["Invoice numbers start with", settings?.prefs?.invoicePrefix || "INV", "/dashboard/settings"],
  ]

  return (
    <main className="g-main bl-chr-shell is-fit">
      {/* ── Row 1: Compact Chromium Isometric Hero & Live Capacity Telemetry ── */}
      <section className="bl-chr-hero" aria-label="Workspace subscription summary">
        <div className="bl-chr-hero-left">
          <div className="bl-chr-hero-top">
            <div>
              <div className="bl-chr-eyebrow-row">
                <span className="bl-chr-tier-plate">
                  <Sparkles size={12} />
                  Your plan
                </span>
                <span className="bl-chr-country-plate">
                  {company?.country ? `${company.country.toUpperCase()} · ${rateCurrency}` : rateCurrency}
                </span>
              </div>
              <h2 className="bl-chr-hero-title">
                {planTitle} <span>Workspace</span>
              </h2>
              <p className="bl-chr-hero-copy">
                {company?.name
                  ? `${company.name} runs on one Hudumika invoice covering operations, seats, and enabled add-ons.`
                  : "One Hudumika subscription covers operations, team seats, and add-ons."}
              </p>
            </div>
          </div>

          <div className="bl-chr-hero-specs">
            <div className="bl-chr-mini-spec">
              <div className="bl-chr-mini-spec-head">
                <span>Monthly Rate</span>
                <Building2 size={12} />
              </div>
              <div className="bl-chr-mini-spec-v">
                {planSpec
                  ? planSpec.price === 0
                    ? "Free"
                    : `${rateCurrency} ${planSpec.price.toLocaleString("en-US")}`
                  : "Hudumika"}
              </div>
            </div>

            <div className="bl-chr-mini-spec">
              <div className="bl-chr-mini-spec-head">
                <span>Modules</span>
                <Layers size={12} />
              </div>
              <div className="bl-chr-mini-spec-v">{activeModuleCount} / {areas.length}</div>
            </div>

            <div className="bl-chr-mini-spec">
              <div className="bl-chr-mini-spec-head">
                <span>Team Seats</span>
                <Users2 size={12} />
              </div>
              <div className="bl-chr-mini-spec-v">
                {activeMembers}{planSpec && planSpec.maxUsers < 999999 ? ` / ${planSpec.maxUsers}` : ""}
              </div>
              <div className="bl-chr-meter-well" aria-hidden="true">
                <div className="bl-chr-meter-bar" style={{ width: `${pct(activeMembers, planSpec?.maxUsers)}%` }} />
              </div>
            </div>

            <div className="bl-chr-mini-spec">
              <div className="bl-chr-mini-spec-head">
                <span>Assets &amp; Fleet</span>
                <Car size={12} />
              </div>
              <div className="bl-chr-mini-spec-v">
                {totalVehicles.toLocaleString("en-US")}
              </div>
            </div>
          </div>
        </div>

        <aside className="bl-chr-iso-stage" aria-label="Active workspace modules stack">
          <div className="bl-chr-iso-gridlines" aria-hidden="true" />
          <div className="bl-chr-iso-stage-top">
            <span className="bl-chr-iso-stage-label">Modules</span>
          </div>

          <ChromiumIsometricStack slabs={slabItems} />

          <div className="bl-chr-iso-legend">
            {slabItems.map(item => (
              <span key={item.key} className={`bl-chr-iso-chip${item.active ? " is-on" : ""}`}>
                <span className="bl-chr-iso-chip-dot" aria-hidden="true" />
                {item.label}
              </span>
            ))}
          </div>
        </aside>
      </section>

      {/* What the plan covers and how documents are made: nothing the card above already says. */}
      <section className="bl-chr-panel" aria-label="Billing details">
        <div className="bl-chr-spec-grid is-row">
          {details.map(([k, v, href]) => (
            <Link key={k} href={href} className="bl-chr-spec-cell">
              <span className="bl-chr-spec-k">{k}</span>
              <span className="bl-chr-spec-v" title={v}>{v}</span>
            </Link>
          ))}
        </div>
      </section>
    </main>
  )
}
