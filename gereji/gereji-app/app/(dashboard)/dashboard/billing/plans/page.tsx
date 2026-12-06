"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Check, X, Wrench, ShoppingBag, Shield, Banknote, Zap, TrendingUp, Building2, Rocket } from "lucide-react"

type Plan = {
  id: string
  name: string
  price: number
  annualPrice: number
  maxUsers: number
  maxVehicles: number
  features: string[]
  includeMarketplace: boolean
  includeInsurance: boolean
  includeFinance: boolean
}

const PLAN_META: Record<string, { Icon: typeof Zap; color: string; badge?: string }> = {
  plan_starter:      { Icon: Zap,        color: "#a39b88"                        },
  plan_growth:       { Icon: TrendingUp, color: "#44bf81"                        },
  plan_professional: { Icon: Rocket,     color: "#ff9900", badge: "Most Popular" },
  plan_enterprise:   { Icon: Building2,  color: "#9b7bc4"                        },
}

const MODULES = [
  { key: "gms",         label: "Garage Management",  Icon: Wrench,      color: "blue",   desc: "Job cards, vehicles, customers, invoices"      },
  { key: "marketplace", label: "Spares Marketplace", Icon: ShoppingBag, color: "green",  desc: "List parts, receive orders, supplier listings" },
  { key: "insurance",   label: "Insurance Services", Icon: Shield,      color: "purple", desc: "Policies, claims, TIRA integration"            },
  { key: "finance",     label: "Asset Financing",    Icon: Banknote,    color: "amber",  desc: "Loan applications, approvals, repayment"       },
]

const PLANS: Plan[] = [
  {
    id: "plan_starter", name: "Starter", price: 29000, annualPrice: 23200,
    maxUsers: 3, maxVehicles: 50,
    features: ["Job Cards & Invoices", "Parts Inventory", "Vehicle History", "3 team members", "50 vehicles", "Email support"],
    includeMarketplace: false, includeInsurance: false, includeFinance: false,
  },
  {
    id: "plan_growth", name: "Growth", price: 59000, annualPrice: 47200,
    maxUsers: 10, maxVehicles: 200,
    features: ["Everything in Starter", "Spares Marketplace", "Supplier listings", "10 team members", "200 vehicles", "AI Diagnostics", "Priority support"],
    includeMarketplace: true, includeInsurance: false, includeFinance: false,
  },
  {
    id: "plan_professional", name: "Professional", price: 99000, annualPrice: 79200,
    maxUsers: 25, maxVehicles: 999999,
    features: ["Everything in Growth", "Insurance Services", "TIRA integration", "Claims management", "25 team members", "Unlimited vehicles", "Custom reports"],
    includeMarketplace: true, includeInsurance: true, includeFinance: false,
  },
  {
    id: "plan_enterprise", name: "Enterprise", price: 179000, annualPrice: 143200,
    maxUsers: 999999, maxVehicles: 999999,
    features: ["Everything in Professional", "Asset Financing", "Loan applications & approvals", "Repayment scheduling", "Unlimited users", "Multi-location", "Dedicated account manager"],
    includeMarketplace: true, includeInsurance: true, includeFinance: true,
  },
]

function planHasModule(plan: Plan, key: string) {
  if (key === "gms") return true
  if (key === "marketplace") return plan.includeMarketplace
  if (key === "insurance")   return plan.includeInsurance
  if (key === "finance")     return plan.includeFinance
  return false
}

export default function PlansPage() {
  const [annual, setAnnual]         = useState(false)
  const [pending, startTransition]  = useTransition()
  const [selecting, setSelecting]   = useState<string | null>(null)
  const router = useRouter()

  function subscribe(planId: string) {
    setSelecting(planId)
    startTransition(async () => {
      const res = await fetch("/api/billing/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId, cycle: annual ? "annual" : "monthly" }),
      })
      if (res.ok) {
        router.push("/dashboard/billing")
        router.refresh()
      } else {
        alert("Failed to subscribe. Please try again.")
        setSelecting(null)
      }
    })
  }

  return (
    <main className="g-main">

      {/* ── Billing cycle toggle ──────────────────────────────────────────── */}
      <div className="bl-toggle-row">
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
          Annual <span className="bl-toggle-save">Save 20%</span>
        </span>
      </div>

      {/* ── Module legend ─────────────────────────────────────────────────── */}
      <div className="bl-module-legend">
        {MODULES.map(m => (
          <div key={m.key} className="bl-legend-item">
            <span className={`bl-legend-icon bl-legend-${m.color}`}><m.Icon size={13} /></span>
            <span className="bl-legend-label">{m.label}</span>
          </div>
        ))}
      </div>

      {/* ── Plan cards ───────────────────────────────────────────────────── */}
      <div className="bl-plans-grid">
        {PLANS.map(plan => {
          const meta      = PLAN_META[plan.id] ?? { Icon: Zap, color: "#a39b88" }
          const planKey   = plan.id.replace("plan_", "")
          const price     = annual ? plan.annualPrice : plan.price
          const isLoading = selecting === plan.id && pending

          return (
            <div key={plan.id} className={`bl-plan-card-full${meta.badge ? " bl-plan-featured" : ""}`}>
              {meta.badge && (
                <div className={`bl-plan-badge bl-plan-badge-${planKey}`}>{meta.badge}</div>
              )}

              <div className="bl-plan-hdr">
                <div className={`bl-plan-hdr-icon bl-plan-icon-${planKey}`}>
                  <meta.Icon size={20} />
                </div>
                <div className="bl-plan-hdr-name">{plan.name}</div>
                <div className="bl-plan-hdr-price">
                  <span className="bl-price-amt">TZS {(price / 1000).toFixed(0)}k</span>
                  <span className="bl-price-cycle">/mo{annual ? " billed annually" : ""}</span>
                </div>
                <div className="bl-plan-limits">
                  {plan.maxUsers >= 999999 ? "Unlimited users" : `Up to ${plan.maxUsers} users`}
                  {" · "}
                  {plan.maxVehicles >= 999999 ? "Unlimited vehicles" : `${plan.maxVehicles} vehicles`}
                </div>
              </div>

              <div className="bl-plan-modules">
                {MODULES.map(m => {
                  const included = planHasModule(plan, m.key)
                  return (
                    <div key={m.key} className={`bl-plan-mod-row${included ? "" : " bl-plan-mod-off"}`}>
                      <span className={`bl-plan-mod-icon bl-mod-icon-${m.color}`}><m.Icon size={12} /></span>
                      <span className="bl-plan-mod-label">{m.label}</span>
                      {included
                        ? <Check size={13} className="bl-plan-mod-check" />
                        : <X     size={13} className="bl-plan-mod-x" />}
                    </div>
                  )
                })}
              </div>

              <ul className="bl-feature-list">
                {plan.features.map(f => (
                  <li key={f} className="bl-feature-item">
                    <Check size={13} className="bl-feature-check" />
                    {f}
                  </li>
                ))}
              </ul>

              <button
                type="button"
                className={`bl-plan-cta bl-plan-cta-${planKey}${meta.badge ? " bl-plan-cta-primary" : ""}`}
                onClick={() => subscribe(plan.id)}
                disabled={isLoading}
              >
                {isLoading ? "Subscribing…" : plan.id === "plan_enterprise" ? "Contact Sales" : "Select Plan"}
              </button>
            </div>
          )
        })}
      </div>

      {/* ── Module comparison table ───────────────────────────────────────── */}
      <div className="g-card bl-compare-table">
        <div className="g-card-header">
          <span className="g-card-title">Module Comparison</span>
        </div>
        <div className="bl-compare-wrap">
          <table className="bl-compare">
            <thead>
              <tr>
                <th className="bl-compare-feature">Module / Feature</th>
                {PLANS.map(p => (
                  <th key={p.id} className={`bl-compare-plan${PLAN_META[p.id]?.badge ? " bl-compare-featured" : ""}`}>
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MODULES.map(m => (
                <tr key={m.key}>
                  <td className="bl-compare-feat-cell">
                    <span className={`bl-legend-icon bl-legend-${m.color}`}><m.Icon size={12} /></span>
                    <span>{m.label}</span>
                    <span className="bl-compare-feat-desc">{m.desc}</span>
                  </td>
                  {PLANS.map(p => (
                    <td key={p.id} className={`bl-compare-val${PLAN_META[p.id]?.badge ? " bl-compare-featured" : ""}`}>
                      {planHasModule(p, m.key)
                        ? <Check size={16} className="bl-plan-mod-check" />
                        : <X     size={16} className="bl-plan-mod-x" />}
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td className="bl-compare-feat-cell">Max Team Members</td>
                {PLANS.map(p => (
                  <td key={p.id} className={`bl-compare-val${PLAN_META[p.id]?.badge ? " bl-compare-featured" : ""}`}>
                    {p.maxUsers >= 999999 ? "∞" : p.maxUsers}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="bl-compare-feat-cell">Max Vehicles</td>
                {PLANS.map(p => (
                  <td key={p.id} className={`bl-compare-val${PLAN_META[p.id]?.badge ? " bl-compare-featured" : ""}`}>
                    {p.maxVehicles >= 999999 ? "∞" : p.maxVehicles}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </main>
  )
}
