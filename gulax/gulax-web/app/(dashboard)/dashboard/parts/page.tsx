import Link from "next/link"
import { Header } from "@/components/layout/header"
import { Package, Plus, AlertTriangle } from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import { listParts } from "@/lib/data/parts"
import { activeIndustry } from "@/lib/data/industry"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Parts Inventory",
  description: "Parts Inventory workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function PartsPage({ searchParams }: { searchParams: Promise<{ q?: string; low?: string }> }) {
  const { q, low } = await searchParams
  const currency = await getCurrency()
  let rows: Awaited<ReturnType<typeof listParts>> = []
  let loadError: string | null = null
  try { rows = await listParts({ search: q, lowStock: low === "1", industry: await activeIndustry() }) } catch (e) { loadError = e instanceof Error ? e.message : "Couldn't load parts" }
  const lowStock = rows.filter(p => p.trackInventory && p.minStock > 0 && p.quantity <= p.minStock)

  return (
    <>
      <Header title="Parts Inventory" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <div>
              <h2 className="jc-page-title">Parts <span className="jc-page-title-accent">Inventory</span></h2>
              <p className="jc-page-sub">{rows.length} parts{lowStock.length > 0 ? ` · ${lowStock.length} low on stock` : ""}</p>
            </div>
            <div className="jc-page-actions">
              <form action="/dashboard/parts" style={{ display: "flex", gap: 10 }}>
                <input className="g-input" name="q" defaultValue={q ?? ""} placeholder="Search name, part number, brand" aria-label="Search parts" style={{ minWidth: 240 }} />
              </form>
              <Link href={low === "1" ? "/dashboard/parts" : "/dashboard/parts?low=1"} className="g-btn g-btn-outline">{low === "1" ? "All parts" : "Low stock only"}</Link>
              <Link href="/dashboard/parts/new" className="g-btn g-btn-primary"><Plus size={15} /> Add part</Link>
            </div>
          </div>
        </div>

        {loadError && <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)", marginBottom: 16 }}>{loadError}</div>}
        {lowStock.length > 0 && low !== "1" && (
          <div className="g-low-stock-banner" style={{ marginBottom: 16 }}>
            <AlertTriangle size={16} className="g-low-stock-icon" /> <strong>{lowStock.length} parts</strong>&nbsp;are at or below their minimum stock level.
          </div>
        )}

        <div className="g-card" style={{ padding: 0 }}>
          {rows.length === 0 ? (
            <div className="g-empty">
              <span className="g-empty-icon"><Package size={22} /></span>
              <div className="g-empty-title">{q ? `No parts match “${q}”` : "No parts yet"}</div>
              <p className="g-empty-desc">Parts you add here are Hudumika catalogue items with real stock. Receive goods to put them on the shelf.</p>
              <Link href="/dashboard/parts/new" className="g-btn g-btn-primary">Add a part</Link>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th>Part</th><th>Part number</th><th>Brand</th><th>In stock</th><th>Minimum</th><th>Buy</th><th>Sell</th><th>Store</th></tr></thead>
                <tbody>
                  {rows.map(p => {
                    const isLow = p.trackInventory && p.minStock > 0 && p.quantity <= p.minStock
                    return (
                      <tr key={p.id}>
                        <td><Link href={`/dashboard/parts/${encodeURIComponent(p.id)}`} className="g-link">{p.name}</Link>{isLow && <span className="g-badge g-badge-orange" style={{ marginLeft: 8 }}>Low</span>}</td>
                        <td className="g-mono g-td-muted">{p.sku ?? "—"}</td>
                        <td>{p.brand ?? "—"}</td>
                        <td style={{ fontWeight: 700, color: isLow ? "var(--st-red)" : "inherit" }}>{p.quantity} {p.unit}</td>
                        <td className="g-td-muted">{p.minStock || "—"}</td>
                        <td>{formatCurrency(p.buyPrice, currency)}</td>
                        <td style={{ fontWeight: 700 }}>{formatCurrency(p.sellPrice, currency)}</td>
                        <td>{p.inStore ? <span className="g-badge g-badge-green">Listed</span> : <span className="g-badge g-badge-gray">Workshop only</span>}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  )
}
