import Link from "next/link"
import { Plus } from "lucide-react"
import { Header } from "@/components/layout/header"
import { listWarrantyClaims, WARRANTY_STATUS } from "@/lib/data/warranty"
import { listVehicles } from "@/lib/data/vehicles"
import { workspaceIndustries } from "@/lib/data/industry"
import { unitWords } from "@/lib/units"
import { IndustryTag } from "@/components/industry/industry-select"
import { formatCurrency } from "@/lib/utils"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Warranty claims",
  description: "Warranty claims workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})
const d = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })

export default async function WarrantyPage() {
  // Claims cover the whole business: the industry selector does not apply here.
  const industries = await workspaceIndustries()
  const [claims, vehicles] = await Promise.all([listWarrantyClaims(undefined), listVehicles({})])
  const words = unitWords(null, industries)
  const industryOf = new Map(vehicles.map(v => [v.id, v.industry]))
  const plate = new Map(vehicles.map(v => [v.id, `${v.plate}${v.make ? ` · ${v.make} ${v.model}` : ""}`]))
  const open = claims.filter(c => !["settled", "rejected"].includes(c.status))
  const recovered = claims.reduce((s, c) => s + Number(c.recovered_amount ?? 0), 0)
  return (
    <>
      <Header title="Warranty" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div><h2 className="jc-page-title">Warranty <span className="jc-page-title-accent">claims</span></h2>
            <p className="jc-page-sub">Claims against suppliers and manufacturers. A claim is closed by recording what was actually recovered, which posts to the books.</p></div>
          <div className="jc-page-actions"><Link href="/dashboard/warranty/new" className="g-btn g-btn-primary"><Plus size={15} /> New claim</Link></div>
        </div></div>
        <div className="g-stats-grid" style={{ marginBottom: 16 }}>
          <div className="g-stat"><div className="g-stat-label">Open claims</div><div className="g-stat-value">{open.length}</div></div>
          <div className="g-stat"><div className="g-stat-label">Recovered so far</div><div className="g-stat-value">{formatCurrency(recovered, claims[0]?.currency ?? "TZS")}</div></div>
        </div>
        {claims.length === 0 ? <div className="g-card g-empty"><div className="g-empty-title">No claims yet</div><p className="g-empty-desc">Raise one when a part or repair fails under warranty.</p></div> : (
          <div className="g-card g-table-wrap" style={{ padding: 0 }}>
            <table className="g-table">
              <thead><tr><th>No.</th><th>{words.One}</th><th>What failed</th><th>Supplier</th><th style={{ textAlign: "right" }}>Claimed</th><th style={{ textAlign: "right" }}>Approved</th><th style={{ textAlign: "right" }}>Recovered</th><th>Status</th></tr></thead>
              <tbody>{claims.map(c => (
                <tr key={c.id}>
                  <td className="g-mono"><Link href={`/dashboard/warranty/${c.id}`}>{c.claim_number}</Link><div className="g-td-sm">{d(c.created_at)}</div></td>
                  <td className="g-td-sm">{plate.get(c.vehicle_id) ?? "—"} <IndustryTag industry={industryOf.get(c.vehicle_id)} always /></td>
                  <td>{c.description}</td>
                  <td className="g-td-sm">{c.supplier_name ?? "—"}</td>
                  <td style={{ textAlign: "right" }}>{formatCurrency(Number(c.claimed_amount), c.currency)}</td>
                  <td style={{ textAlign: "right" }}>{c.approved_amount != null ? formatCurrency(Number(c.approved_amount), c.currency) : "—"}</td>
                  <td style={{ textAlign: "right" }}>{c.recovered_amount != null ? formatCurrency(Number(c.recovered_amount), c.currency) : "—"}</td>
                  <td><span className={`g-badge ${WARRANTY_STATUS[c.status][1]}`}>{WARRANTY_STATUS[c.status][0]}</span></td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </main>
    </>
  )
}
