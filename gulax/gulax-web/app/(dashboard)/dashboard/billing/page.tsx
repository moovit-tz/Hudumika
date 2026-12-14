import Link from "next/link"
import {
  Wrench,
  ShoppingBag,
  Shield,
  Banknote,
  ArrowUpRight,
  ExternalLink,
  Layers,
  Users2,
  Car,
  Sparkles,
  CheckCircle2,
  Lock,
  Building2,
} from "lucide-react"
import { requirePermission } from "@/lib/require-permission"
import { getWorkspace, currencyFor } from "@/lib/data/workspace"
import { getSettings } from "@/lib/data/settings"
import { listTeam } from "@/lib/data/team"
import { getOverview } from "@/lib/data/overview"
import { listBranches } from "@/lib/data/branches"
import { fetchLiveAddons, fetchLivePlans, fetchEnabledIndustries } from "@/lib/data/billing"
import { ManagedInHudumika, hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"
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

const MODULE_ICONS: Record<BillingModuleSpec["key"], typeof Wrench> = {
  gms: Wrench,
  marketplace: ShoppingBag,
  insurance: Shield,
  finance: Banknote,
}

function pct(used: number, max: number | undefined | null): number {
  if (!max || max >= 999999) return used > 0 ? 18 : 6
  return Math.max(4, Math.min(100, Math.round((used / max) * 100)))
}

/** Gulax is part of the workspace's Hudumika subscription; plans and payments live in Hudumika billing. */
export default async function BillingPage() {
  await requirePermission("view:billing")

  const workspace = await getWorkspace().catch(() => ({ company: null, user: null }))
  const currency = currencyFor(workspace.company?.country)

  const [settingsRes, teamRes, overviewRes, branchesRes, livePlansRes, addonsRes, industriesRes] = await Promise.allSettled([
    getSettings(),
    listTeam(),
    getOverview(14),
    listBranches(),
    fetchLivePlans(currency),
    fetchLiveAddons(),
    fetchEnabledIndustries(),
  ])

  const company = workspace.company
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
  const portalBase = hudumikaWebUrl()
  const billingHref = portalBase ? `${portalBase}/workspace/billing` : ""

  const enabledMap: Record<BillingModuleSpec["key"], boolean> = {
    gms: true,
    marketplace: Boolean(settings?.modules?.marketplace),
    insurance: Boolean(settings?.modules?.insurance),
    finance: Boolean(settings?.modules?.finance),
  }

  const activeModuleCount = BILLING_MODULES.filter(m => enabledMap[m.key]).length
  const activeMembers = members.filter(m => m.active).length
  const totalVehicles = overview?.stats.totalVehicles ?? 0
  const branchCount = branches.length

  const slabItems = BILLING_MODULES.map(m => ({
    key: m.key,
    label: m.shortLabel,
    active: enabledMap[m.key],
    tone: m.tone,
  }))

  return (
    <main className="g-main bl-chr-shell">
      {/* ── Row 1: Compact Chromium Isometric Hero & Live Capacity Telemetry ── */}
      <section className="bl-chr-hero" aria-label="Workspace subscription summary">
        <div className="bl-chr-hero-left">
          <div className="bl-chr-hero-top">
            <div>
              <div className="bl-chr-eyebrow-row">
                <span className="bl-chr-tier-plate">
                  <Sparkles size={12} />
                  Hudumika Unified Plan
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
              <div className="bl-chr-mini-spec-v">{activeModuleCount} / {BILLING_MODULES.length}</div>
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
              <div className="bl-chr-meter-well" aria-hidden="true">
                <div className="bl-chr-meter-bar" style={{ width: `${pct(branchCount, planSpec?.maxLocations)}%` }} />
              </div>
            </div>
          </div>

          <div className="bl-chr-hero-actions">
            {billingHref ? (
              <a href={billingHref} target="_blank" rel="noreferrer" className="bl-chr-btn-primary">
                <ExternalLink size={14} />
                Open Hudumika Billing
              </a>
            ) : null}
            <Link href="/dashboard/billing/plans" className="bl-chr-btn-chrome">
              Compare Plans
              <ArrowUpRight size={14} />
            </Link>
          </div>
        </div>

        <aside className="bl-chr-iso-stage" aria-label="Active workspace modules stack">
          <div className="bl-chr-iso-gridlines" aria-hidden="true" />
          <div className="bl-chr-iso-stage-top">
            <span className="bl-chr-iso-stage-label">Isometric Module Stack</span>
            <span className="bl-chr-iso-stage-count">{activeModuleCount} / {BILLING_MODULES.length}</span>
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

      {/* ── Row 2: Compact Tablet-Fit 2-Column Bento ─────────────────────────── */}
      <section className="bl-chr-bento" aria-label="Workspace modules and billing controls">
        {/* Left: Compact 2x2 Isometric Module Matrix */}
        <div className="bl-chr-panel">
          <div className="bl-chr-panel-head">
            <h2 className="bl-chr-panel-title">Enabled Modules &amp; Scope</h2>
            <Link href="/dashboard/settings" className="bl-chr-panel-link">
              Settings <ArrowUpRight size={12} />
            </Link>
          </div>

          <div className="bl-chr-mod-grid">
            {BILLING_MODULES.map(mod => {
              const Icon = MODULE_ICONS[mod.key]
              const active = enabledMap[mod.key]
              return (
                <Link
                  key={mod.key}
                  href={active ? mod.href : "/dashboard/billing/plans"}
                  className={`bl-chr-mod-tile${active ? "" : " is-off"}`}
                >
                  <div className="bl-chr-mod-head">
                    <div className="bl-chr-mod-badge-wrap">
                      <span className={`bl-chr-iso-cube tone-${mod.tone}`}>
                        <Icon size={16} />
                      </span>
                      <h3 className="bl-chr-mod-name">{mod.label}</h3>
                    </div>
                    <span className={`bl-chr-status-pill${active ? " is-active" : " is-locked"}`}>
                      {active ? <CheckCircle2 size={11} /> : <Lock size={11} />}
                      {active ? "Active" : "Upgrade"}
                    </span>
                  </div>
                  <p className="bl-chr-mod-scope">{mod.desc}</p>
                </Link>
              )
            })}
          </div>
        </div>

        {/* Right: Hudumika Unified Billing + Compact 2x2 Workspace Spec Grid */}
        <div className="bl-chr-side-stack">
          <ManagedInHudumika
            title="Plan, invoices and payment method"
            href={billingHref}
            action="Open Hudumika billing"
            badge="Hudumika"
            fullWidth
            className="bl-chr-hudumika-card"
            actionClassName="bl-chr-btn-primary"
          >
            Upgrades, platform add-ons{activeAddons.length > 0 ? ` (${activeAddons.length} active)` : ""}, tax receipts and payment methods are handled in Hudumika billing.
          </ManagedInHudumika>

          <div className="bl-chr-panel">
            <div className="bl-chr-panel-head">
              <h2 className="bl-chr-panel-title">Workspace Billing Profile</h2>
              <span style={{ fontSize: 11.5, color: "var(--chr-muted)" }}>
                {branchCount}{planSpec?.maxLocations ? ` / ${planSpec.maxLocations}` : ""} branch{branchCount === 1 ? "" : "es"}
              </span>
            </div>

            <div className="bl-chr-spec-grid">
              <div className="bl-chr-spec-cell">
                <span className="bl-chr-spec-k">Company</span>
                <span className="bl-chr-spec-v" title={company?.name ?? ""}>{company?.name ?? "—"}</span>
              </div>
              <div className="bl-chr-spec-cell">
                <span className="bl-chr-spec-k">Industries</span>
                <span className="bl-chr-spec-v">
                  {enabledIndustries.length > 0
                    ? `${enabledIndustries.length} enabled (${enabledIndustries[0]?.display_name ?? ""})`
                    : "Multi-Industry"}
                </span>
              </div>
              <div className="bl-chr-spec-cell">
                <span className="bl-chr-spec-k">Tax Rate</span>
                <span className="bl-chr-spec-v">
                  {settings?.sales_tax ? `${settings.sales_tax.code} (${settings.sales_tax.rate}%)` : "Workspace Default"}
                </span>
              </div>
              <div className="bl-chr-spec-cell">
                <span className="bl-chr-spec-k">Cloud &amp; Prefixes</span>
                <span className="bl-chr-spec-v">
                  {planSpec?.storageLabel ? `${planSpec.storageLabel} · ` : ""}
                  {settings?.prefs ? `${settings.prefs.jobCardPrefix} · ${settings.prefs.invoicePrefix}` : "JC · INV"}
                </span>
              </div>
            </div>

            <div className="bl-chr-quick-links">
              <Link href="/dashboard/team" className="bl-chr-btn-chrome" style={{ minHeight: 32, fontSize: 12 }}>
                Team ({activeMembers})
              </Link>
              <Link href="/dashboard/industries" className="bl-chr-btn-chrome" style={{ minHeight: 32, fontSize: 12 }}>
                Industries ({enabledIndustries.length || 1})
              </Link>
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}
