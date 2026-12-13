import Link from "next/link"
import { Plus, Landmark, Inbox } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listApplications, APP_STATUS, STAGE_LABEL, type AppRow } from "@/lib/data/finance-market"
import { formatCurrency } from "@/lib/utils"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Finance marketplace",
  description: "Finance marketplace workspace for Gulax Capital asset financing, schedules, and payoffs.",
  index: false,
})

const WAITING: Record<string, string> = { dealer: "You (dealer)", lender: "Lender", customer: "Customer" }

function Rows({ rows, viewer }: { rows: AppRow[]; viewer: "dealer" | "lender" }) {
  return (
    <div className="g-table-wrap"><table className="g-table">
      <thead><tr><th>Application</th><th>{viewer === "dealer" ? "Customer" : "Applicant"}</th><th>Vehicle</th><th style={{ textAlign: "right" }}>To finance</th><th>Status</th><th>Waiting on</th></tr></thead>
      <tbody>{rows.map(a => (
        <tr key={a.id}>
          <td><Link href={`/dashboard/store/finance/market/${a.id}`} className="g-mono">{a.application_number}</Link></td>
          <td>{a.applicant_name}</td>
          <td className="g-td-sm">{a.vehicle_description}</td>
          <td style={{ textAlign: "right" }} className="g-mono">{formatCurrency(a.requested_amount, a.currency)}</td>
          <td><span className={`g-badge ${APP_STATUS[a.status]?.[1] ?? "g-badge-gray"}`}>{APP_STATUS[a.status]?.[0] ?? a.status}</span>
            {a.agreement_stage && <div className="g-td-sm">{STAGE_LABEL[a.agreement_stage] ?? a.agreement_stage}</div>}
            {a.open_offers > 0 && !a.agreement_stage && <div className="g-td-sm">{a.open_offers} open offer{a.open_offers > 1 ? "s" : ""}</div>}</td>
          <td className="g-td-sm">{a.next_actor ? (viewer === "lender" && a.next_actor === "lender" ? "You (lender)" : WAITING[a.next_actor] ?? a.next_actor) : "—"}</td>
        </tr>))}</tbody>
    </table></div>
  )
}

export default async function FinanceMarketPage() {
  const apps = await listApplications()
  const mine = apps.filter(a => a.mine), incoming = apps.filter(a => !a.mine)
  return (
    <>
      <Header title="Finance marketplace" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <h2 className="jc-page-title">Finance <span className="jc-page-title-accent">marketplace</span></h2>
            <p className="jc-page-sub">Send a customer&apos;s vehicle purchase to verified lenders, with the customer&apos;s consent; compare their offers; the chosen lender pays out from its own books.</p>
          </div>
          <div className="jc-page-actions">
            <Link href="/dashboard/store/finance/market/lender" className="g-btn g-btn-outline"><Landmark size={15} /> Lending set-up</Link>
            <Link href="/dashboard/store/finance/market/new" className="g-btn g-btn-primary"><Plus size={15} /> New application</Link>
          </div>
        </div></div>

        <section className="g-card" aria-labelledby="fm-mine" style={{ marginBottom: 16 }}>
          <div className="g-card-header"><h2 id="fm-mine">Applications you originated</h2></div>
          {mine.length === 0
            ? <div className="g-empty"><span className="g-empty-icon"><Plus size={20} /></span><div className="g-empty-title">None yet</div>
                <p className="g-empty-desc">Start one when a customer wants to buy a vehicle on finance. Only lenders that have authorised your workspace can receive it.</p></div>
            : <Rows rows={mine} viewer="dealer" />}
        </section>

        {incoming.length > 0 && (
          <section className="g-card" aria-labelledby="fm-in">
            <div className="g-card-header"><h2 id="fm-in"><Inbox size={16} style={{ verticalAlign: "-3px" }} /> Sent to you as lender</h2></div>
            <Rows rows={incoming} viewer="lender" />
          </section>
        )}
      </main>
    </>
  )
}
