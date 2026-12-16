import Link from "next/link"
import { ArrowUpRight, CalendarCheck, Coins, FileText, Lock, Megaphone, Receipt, Wallet } from "lucide-react"
import "@/components/market/desk.css"
import "./business-apps.css"
import { Header } from "@/components/layout/header"
import { hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"
import { hudumika } from "@/lib/hudumika/client"
import { requirePermission } from "@/lib/require-permission"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({ title: "Payroll, expenses and campaigns", description: "Open the Hudumika apps that run your team, money and campaigns.", index: false })

type Closed = "not_in_package" | "no_seat" | "maintenance" | "role" | null
type App = { key: string; path: string; closed: Closed; figure: { value: number; unit: "money" | "count"; label: string } | null }

const APPS: Record<string, { name: string; does: string; Icon: typeof Wallet }> = {
  payroll:    { name: "Payroll",        does: "Salaries, PAYE, pension and payslips",      Icon: Wallet },
  leave:      { name: "Time off",       does: "Leave requests and balances",               Icon: CalendarCheck },
  expenses:   { name: "Expenses",       does: "Rent, electricity, tools and other costs",  Icon: Receipt },
  bills:      { name: "Supplier bills", does: "What you owe, with marketplace orders",     Icon: FileText },
  petty_cash: { name: "Petty cash",     does: "Small daily spending and who asked for it", Icon: Coins },
  campaigns:  { name: "Sales campaigns", does: "SMS and email offers to your customers",   Icon: Megaphone },
}
const WHY: Record<Exclude<Closed, null>, string> = {
  not_in_package: "Not in your package", no_seat: "You have no seat for this app", maintenance: "Closed for maintenance", role: "For other roles in your team",
}
const show = (f: NonNullable<App["figure"]>) => (f.unit === "money" ? `TSh ${Math.round(f.value).toLocaleString("en-US")}` : f.value.toLocaleString("en-US"))

export default async function BusinessAppsPage() {
  await requirePermission("view:team")
  const base = hudumikaWebUrl()
  const data = await hudumika.get<{ apps: App[] }>("/v1/gulax/business-apps").catch(() => null)

  return (
    <>
      <Header title="Payroll, expenses and campaigns" />
      <main className="g-main isx-main">
        <section className="g-card isx"><div className="bza">
          {!data ? <div role="alert" className="afm-err">These apps can&apos;t be reached right now. Try again in a moment.</div> : (
            <div className="bza-grid">
              {data.apps.filter(a => APPS[a.key]).map(a => {
                const { name, does, Icon } = APPS[a.key]
                const top = <span className="bza-top"><span className="bza-ic"><Icon size={19} /></span><span className="bza-name"><strong>{name}</strong><span>{does}</span></span></span>
                if (a.closed || !base) {
                  return (
                    <div key={a.key} className="bza-tile is-closed">
                      {top}
                      <span className="bza-foot"><span className="bza-why"><Lock size={14} /> {a.closed ? WHY[a.closed] : "Not connected"}</span>
                        {a.closed === "not_in_package" && <Link href="/dashboard/settings/integrations" className="g-btn g-btn-outline g-btn-sm">See packages</Link>}</span>
                    </div>
                  )
                }
                return (
                  <a key={a.key} href={`${base}${a.path}`} target="_blank" rel="noreferrer" className="bza-tile" aria-label={`Open ${name} in a new tab`}>
                    {top}
                    {a.figure && <span className="bza-foot"><span className="bza-fig"><b>{show(a.figure)}</b><span>{a.figure.label}</span></span><ArrowUpRight size={18} className="bza-go" /></span>}
                  </a>
                )
              })}
            </div>
          )}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/work-areas/admin.webp" width={480} height={400} alt="" className="bza-art" decoding="async" />
        </div></section>
      </main>
    </>
  )
}
