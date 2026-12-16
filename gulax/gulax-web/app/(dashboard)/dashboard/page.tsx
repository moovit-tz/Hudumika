import { visibleAreas, workspaceHref } from "@/lib/workspaces"
import { auth } from "@/lib/auth"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { businessHome } from "@/lib/business"
import { hudumika } from "@/lib/hudumika/client"
import { isLang, translate, type Lang } from "@/lib/i18n-dict"
import { getWorkspace } from "@/lib/data/workspace"
import { getOverview } from "@/lib/data/overview"
import { workspaceIndustries } from "@/lib/data/industry"
import { unitWords } from "@/lib/units"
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
  Settings,
  Car,
  ClipboardList,
  Receipt,
  TrendingUp,
  Users,
} from "lucide-react"
import { buildPageMetadata } from "@/lib/seo"
import "./home.css"

export const metadata = buildPageMetadata({
  title: "Overview",
  description: "Gulax workshop, fleet, store, yard, cover, and capital operations overview.",
  index: false,
})

export default async function DashboardPage() {
  const session = await auth()
  const currency = await getCurrency()
  const cookieStore = await cookies()
  const rawLang = (cookieStore.get("gulax-lang") ?? cookieStore.get("gereji-lang"))?.value
  const lang: Lang = isLang(rawLang) ? rawLang : "en"
  const t = (k: string) => translate(lang, k)

  // Time-of-day greeting (EAT = UTC+3)
  const hour = (new Date().getUTCHours() + 3) % 24
  const timeGreeting = hour < 12 ? t("home.morning") : hour < 17 ? t("home.afternoon") : t("home.evening")
  const firstName = session!.user.name?.split(" ")[0] ?? "there"

  const ws = await getWorkspace()
  const company = ws.company
  const business = ws.business.type
  // Lenders and insurers have one desk, so it is their home.
  if (businessHome(business) !== "/dashboard" && session!.user.role !== "super_admin") redirect(businessHome(business))
  const garage = business === "garage"
  const planName = company?.plan
    ? company.plan.replace(/-tzs$/, "").replace(/^./, (ch) => ch.toUpperCase())
    : "Enterprise"

  // Every figure below is read from Hudumika; a module that fails to load shows "—", never a made-up number.
  const [ov, invoices, settings, orders] = await Promise.all([
    getOverview(30).catch(() => null),
    listInvoices().catch(() => null),
    getSettings().catch(() => null),
    garage ? null : hudumika.get<{ pagination: { total: number } }>("/v1/gulax/marketplace/orders?side=seller&status=placed&page_size=1").catch(() => null),
  ])
  const modules = { ...(settings?.modules ?? { marketplace: true, insurance: true, finance: true, anga: true }), business }
  const role = session?.user?.role ?? "mechanic"
  const areas = visibleAreas(modules, role)
  const cards = {
    gms: { Icon: Wrench, description: "home.mod.gmsDesc" },
    marketplace: { Icon: ShoppingBag, description: "home.mod.storeDesc" },
    finance: { Icon: Banknote, description: "home.mod.finDesc" },
    insurance: { Icon: Shield, description: "home.mod.insDesc" },
    admin: { Icon: Settings, description: "home.mod.adminDesc" },
  }
  const revenue30 = ov ? ov.chartData.reduce((sum, d) => sum + d.revenue, 0) : null
  const open = invoices?.filter(i => OPEN_INVOICE_STATUSES.includes(i.status)) ?? null
  const openBalance = open ? open.reduce((sum, i) => sum + i.balance, 0) : null
  const dash = "—"

  const trades = await workspaceIndustries()
  const onlyVehicles = unitWords(null, trades).many === "vehicles"

  const kpis = [
    ...(garage ? [
    { label: t("home.kpi.activeJobs"), value: ov ? String(ov.stats.activeJobs) : dash, sub: ov ? `${ov.stats.vehiclesInBay} in the workshop · ${ov.stats.pendingJobs} waiting` : "Couldn't load", Icon: ClipboardList },
    { label: t(onlyVehicles ? "home.kpi.vehicles" : "home.kpi.units"), value: ov ? String(ov.stats.totalVehicles) : dash, sub: ov ? `${ov.stats.totalCustomers} ${t("nav.customers").toLowerCase()}` : "Couldn't load", Icon: Car },
    ] : [
      { label: t("home.kpi.newOrders"), value: orders ? String(orders.pagination.total) : dash, sub: orders ? t("home.kpi.newOrdersSub") : "Couldn't load", Icon: ShoppingBag },
      { label: t("nav.customers"), value: ov ? String(ov.stats.totalCustomers) : dash, sub: ov ? "Hudumika" : "Couldn't load", Icon: Users },
    ]),
    { label: t("home.kpi.received30"), value: revenue30 == null ? dash : formatCurrency(revenue30, currency), sub: "FinOps", Icon: TrendingUp },
    { label: t("home.kpi.openInvoices"), value: openBalance == null ? dash : formatCurrency(openBalance, currency), sub: open ? `${open.length} · FinOps` : "Couldn't load", Icon: Receipt },
  ]

  return (
    <div className="svc-home hm">
      <main className="hm-in">
        <div className="hm-hello">
          <div>
            <h1>{timeGreeting}, {firstName}</h1>
            <p>{company?.name ?? "Your workspace"} &middot; {planName} {t("home.plan")} &middot; {new Date().toLocaleDateString("en-TZ", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Dar_es_Salaam" })}</p>
          </div>
        </div>

        <div className="hm-kpis">
          {kpis.map(k => (
            <div className="hm-kpi" key={k.label}><span>{k.label}<k.Icon size={15} aria-hidden="true" /></span><strong>{k.value}</strong><small>{k.sub}</small></div>
          ))}
        </div>

        <nav className="hm-areas" aria-label={t("home.areas")}>
          {areas.map(id => {
            const { Icon, description } = cards[id]
            return (
              <Link key={id} href={workspaceHref(id, role, business)} className="hm-card">
                <h2><Icon size={19} aria-hidden="true" />{t(`ws.${id}`)}</h2>
                <p>{t(description)}</p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/work-areas/${id}.webp`} width={400} height={300} alt="" decoding="async" />
              </Link>
            )
          })}
        </nav>
      </main>
    </div>
  )
}
