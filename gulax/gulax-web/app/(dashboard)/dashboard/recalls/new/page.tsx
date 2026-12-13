import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listStockItems, listBatches } from "@/lib/data/recalls"
import { OpenRecallForm } from "./open-recall-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Open a recall",
  description: "Open a recall workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function NewRecallPage({ searchParams }: { searchParams: Promise<{ item?: string; q?: string }> }) {
  const { item, q } = await searchParams
  const items = await listStockItems(q)
  const chosen = item && /^[0-9a-f-]{36}$/i.test(item) ? items.find(i => i.id === item) ?? null : null
  const batches = chosen ? await listBatches(chosen.id) : []
  return (
    <>
      <Header title="Open a recall" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/recalls" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Recalls</Link>
          <h2 className="jc-page-title">Open a <span className="jc-page-title-accent">recall</span></h2>
        </div></div></div>
        <form className="g-card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", padding: 16, marginBottom: 16 }}>
          <label className="g-form-group" style={{ margin: 0, flex: "1 1 220px" }}><span className="g-label">Find the part</span><input name="q" defaultValue={q ?? ""} placeholder="Name or part number" className="g-input" /></label>
          <button className="g-btn g-btn-outline">Search</button>
        </form>
        {!chosen ? (
          <div className="g-card g-table-wrap" style={{ padding: 0 }}>
            {items.length === 0 ? <div className="g-empty"><div className="g-empty-title">No parts found</div></div> : (
              <table className="g-table"><thead><tr><th>Part</th><th>Part no.</th><th style={{ textAlign: "right" }}>On hand</th><th /></tr></thead>
                <tbody>{items.map(i => (
                  <tr key={i.id}><td>{i.name}</td><td className="g-mono g-td-sm">{i.sku}</td><td style={{ textAlign: "right" }}>{i.on_hand}</td>
                    <td><Link className="g-btn g-btn-outline g-btn-sm" href={`/dashboard/recalls/new?item=${i.id}${q ? `&q=${encodeURIComponent(q)}` : ""}`}>Choose</Link></td></tr>))}</tbody>
              </table>)}
          </div>
        ) : <OpenRecallForm item={{ id: chosen.id, name: chosen.name, sku: chosen.sku }} batches={batches.map(b => ({ batch_no: b.batch_no, held: !!b.hold, onHand: b.locations.reduce((s, l) => s + l.qty, 0), provenance: b.provenance.label }))} />}
      </main>
    </>
  )
}
