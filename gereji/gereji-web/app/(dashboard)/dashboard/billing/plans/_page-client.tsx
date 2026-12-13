"use client"

import { useState } from "react"
import Link from "next/link"
import {
  Check,
  X,
  Wrench,
  ShoppingBag,
  Shield,
  Banknote,
  Plane,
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
} from "../_plans-catalog"

const PLAN_ICONS: Record<string, typeof Zap> = {
  starter: Zap,
  growth: TrendingUp,
  professional: Rocket,
  enterprise: Building2,
}

const MODULE_ICONS: Record<BillingModuleSpec["key"], typeof Wrench> = {
  gms: Wrench,
  marketplace: ShoppingBag,
  insurance: Shield,
  finance: Banknote,
  anga: Plane,
}

const CORE_PLANS_MODULES = BILLING_MODULES.filter(m => !m.addOnOnly)

export default function PlansPage({
  currentPlan,
  companyName,
  currency = "TZS",
  hudumikaBillingUrl = "",
}: {
  currentPlan?: string | null
  companyName?: string | null
  currency?: string
  hudumikaBillingUrl?: string
}) {
  const [annual, setAnnual] = useState(false)
  const activeSpec = resolvePlanSpec(currentPlan)
  const currentTitle = formatPlanName(currentPlan)

  return (
    <main className="g-main bl-chr-shell">
      {/* ── Top Chromium Cycle Bar (fits cleanly without horizontal slide) ─── */}
      <section className="bl-chr-plans-bar" aria-label="Plan billing cycle and active tier">
        <div>
          <h2 className="bl-chr-panel-title" style={{ marginBottom: 2 }}>
            Subscription Tiers{companyName ? ` · ${companyName}` : ""}
          </h2>
          <div style={{ fontSize: 12.5, color: "var(--chr-muted)" }}>
            Current tier: <strong style={{ color: "var(--chr-ink)" }}>{currentTitle}</strong> · ANGA aviation add-on available on all plans.
          </div>
        </div>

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
            Annual <span className="bl-toggle-save">-20%</span>
          </span>
        </div>
      </section>

      {/* ── 4-Card Chromium Isometric Tier Matrix (no sliding comparison table) */}
      <section className="bl-chr-plans-grid" aria-label="Workspace plan options">
        {BILLING_PLANS.map(plan => {
          const Icon = PLAN_ICONS[plan.slug] ?? Zap
          const price = annual ? plan.annualPrice : plan.price
          const isCurrent = activeSpec?.id === plan.id
          const isFeatured = Boolean(plan.badge)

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
                  <div className={`bl-chr-iso-cube tone-${plan.slug === "growth" ? "emerald" : plan.slug === "enterprise" ? "indigo" : "brand"}`}>
                    <Icon size={17} />
                  </div>
                  <span className="bl-chr-country-plate">
                    {plan.maxUsers >= 999999 ? "∞ seats" : `${plan.maxUsers} seats`} · {plan.maxVehicles >= 999999 ? "∞ fleet" : `${plan.maxVehicles} fleet`}
                  </span>
                </div>

                <h3 className="bl-plan-hdr-name" style={{ fontSize: 16, marginBottom: 2 }}>{plan.name}</h3>
                <p style={{ margin: "0 0 8px", fontSize: 12, color: "var(--chr-muted)", lineHeight: 1.35 }}>
                  {plan.tagline}
                </p>

                <div className="bl-plan-hdr-price">
                  <span className="bl-price-amt">{currency} {(price / 1000).toFixed(0)}k</span>
                  <span className="bl-price-cycle">/mo{annual ? " annual" : ""}</span>
                </div>
              </div>

              <div className="bl-chr-plan-well">
                {CORE_PLANS_MODULES.map(m => {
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
                  {plan.slug === "enterprise" ? "Upgrade in Hudumika" : "Switch in Hudumika"}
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
    </main>
  )
}
