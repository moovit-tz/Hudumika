import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { getComponentHistory } from "@/lib/data/specialist"
import { HudumikaError } from "@/lib/hudumika/client"
import { getCurrency } from "@/lib/get-currency"
import { formatCurrency } from "@/lib/utils"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Component service history",
  description: "Component service history tracking canonical asset identity, meters, components, and trust history.",
  index: false,
})
const CHARGE: Record<string, string> = { customer: "Customer", warranty: "Warranty", goodwill: "Goodwill", internal: "Internal" }

export default async function ComponentHistoryPage({ params }: { params: Promise<{ id: string; cid: string }> }) {
  const { id, cid } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}$/i.test(cid)) notFound()
  const [h, currency] = await Promise.all([getComponentHistory(id, cid).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e }), getCurrency()])
  if (!h) notFound()
  const money = (n: number) => formatCurrency(n, currency)
  return (
    <>
      <Header title={h.component.component_name} />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href={`/dashboard/assets/${id}`} className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Service record</Link>
          <h2 className="jc-page-title">{h.component.component_name}</h2>
          <p className="jc-page-sub"><span className="g-mono">{h.component.position_code}</span> · S/N <span className="g-mono">{h.component.serial_number}</span> · {h.component.hours_since_new.toLocaleString("en-GB")} h since new</p>
        </div></div></div>
        <div className="g-stats-grid" style={{ marginBottom: 16 }}>
          <div className="g-stat"><div className="g-stat-label">Jobs on it</div><div className="g-stat-value">{h.totals.lines}</div></div>
          <div className="g-stat"><div className="g-stat-label">Charged to the customer</div><div className="g-stat-value">{money(h.totals.charged_to_customer)}</div></div>
          <div className="g-stat"><div className="g-stat-label">Warranty / goodwill</div><div className="g-stat-value">{money(h.totals.not_charged)}</div></div>
        </div>
        {h.lines.length === 0 ? <div className="g-card g-empty"><div className="g-empty-title">No work recorded on this component yet</div><p className="g-empty-desc">When adding a work item on a job card, choose this component.</p></div> : (
          <div className="g-card g-table-wrap" style={{ padding: 0 }}>
            <table className="g-table">
              <thead><tr><th>Date</th><th>Work</th><th>Job card</th><th>Paid by</th><th style={{ textAlign: "right" }}>Amount</th></tr></thead>
              <tbody>{h.lines.map(l => (
                <tr key={l.id}><td className="g-td-sm">{new Date(l.work_date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</td><td>{l.description}</td>
                  <td><Link href={`/dashboard/jobcards/${l.job_card_id}`} className="g-mono">{l.job_reference}</Link></td><td className="g-td-sm">{CHARGE[l.charge_to] ?? l.charge_to}</td>
                  <td style={{ textAlign: "right" }}>{money(l.quantity * l.rate)}</td></tr>))}</tbody>
            </table>
          </div>)}
        <p className="g-td-sm" style={{ marginTop: 10 }}>{h.note}</p>
      </main>
    </>
  )
}
