import { Header } from "@/components/layout/header"
import Link from "next/link"
import { Banknote, FileText, BarChart3, Shield, Plus, ChevronRight, Settings } from "lucide-react"

export const metadata = { title: "Asset Financing" }

const FEATURES = [
  {
    Icon: FileText,
    title: "Loan Applications",
    desc: "Collect and review financing requests with a built-in approval workflow.",
  },
  {
    Icon: BarChart3,
    title: "Repayment Schedules",
    desc: "Auto-generate amortization schedules and track payment status.",
  },
  {
    Icon: Shield,
    title: "Risk Assessment",
    desc: "Credit scoring and vehicle valuation for well-informed decisions.",
  },
]

export default function FinanceWorkspacePage() {
  return (
    <>
      <Header title="Asset Financing" />
      <main className="g-main">

        {/* Hero */}
        <div className="ws-hero ws-hero-amber">
          <div className="ws-hero-content">
            <div className="ws-hero-icon ws-hero-icon-amber">
              <Banknote size={26} />
            </div>
            <div>
              <div className="ws-hero-title">Asset Financing</div>
              <div className="ws-hero-sub">
                Offer vehicle and equipment financing — manage loan applications, approvals and repayment schedules
              </div>
            </div>
          </div>
          <div className="ws-hero-actions">
            <Link href="/dashboard/store/finance/loans/new" className="g-btn g-btn-primary">
              <Plus size={14} /> New Application
            </Link>
            <Link href="/dashboard/store/finance/loans" className="g-btn g-btn-outline">
              All Applications
            </Link>
          </div>
        </div>

        <div className="ws-layout">
          <div className="ws-main-col">
            {/* Overview card */}
            <div className="g-card ws-finance-splash">
              <div className="ws-finance-icon">
                <Banknote size={36} />
              </div>
              <div className="ws-finance-title">Start offering financing today</div>
              <div className="ws-finance-desc">
                Set up financing products, define terms and interest rates, then start receiving applications from customers.
                Track approvals, disbursements and repayments all in one place.
              </div>
              <div className="ws-finance-cta">
                <Link href="/dashboard/store/finance/loans/new" className="g-btn g-btn-primary">
                  <FileText size={14} /> New Loan Application
                </Link>
                <Link href="/dashboard/store/finance/loans" className="g-btn g-btn-outline">
                  View Applications
                </Link>
              </div>
            </div>

            {/* Feature cards */}
            <div className="ws-feature-grid">
              {FEATURES.map(({ Icon, title, desc }) => (
                <div key={title} className="g-card ws-feature-card">
                  <div className="ws-feature-icon ws-feature-icon-amber">
                    <Icon size={20} />
                  </div>
                  <div className="ws-feature-title">{title}</div>
                  <div className="ws-feature-desc">{desc}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="ws-side-col">
            <div className="g-card" style={{ padding: 20 }}>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 14 }}>Quick Actions</div>
              {[
                { label: "New Application",    href: "/dashboard/store/finance/loans/new",  icon: <FileText size={15} /> },
                { label: "All Applications",   href: "/dashboard/store/finance/loans",       icon: <Banknote size={15} /> },
                { label: "Financing Products", href: "/dashboard/store/finance",             icon: <BarChart3 size={15} /> },
                { label: "Configure Module",   href: "/dashboard/settings",                  icon: <Settings size={15} /> },
              ].map(a => (
                <Link key={a.href} href={a.href} className="ws-quick-action">
                  <span className="ws-qa-icon ws-qa-icon-amber">{a.icon}</span>
                  <span className="ws-qa-label">{a.label}</span>
                  <ChevronRight size={13} className="ws-qa-arrow" />
                </Link>
              ))}
            </div>

            <div className="g-card ws-tip-card">
              <div className="ws-tip-icon ws-tip-icon-amber">
                <BarChart3 size={18} />
              </div>
              <div className="ws-tip-title">Financing Products</div>
              <div className="ws-tip-desc">
                Define loan products with custom interest rates, tenors and eligibility criteria.
              </div>
              <Link href="/dashboard/store/finance" className="g-btn g-btn-outline g-btn-sm ws-tip-btn">
                Manage Products
              </Link>
            </div>
          </div>
        </div>
      </main>
    </>
  )
}
