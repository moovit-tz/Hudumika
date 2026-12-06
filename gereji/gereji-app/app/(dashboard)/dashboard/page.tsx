import { auth } from "@/lib/auth"
import { getWorkspace } from "@/lib/data/workspace"
import { getOverview } from "@/lib/data/overview"
import { listInvoices, OPEN_INVOICE_STATUSES } from "@/lib/data/invoices"
import { getSettings } from "@/lib/data/settings"
import { getCurrency } from "@/lib/get-currency"
import { formatCurrency } from "@/lib/utils"
import Link from "next/link"
import {
  Wrench,
  ShoppingBag,
  Shield,
  Plane,
  ChevronRight,
  Star,
  MessageSquare,
  Car,
  ClipboardList,
  Receipt,
  TrendingUp,
} from "lucide-react"

export default async function DashboardPage() {
  const session = await auth()
  const currency = await getCurrency()

  // Time-of-day greeting (EAT = UTC+3)
  const hour = (new Date().getUTCHours() + 3) % 24
  const timeGreeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"
  const firstName = session!.user.name?.split(" ")[0] ?? "there"

  const ws = await getWorkspace()
  const company = ws.company
  const planName = company?.plan
    ? company.plan.replace(/-tzs$/, "").replace(/^./, (ch) => ch.toUpperCase())
    : "Enterprise"
  const hudumikaUrl = (process.env.HUDUMIKA_WEB_URL ?? process.env.ONDI_ISSUER ?? "").replace(/\/+$/, "")

  // Every figure below is read from Hudumika; a module that fails to load shows "—", never a made-up number.
  const [ov, invoices, settings] = await Promise.all([
    getOverview(30).catch(() => null),
    listInvoices().catch(() => null),
    getSettings().catch(() => null),
  ])
  const modules = settings?.modules ?? { marketplace: true, insurance: true, finance: true, anga: true }
  const revenue30 = ov ? ov.chartData.reduce((sum, d) => sum + d.revenue, 0) : null
  const open = invoices?.filter(i => OPEN_INVOICE_STATUSES.includes(i.status)) ?? null
  const openBalance = open ? open.reduce((sum, i) => sum + i.balance, 0) : null
  const dash = "—"

  const kpis = [
    { label: "Active Job Cards", value: ov ? String(ov.stats.activeJobs) : dash, sub: ov ? `${ov.stats.vehiclesInBay} in the workshop · ${ov.stats.pendingJobs} waiting` : "Couldn't load", Icon: ClipboardList },
    { label: "Registered Vehicles", value: ov ? String(ov.stats.totalVehicles) : dash, sub: ov ? `${ov.stats.totalCustomers} customers` : "Couldn't load", Icon: Car },
    { label: "Received, last 30 days", value: revenue30 == null ? dash : formatCurrency(revenue30, currency), sub: "Payments on workshop invoices", Icon: TrendingUp },
    { label: "Open Invoices", value: openBalance == null ? dash : formatCurrency(openBalance, currency), sub: open ? `${open.length} unpaid or part-paid in FinOps` : "Couldn't load", Icon: Receipt },
  ]

  return (
    <div className="svc-home">
      <main className="svc-home-content">

        {/* ── Welcome banner ──────────────────────────────────────────── */}
        <div className="svc-welcome">
          <div className="svc-welcome-status">
            <span>Garage Operations</span>
            <span className="svc-welcome-dot" />
            <span>Connected to Hudumika</span>
            <span aria-hidden>·</span>
            <span>{new Date().toLocaleDateString("en-TZ", { weekday: "long", day: "numeric", month: "long" })}</span>
          </div>
          <h1 className="svc-welcome-heading">
            {timeGreeting}, <span className="svc-welcome-name">{firstName}</span>.
          </h1>
          <p className="svc-welcome-sub">
            {company?.name ?? "Your garage"} &middot; {planName} plan &middot; {currency}
          </p>
        </div>

        {/* ── Buildora-style KPI Summary Strip ────────────────────────── */}
        <div className="bld-kpi-grid">
          {kpis.map((k) => (
            <div className="bld-kpi-card" key={k.label}>
              <div className="bld-kpi-head">
                <span>{k.label}</span>
                <k.Icon size={15} />
              </div>
              <div className="bld-kpi-val">{k.value}</div>
              <div className="bld-kpi-foot">
                <span>{k.sub}</span>
              </div>
            </div>
          ))}
        </div>

        {/* ── Services heading ────────────────────────────────────────── */}
        <div className="svc-page-intro">
          <div>
            <h2 className="svc-intro-title">Modules &amp; Workspaces</h2>
            <p className="svc-intro-sub">Jump directly into your active workshop, aviation parts, insurance and billing modules</p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Link href="/dashboard/billing" className="g-btn g-btn-outline">
              Billing &amp; Usage
            </Link>
            <Link href="/dashboard/gms" className="g-btn g-btn-primary">
              <Star size={14} /> Open GMS Board
            </Link>
          </div>
        </div>

        {/* ── 4 Active Service Cards ──────────────────────────────────── */}
        <div className="svc-grid">
          <Link href="/dashboard/gms" className="svc-card svc-card-active">
            <div className="svc-card-header">
              <div className="svc-icon-wrap svc-icon-blue"><Wrench size={22} /></div>
              <span className="svc-active-badge">Active</span>
            </div>
            <h3 className="svc-card-title">Garage Management</h3>
            <p className="svc-card-desc">
              Job cards, vehicle VIN history, multi-point inspections, FinOps invoicing and bay utilisation.
            </p>
            <span className="svc-card-arrow"><ChevronRight size={18} /></span>
          </Link>

          {modules.anga && (
          <Link href="/dashboard/anga" className="svc-card svc-card-active">
            <div className="svc-card-header">
              <div className="svc-icon-wrap svc-icon-green"><Plane size={22} /></div>
              <span className="svc-active-badge">Active</span>
            </div>
            <h3 className="svc-card-title">ANGA PartsOS &amp; AOG</h3>
            <p className="svc-card-desc">
              Aviation spares catalogue, 24/7 AOG SLA clocks, landed-cost quoting, AVL vendors and serialised stock.
            </p>
            <span className="svc-card-arrow"><ChevronRight size={18} /></span>
          </Link>
          )}

          {modules.insurance && (
          <Link href="/dashboard/insurance" className="svc-card svc-card-active">
            <div className="svc-card-header">
              <div className="svc-icon-wrap svc-icon-purple"><Shield size={22} /></div>
              <span className="svc-active-badge">Active</span>
            </div>
            <h3 className="svc-card-title">Insurance Services</h3>
            <p className="svc-card-desc">
              Motor policy registry, renewal alerts, accident claim adjudication and insurer repair settlements.
            </p>
            <span className="svc-card-arrow"><ChevronRight size={18} /></span>
          </Link>
          )}

          {modules.marketplace && (
          <Link href="/dashboard/store" className="svc-card svc-card-active">
            <div className="svc-card-header">
              <div className="svc-icon-wrap svc-icon-amber"><ShoppingBag size={22} /></div>
              <span className="svc-active-badge">Active</span>
            </div>
            <h3 className="svc-card-title">Spares Store &amp; Parts</h3>
            <p className="svc-card-desc">
              Workshop parts stock, low-stock reorder alerts, OEM catalogue orders and customer fulfilment.
            </p>
            <span className="svc-card-arrow"><ChevronRight size={18} /></span>
          </Link>
          )}
        </div>

        {/* ── Buildora-style Plan & Workspace Utilisation Banner ──────── */}
        <div className="svc-sub-banner">
          <div className="svc-sub-banner-top">
            <div className="svc-sub-banner-main">
              <div className="svc-sub-banner-title">{planName} plan</div>
              <div className="svc-sub-banner-desc">
                Gereji is synced with your Hudumika workspace ({company?.name ?? "Workspace"}) — customers, vehicles, job cards and FinOps invoicing share one ledger.
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <Link href="/dashboard/billing" className="g-btn g-btn-outline">Usage Details</Link>
              <a href={`${hudumikaUrl}/workspace/billing`} className="g-btn g-btn-primary">Manage in Hudumika</a>
            </div>
          </div>
          {ov && (() => {
            const active = Math.max(1, ov.stats.activeJobs)
            const pct = (n: number) => Math.min(100, Math.round((n / active) * 100))
            return (
          <div className="bld-usage-grid">
            <div className="bld-usage-item">
              <div className="bld-usage-top"><span>In the workshop now</span><strong>{ov.stats.vehiclesInBay} of {ov.stats.activeJobs} active jobs</strong></div>
              <div className="bld-usage-track"><div className="bld-usage-fill" style={{ width: `${pct(ov.stats.vehiclesInBay)}%` }} /></div>
            </div>
            <div className="bld-usage-item">
              <div className="bld-usage-top"><span>Overdue job cards</span><strong>{ov.stats.overdueJobs}</strong></div>
              <div className="bld-usage-track"><div className="bld-usage-fill" style={{ width: `${pct(ov.stats.overdueJobs)}%` }} /></div>
            </div>
            <div className="bld-usage-item">
              <div className="bld-usage-top"><span>Completed today</span><strong>{ov.stats.completedToday}</strong></div>
              <div className="bld-usage-track"><div className="bld-usage-fill" style={{ width: `${pct(ov.stats.completedToday)}%` }} /></div>
            </div>
          </div>
            )
          })()}
        </div>

        {/* ── Support ─────────────────────────────────────────────────── */}
        <div className="svc-help-card">
          <div className="svc-help-icon-wrap">
            <MessageSquare size={26} />
          </div>
          <div className="svc-help-body">
            <div className="svc-help-title">Need help configuring bays, ANGA or FinOps billing?</div>
            <div className="svc-help-desc">
              Open a support ticket or reach out to our Hudumika onboarding engineers for workshop setup and data migration.
            </div>
          </div>
          <a href={`${hudumikaUrl}/support-ticket`} className="g-btn g-btn-outline">Open a support ticket</a>
        </div>

      </main>
    </div>
  )
}
