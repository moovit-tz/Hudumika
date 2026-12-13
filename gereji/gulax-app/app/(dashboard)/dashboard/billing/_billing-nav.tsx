"use client"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { LayoutDashboard, BarChart3, Receipt, Users2 } from "lucide-react"

const TABS = [
  { label: "Overview",    href: "/dashboard/billing",             Icon: LayoutDashboard, exact: true  },
  { label: "Plans",       href: "/dashboard/billing/plans",       Icon: BarChart3,        exact: false },
  { label: "Payments",    href: "/dashboard/billing/payments",    Icon: Receipt,          exact: false },
  { label: "Team Access", href: "/dashboard/billing/team-access", Icon: Users2,           exact: false },
]

export function BillingNav() {
  const path = usePathname()
  return (
    <div className="bl-subnav">
      <div className="bl-subnav-inner">
        {TABS.map(tab => {
          const active = tab.exact ? path === tab.href : path.startsWith(tab.href)
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`bl-subnav-tab${active ? " bl-subnav-active" : ""}`}
            >
              <tab.Icon size={14} />
              {tab.label}
            </Link>
          )
        })}
      </div>
    </div>
  )
}
