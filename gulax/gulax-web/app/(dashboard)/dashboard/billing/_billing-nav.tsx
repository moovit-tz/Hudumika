"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { LayoutDashboard, BarChart3, Users2, ExternalLink } from "lucide-react"
import { formatPlanName } from "./_plans-catalog"

const TABS = [
  { label: "Overview",    href: "/dashboard/billing",       Icon: LayoutDashboard, exact: true  },
  { label: "Plans",       href: "/dashboard/billing/plans", Icon: BarChart3,       exact: false },
  { label: "Team Access", href: "/dashboard/team",          Icon: Users2,          exact: false },
]

export function BillingNav({
  planName,
  companyName,
  hudumikaBillingUrl,
}: {
  planName?: string | null
  companyName?: string | null
  hudumikaBillingUrl?: string
}) {
  const path = usePathname()
  const formattedPlan = formatPlanName(planName)

  return (
    <nav className="bl-chr-subnav" aria-label="Billing navigation">
      <div className="bl-chr-subnav-tabs">
        {TABS.map(tab => {
          const active = tab.exact ? path === tab.href : path.startsWith(tab.href)
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`bl-chr-subnav-tab${active ? " is-active" : ""}`}
            >
              <tab.Icon size={13} />
              {tab.label}
            </Link>
          )
        })}
      </div>

      <div className="bl-chr-subnav-meta">
        <span className="bl-chr-sync-chip" title={companyName ? `${companyName} synced with Hudumika` : "Hudumika workspace billing"}>
          <span className="bl-chr-sync-dot" aria-hidden="true" />
          <span>{formattedPlan}</span>
          {companyName ? <span style={{ opacity: 0.6 }}>· {companyName}</span> : null}
        </span>
        {hudumikaBillingUrl ? (
          <a
            href={hudumikaBillingUrl}
            target="_blank"
            rel="noreferrer"
            className="bl-chr-btn-chrome"
            style={{ minHeight: 28, padding: "0 10px", fontSize: 11.5, borderRadius: 8 }}
          >
            Hudumika Billing <ExternalLink size={11} />
          </a>
        ) : null}
      </div>
    </nav>
  )
}
