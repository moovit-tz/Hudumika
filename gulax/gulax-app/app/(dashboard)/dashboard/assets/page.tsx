import Link from "next/link"
import { Plus, Shield, Search } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { listAssets, ASSET_CLASSES, METER_LABEL } from "@/lib/data/assets"
import { isAssetManager } from "./roles"

export const metadata = { title: "Fleet & Equipment" }

const STATUS: Record<string, [string, string]> = { active: ["Active", "g-badge-green"], off_road: ["Off road", "g-badge-yellow"], disposed: ["Disposed", "g-badge-gray"] }

export default async function AssetsPage({ searchParams }: { searchParams: Promise<{ q?: string; class?: string; status?: string }> }) {
  const sp = await searchParams
  const session = await auth()
  const manager = isAssetManager(session?.user.role)
  const assets = await listAssets({ q: sp.q || undefined, asset_class: sp.class || undefined, status: sp.status || undefined })
  const classLabel = Object.fromEntries(ASSET_CLASSES)
  const filtered = !!(sp.q || sp.class || sp.status)

  return (
    <>
      <Header title="Fleet & Equipment" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <h1 className="jc-page-title">Fleet &amp; <span className="jc-page-title-accent">Equipment</span></h1>
            <p className="jc-page-sub">Everything your business looks after, from vehicles to generators, boats and aircraft. Each has a service record for life: who holds it, plates, meter, fitted parts, fuel and what it has cost.</p>
          </div>
          <div className="jc-page-actions">
            <Link href="/dashboard/reports/tco" className="g-btn g-btn-outline">Running costs</Link>
            {manager && <Link href="/dashboard/assets/new" className="g-btn g-btn-primary"><Plus size={15} /> Add equipment</Link>}
          </div>
        </div></div>

        <form className="g-card" action="/dashboard/assets" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end", marginBottom: 16 }}>
          <div className="g-form-group" style={{ flex: "1 1 240px", margin: 0 }}>
            <label className="g-label" htmlFor="as-q">Search</label>
            <input id="as-q" name="q" className="g-input" defaultValue={sp.q ?? ""} placeholder="Code, name, plate, serial or custodian" />
          </div>
          <div className="g-form-group" style={{ margin: 0 }}>
            <label className="g-label" htmlFor="as-c">Class</label>
            <select id="as-c" name="class" className="g-select" defaultValue={sp.class ?? ""}><option value="">All</option>{ASSET_CLASSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </div>
          <div className="g-form-group" style={{ margin: 0 }}>
            <label className="g-label" htmlFor="as-s">Status</label>
            <select id="as-s" name="status" className="g-select" defaultValue={sp.status ?? ""}><option value="">All</option><option value="active">Active</option><option value="off_road">Off road</option><option value="disposed">Disposed</option></select>
          </div>
          <button type="submit" className="g-btn g-btn-outline"><Search size={15} /> Filter</button>
        </form>

        {assets.length === 0 ? (
          <div className="g-card g-empty">
            <span className="g-empty-icon"><Shield size={22} /></span>
            <div className="g-empty-title">{filtered ? "Nothing matches" : "No equipment yet"}</div>
            <p className="g-empty-desc">{filtered ? "Try another search or clear the filters." : "Add a vehicle, generator, plant or boat to keep its service record: who holds it, meter, fitted parts, fuel and lifetime cost."}</p>
            {manager && !filtered && <Link href="/dashboard/assets/new" className="g-btn g-btn-primary"><Plus size={15} /> Add equipment</Link>}
          </div>
        ) : (
          <div className="g-card g-table-wrap" style={{ padding: 0 }}>
            <table className="g-table">
              <thead><tr><th>Code</th><th>Asset</th><th>Plate / hull</th><th>Custodian</th><th>Branch</th><th style={{ textAlign: "right" }}>Meter</th><th>Status</th></tr></thead>
              <tbody>
                {assets.map(a => (
                  <tr key={a.id}>
                    <td className="g-mono"><Link href={`/dashboard/assets/${a.id}`}>{a.permanent_code}</Link></td>
                    <td><Link href={`/dashboard/assets/${a.id}`}><strong>{a.name}</strong></Link><div className="g-td-sm">{classLabel[a.asset_class] ?? a.asset_class}{a.fitted_components ? ` · ${a.fitted_components} serialised part${a.fitted_components > 1 ? "s" : ""}` : ""}</div></td>
                    <td className="g-mono">{a.registration_or_hull ?? "—"}</td>
                    <td>{a.custodian_name ?? <span className="g-td-muted">—</span>}{a.ministry_agency && <div className="g-td-sm">{a.ministry_agency}</div>}</td>
                    <td>{a.branch ?? <span className="g-td-muted">—</span>}</td>
                    <td style={{ textAlign: "right" }} className="g-mono">{Number(a.current_meter).toLocaleString("en-GB")} {METER_LABEL[a.meter_type] ?? a.meter_type}</td>
                    <td><span className={`g-badge ${STATUS[a.status]?.[1] ?? "g-badge-gray"}`}>{STATUS[a.status]?.[0] ?? a.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </>
  )
}
