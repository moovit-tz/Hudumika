import { auth } from "@/lib/auth"
import { cookies } from "next/headers"
import { isLang, translate, type Lang } from "@/lib/i18n-dict"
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
  Banknote,
  ChevronRight,
  Star,
  Car,
  ClipboardList,
  Receipt,
  TrendingUp,
} from "lucide-react"

export default async function DashboardPage() {
  const session = await auth()
  const currency = await getCurrency()
  const cookieStore = await cookies()
  const rawLang = cookieStore.get("gereji-lang")?.value
  const lang: Lang = isLang(rawLang) ? rawLang : "en"
  const t = (k: string) => translate(lang, k)

  // Time-of-day greeting (EAT = UTC+3)
  const hour = (new Date().getUTCHours() + 3) % 24
  const timeGreeting = hour < 12 ? t("home.morning") : hour < 17 ? t("home.afternoon") : t("home.evening")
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
    { label: t("home.kpi.activeJobs"), value: ov ? String(ov.stats.activeJobs) : dash, sub: ov ? `${ov.stats.vehiclesInBay} in the workshop · ${ov.stats.pendingJobs} waiting` : "Couldn't load", Icon: ClipboardList },
    { label: t("home.kpi.vehicles"), value: ov ? String(ov.stats.totalVehicles) : dash, sub: ov ? `${ov.stats.totalCustomers} ${t("nav.customers").toLowerCase()}` : "Couldn't load", Icon: Car },
    { label: t("home.kpi.received30"), value: revenue30 == null ? dash : formatCurrency(revenue30, currency), sub: "FinOps", Icon: TrendingUp },
    { label: t("home.kpi.openInvoices"), value: openBalance == null ? dash : formatCurrency(openBalance, currency), sub: open ? `${open.length} · FinOps` : "Couldn't load", Icon: Receipt },
  ]

  return (
    <div className="svc-home">
      <main className="svc-home-content">

        {/* ── Compact Welcome + Quick Actions Strip ─────────────────── */}
        <div className="svc-welcome svc-welcome-row">
          <div>
            <div className="svc-welcome-status">
              <span>{t("home.ops")}</span>
              <span className="svc-welcome-dot" />
              <span>{t("home.connected")}</span>
              <span aria-hidden>·</span>
              <span>{new Date().toLocaleDateString("en-TZ", { weekday: "long", day: "numeric", month: "long" })}</span>
            </div>
            <h1 className="svc-welcome-heading">
              {timeGreeting}, <span className="svc-welcome-name">{firstName}</span>.
            </h1>
            <p className="svc-welcome-sub">
              {company?.name ?? "Your garage"} &middot; {planName} {t("home.plan")} &middot; {currency}
            </p>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <Link href="/dashboard/billing" className="g-btn g-btn-outline">
              {t("home.billingUsage")}
            </Link>
            <Link href="/dashboard/gms" className="g-btn g-btn-primary">
              <Star size={14} /> {t("home.openGms")}
            </Link>
          </div>
        </div>

        {/* ── KPI Summary Strip ─────────────────────────────────────── */}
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

        {/* ── 4 Active Service Cards ──────────────────────────────────── */}
        <div className="svc-grid">
          <Link href="/dashboard/gms" className="svc-card svc-card-active">
            <div className="svc-card-header">
              <div className="svc-icon-wrap svc-icon-blue"><Wrench size={22} /></div>
              <span className="svc-active-badge">{t("home.mod.active")}</span>
            </div>
            <h3 className="svc-card-title">{t("home.mod.gmsTitle")}</h3>
            <p className="svc-card-desc">{t("home.mod.gmsDesc")}</p>
            <span className="svc-card-arrow"><ChevronRight size={18} /></span>
          </Link>

          {modules.marketplace && (
          <Link href="/dashboard/store" className="svc-card svc-card-active">
            <div className="svc-card-header">
              <div className="svc-icon-wrap svc-icon-amber"><ShoppingBag size={22} /></div>
              <span className="svc-active-badge">{t("home.mod.active")}</span>
            </div>
            <h3 className="svc-card-title">{t("home.mod.storeTitle")}</h3>
            <p className="svc-card-desc">{t("home.mod.storeDesc")}</p>
            <span className="svc-card-arrow"><ChevronRight size={18} /></span>
          </Link>
          )}

          {modules.insurance && (
          <Link href="/dashboard/insurance" className="svc-card svc-card-active">
            <div className="svc-card-header">
              <div className="svc-icon-wrap svc-icon-purple"><Shield size={22} /></div>
              <span className="svc-active-badge">{t("home.mod.active")}</span>
            </div>
            <h3 className="svc-card-title">{t("home.mod.insTitle")}</h3>
            <p className="svc-card-desc">{t("home.mod.insDesc")}</p>
            <span className="svc-card-arrow"><ChevronRight size={18} /></span>
          </Link>
          )}

          {modules.finance && (
          <Link href="/dashboard/store/finance" className="svc-card svc-card-active">
            <div className="svc-card-header">
              <div className="svc-icon-wrap svc-icon-green"><Banknote size={22} /></div>
              <span className="svc-active-badge">{t("home.mod.active")}</span>
            </div>
            <h3 className="svc-card-title">{t("home.mod.finTitle")}</h3>
            <p className="svc-card-desc">{t("home.mod.finDesc")}</p>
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

      </main>
    </div>
  )
}
