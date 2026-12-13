import Link from "next/link"
import { Plus } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listRecalls } from "@/lib/data/recalls"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Recalls",
  description: "Recalls workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})
const d = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })

export default async function RecallsPage() {
  const recalls = await listRecalls()
  return (
    <>
      <Header title="Recalls" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div><h2 className="jc-page-title">Part <span className="jc-page-title-accent">recalls</span></h2>
            <p className="jc-page-sub">Opening a recall stops the batch being sold or fitted anywhere, then traces every unit: on shelves, in transit, sold, fitted, returned.</p></div>
          <div className="jc-page-actions"><Link href="/dashboard/recalls/new" className="g-btn g-btn-primary"><Plus size={15} /> Open a recall</Link></div>
        </div></div>
        {recalls.length === 0 ? <div className="g-card g-empty"><div className="g-empty-title">No recalls</div><p className="g-empty-desc">Open one when a manufacturer or supplier recalls a batch.</p></div> : (
          <div className="g-card g-table-wrap" style={{ padding: 0 }}>
            <table className="g-table">
              <thead><tr><th>No.</th><th>Part</th><th>Batches</th><th>From</th><th>Reason</th><th>Opened</th><th>Status</th></tr></thead>
              <tbody>{recalls.map(r => (
                <tr key={r.id}>
                  <td className="g-mono"><Link href={`/dashboard/recalls/${r.id}`}>{r.recall_number}</Link></td>
                  <td>{r.item_name}<div className="g-td-sm g-mono">{r.sku}</div></td>
                  <td className="g-mono g-td-sm">{r.batch_nos.join(", ")}</td>
                  <td className="g-td-sm">{r.issuer}{r.issuer_reference ? ` · ${r.issuer_reference}` : ""}</td>
                  <td>{r.reason}<div className="g-td-sm">{r.severity}</div></td>
                  <td className="g-td-sm">{d(r.opened_at)}</td>
                  <td><span className={`g-badge ${r.status === "open" ? "g-badge-red" : "g-badge-gray"}`}>{r.status === "open" ? "Open" : "Closed"}</span></td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </main>
    </>
  )
}
