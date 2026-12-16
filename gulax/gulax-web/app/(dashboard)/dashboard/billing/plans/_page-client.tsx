"use client"

import { useState } from "react"
import { DeskPager, useSize } from "@/components/market/desk"
import Link from "next/link"
import {
  Check,
  X,
  Wrench,
  ShoppingBag,
  Shield,
  Banknote,
  Zap,
  TrendingUp,
  Building2,
  Rocket,
  ExternalLink,
  CheckCircle2,
} from "lucide-react"
import {
  BILLING_MODULES,
  BILLING_PLANS,
  formatPlanName,
  planHasModule,
  resolvePlanSpec,
  type BillingModuleSpec,
  type BillingPlanSpec,
} from "../_plans-catalog"

const PLAN_ICONS: Record<string, typeof Zap> = {
  "workspace-free": Zap,
  starter: Zap,
  "starter-tzs": Zap,
  growth: TrendingUp,
  "business-tzs": Rocket,
  professional: Rocket,
  "scale-tzs": Building2,
  enterprise: Building2,
}

const MODULE_ICONS: Record<BillingModuleSpec["key"], typeof Wrench> = {
  gms: Wrench,
  marketplace: ShoppingBag,
  insurance: Shield,
  finance: Banknote,
}

function fmtPrice(currency: string, price: number): string {
  if (price === 0) return "Free"
  if (price >= 1000 && currency === "TZS") return `${currency} ${(price / 1000).toFixed(price % 1000 === 0 ? 0 : 1)}k`
  return `${currency} ${price.toLocaleString("en-US")}`
}

export default function PlansPage({
  plans = BILLING_PLANS,
  allPlans = BILLING_PLANS,
  currentPlan,
  companyName,
  currency = "TZS",
  hudumikaBillingUrl = "",
}: {
  plans?: BillingPlanSpec[]
  allPlans?: BillingPlanSpec[]
  currentPlan?: string | null
  companyName?: string | null
  currency?: string
  hudumikaBillingUrl?: string
}) {
  const [annual, setAnnual] = useState(false)
  const activeSpec = resolvePlanSpec(currentPlan, allPlans)
  const currencies = Array.from(new Set(allPlans.map(p => p.currency))).filter(Boolean)
  const [selectedCurrency, setSelectedCurrency] = useState<string>(
    () => activeSpec?.currency ?? plans[0]?.currency ?? currency,
  )
  const visiblePlans = currencies.length > 1
    ? allPlans.filter(p => p.currency === selectedCurrency)
    : plans

  // As many plans side by side as fit; the rest are a page away. Opens on the page with the plan in use.
  const { ref, w } = useSize()
  const per = w > 1000 ? Math.min(4, Math.max(3, visiblePlans.length)) : w > 520 ? 2 : 1
  const pages = Math.max(1, Math.ceil(visiblePlans.length / per))
  const [turned, setTurned] = useState<number | null>(null)
  const inUse = visiblePlans.findIndex(p => p.slug === currentPlan)
  const page = Math.min(turned ?? Math.max(0, Math.floor(inUse / per)), pages - 1)

  return (
    <main className="g-main bl-chr-shell is-fit">
      {/* ── Top Chromium Cycle Bar (fits cleanly without horizontal slide) ─── */}
      <section className="bl-chr-plans-bar" aria-label="Plan billing cycle and active tier">
        <h2 className="bl-chr-panel-title bl-plans-title">Choose a plan</h2>

        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {currencies.length > 1 && (
            <div className="bl-chr-plans-toggle" role="group" aria-label="Plan currency">
              {currencies.map(cur => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => setSelectedCurrency(cur)}
                  className={selectedCurrency === cur ? "bl-chr-subnav-tab is-active" : "bl-chr-subnav-tab"}
                  style={{ height: 26, padding: "0 10px", fontSize: 11.5 }}
                >
                  {cur}
                </button>
              ))}
            </div>
          )}

          <div className="bl-chr-plans-toggle">
            <span className={`bl-toggle-label${!annual ? " bl-toggle-active" : ""}`}>Monthly</span>
            <button
              type="button"
              className={`bl-toggle-switch${annual ? " bl-toggle-on" : ""}`}
              onClick={() => setAnnual(v => !v)}
              role="switch"
              aria-checked={annual}
              aria-label="Toggle annual billing"
            >
              <span className="bl-toggle-thumb" />
            </button>
            <span className={`bl-toggle-label${annual ? " bl-toggle-active" : ""}`}>
              Annual <span className="bl-toggle-save">Save ~17%</span>
            </span>
          </div>
        </div>
      </section>

      {/* ── Chromium Isometric Tier Matrix (no sliding comparison table) ────── */}
      <section
        ref={ref}
        className="bl-chr-plans-grid"
        style={{ gridTemplateColumns: `repeat(${per}, minmax(0, 1fr))` }}
        aria-label="Workspace plan options"
      >
        {visiblePlans.slice(page * per, page * per + per).map(plan => {
          const Icon = PLAN_ICONS[plan.slug] ?? Zap
          const price = annual ? plan.annualPrice : plan.price
          const isCurrent = activeSpec?.id === plan.id || activeSpec?.slug === plan.slug
          const isFeatured = Boolean(plan.badge)
          const planCurrency = plan.currency || currency

          return (
            <article
              key={plan.id}
              className={`bl-chr-plan-card${isCurrent ? " is-current" : isFeatured ? " is-featured" : ""}`}
            >
              {isCurrent ? (
                <div className="bl-chr-plan-top-badge is-current-badge">Current Plan</div>
              ) : plan.badge ? (
                <div className="bl-chr-plan-top-badge">{plan.badge}</div>
              ) : null}

              <div className="bl-plan-hdr">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
                  <div className={`bl-chr-iso-cube tone-${plan.slug.includes("business") || plan.slug.includes("growth") ? "emerald" : plan.slug.includes("scale") || plan.slug.includes("enterprise") ? "indigo" : "brand"}`}>
                    <Icon size={17} />
                  </div>
                  <span className="bl-chr-country-plate">
                    {plan.maxUsers >= 999999 ? "∞ seats" : `${plan.maxUsers} seat${plan.maxUsers === 1 ? "" : "s"}`}
                    {plan.maxLocations ? ` · ${plan.maxLocations} branch${plan.maxLocations === 1 ? "" : "es"}` : ""}
                  </span>
                </div>

                <h3 className="bl-plan-hdr-name" style={{ fontSize: 16, marginBottom: 2 }}>{plan.name}</h3>
                <p style={{ margin: "0 0 8px", fontSize: 12, color: "var(--chr-muted)", lineHeight: 1.35 }}>
                  {plan.tagline}
                </p>

                <div className="bl-plan-hdr-price">
                  <span className="bl-price-amt">{fmtPrice(planCurrency, price)}</span>
                  {price > 0 && (
                    <span className="bl-price-cycle">
                      /mo{plan.pricePerSeat ? ` + ${planCurrency} ${plan.pricePerSeat}/seat` : annual ? " annual eq." : ""}
                    </span>
                  )}
                </div>
              </div>

              <div className="bl-chr-plan-well">
                {BILLING_MODULES.map(m => {
                  const included = planHasModule(plan, m.key)
                  const ModIcon = MODULE_ICONS[m.key]
                  return (
                    <div key={m.key} className={`bl-chr-plan-mod-pill${included ? "" : " is-off"}`} title={m.label}>
                      <ModIcon size={11} />
                      <span>{m.shortLabel}</span>
                      {included
                        ? <Check size={11} className="bl-plan-mod-check" style={{ marginLeft: "auto" }} />
                        : <X size={11} className="bl-plan-mod-x" style={{ marginLeft: "auto" }} />}
                    </div>
                  )
                })}
              </div>

              <ul className="bl-feature-list">
                {plan.features.slice(0, 4).map(f => (
                  <li key={f} className="bl-feature-item">
                    <Check size={12} className="bl-feature-check" />
                    {f}
                  </li>
                ))}
              </ul>

              {isCurrent ? (
                <span className="bl-chr-btn-chrome bl-chr-btn-disabled" style={{ width: "100%" }}>
                  <CheckCircle2 size={14} />
                  Active Plan
                </span>
              ) : hudumikaBillingUrl ? (
                <a
                  href={hudumikaBillingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={isFeatured ? "bl-chr-btn-primary" : "bl-chr-btn-chrome"}
                  style={{ width: "100%" }}
                >
                  {plan.slug.includes("scale") || plan.slug.includes("enterprise") ? "Upgrade in Hudumika" : "Switch in Hudumika"}
                  <ExternalLink size={13} />
                </a>
              ) : (
                <Link
                  href="/dashboard/billing"
                  className={isFeatured ? "bl-chr-btn-primary" : "bl-chr-btn-chrome"}
                  style={{ width: "100%" }}
                >
                  Managed in Hudumika
                </Link>
              )}
            </article>
          )
        })}
      </section>
      {pages > 1 && <DeskPager from={page * per + 1} to={Math.min(visiblePlans.length, page * per + per)} total={visiblePlans.length} page={page} pages={pages} setPage={setTurned} />}
    </main>
  )
}
