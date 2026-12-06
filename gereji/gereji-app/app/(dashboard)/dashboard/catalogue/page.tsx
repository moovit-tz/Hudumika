import Link from "next/link"
import { BookOpen, Upload, ScanLine, ImageOff } from "lucide-react"
import { Header } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import { searchModels, searchParts, getCoverage } from "@/lib/data/catalog"
import { TIER_BADGE } from "./_shared"

export const metadata = { title: "Catalogue" }

const CLASSES = ["car", "motorcycle", "commercial", "trailer", "tractor", "implement", "plant", "boat", "yacht", "aircraft", "generator", "engine", "component"]

export default async function CataloguePage({ searchParams }: { searchParams: Promise<{ q?: string; scan?: string; cls?: string; year?: string; tab?: string }> }) {
  const sp = await searchParams
  const tab = sp.scan ? "parts" : sp.tab === "parts" ? "parts" : "models"
  const [models, parts, coverage] = await Promise.all([
    tab === "models" ? searchModels({ q: sp.q, asset_class: sp.cls || undefined, year: sp.year || undefined, limit: 60 }) : Promise.resolve([]),
    tab === "parts" ? searchParts({ q: sp.q, scan: sp.scan, limit: 60 }) : Promise.resolve({ parts: [], exact: false }),
    getCoverage(),
  ])
  const totalModels = coverage.by_class.reduce((s, c) => s + c.models, 0)
  const totalParts = coverage.parts.reduce((s, c) => s + c.parts, 0)

  return (
    <>
      <Header title="Catalogue" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <div>
              <h1 className="jc-page-title">Catalogue</h1>
              <p className="jc-page-sub">Models and parts from identified sources, with what fits, what doesn&apos;t and where each record came from.</p>
            </div>
            <div className="jc-page-actions">
              <Link href="/dashboard/catalogue/imports" className="g-btn g-btn-primary"><Upload size={15} /> Import</Link>
            </div>
          </div>
        </div>

        <div className="bld-kpi-grid">
          <div className="bld-kpi-card"><div className="bld-kpi-head">Models</div><div className="bld-kpi-val">{totalModels.toLocaleString()}</div><div className="bld-kpi-foot">{coverage.by_class.length} asset classes</div></div>
          <div className="bld-kpi-card"><div className="bld-kpi-head">Parts</div><div className="bld-kpi-val">{totalParts.toLocaleString()}</div><div className="bld-kpi-foot">{coverage.parts.reduce((s, c) => s + c.stocked, 0)} stocked here</div></div>
          <div className="bld-kpi-card"><div className="bld-kpi-head">Markets</div><div className="bld-kpi-val">{coverage.by_market.length}</div><div className="bld-kpi-foot">{coverage.by_market.slice(0, 2).map(m => m.market).join(", ") || "none yet"}</div></div>
          <div className="bld-kpi-card"><div className="bld-kpi-head">Sources</div><div className="bld-kpi-val">{coverage.sources.length}</div><div className="bld-kpi-foot">every record keeps its source and licence</div></div>
        </div>

        <nav className="mkt2-tab-bar" aria-label="Catalogue sections" style={{ marginBottom: 16 }}>
          <Link href="/dashboard/catalogue?tab=models" className={`mkt2-tab-btn${tab === "models" ? " active" : ""}`} aria-current={tab === "models" ? "page" : undefined}>Models</Link>
          <Link href="/dashboard/catalogue?tab=parts" className={`mkt2-tab-btn${tab === "parts" ? " active" : ""}`} aria-current={tab === "parts" ? "page" : undefined}>Parts</Link>
          <Link href="/dashboard/catalogue/coverage" className="mkt2-tab-btn">Coverage</Link>
        </nav>

        <div className="g-card" style={{ marginBottom: 16 }}>
          {tab === "models" ? (
            <form action="/dashboard/catalogue" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
              <input type="hidden" name="tab" value="models" />
              <div style={{ flex: "2 1 240px" }}><label className="g-label" htmlFor="cq">Make or model</label><input id="cq" className="g-input" name="q" defaultValue={sp.q ?? ""} placeholder="e.g. Land Cruiser 79" /></div>
              <div style={{ flex: "1 1 160px" }}><label className="g-label" htmlFor="ccls">Asset class</label>
                <select id="ccls" name="cls" className="g-select" defaultValue={sp.cls ?? ""}><option value="">All</option>{CLASSES.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
              <div style={{ flex: "0 1 120px" }}><label className="g-label" htmlFor="cy">Year</label><input id="cy" className="g-input" name="year" inputMode="numeric" defaultValue={sp.year ?? ""} placeholder="2019" /></div>
              <button className="g-btn g-btn-primary" type="submit">Search</button>
            </form>
          ) : (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
              <form action="/dashboard/catalogue" style={{ display: "flex", gap: 10, flex: "2 1 320px", alignItems: "end" }}>
                <input type="hidden" name="tab" value="parts" />
                <div style={{ flex: 1 }}><label className="g-label" htmlFor="pq">Part number, name or cross-reference</label><input id="pq" className="g-input" name="q" defaultValue={sp.q ?? ""} placeholder="e.g. 04465 or brake pad" /></div>
                <button className="g-btn g-btn-outline" type="submit">Search</button>
              </form>
              <form action="/dashboard/catalogue" style={{ display: "flex", gap: 10, flex: "1 1 260px", alignItems: "end" }}>
                <div style={{ flex: 1 }}><label className="g-label" htmlFor="scan">Scan or type an exact number</label><input id="scan" className="g-input" name="scan" defaultValue={sp.scan ?? ""} placeholder="Barcode / part number" autoComplete="off" /></div>
                <button className="g-btn g-btn-primary" type="submit" aria-label="Find exact part"><ScanLine size={15} /> Find</button>
              </form>
            </div>
          )}
        </div>

        {tab === "models" ? (
          models.length === 0 ? (
            <div className="g-card g-empty">
              <span className="g-empty-icon"><BookOpen size={22} /></span>
              <div className="g-empty-title">{sp.q ? `No models match “${sp.q}”` : "No models yet"}</div>
              <p className="g-empty-desc">Import a supplier or manufacturer file, or pull US-market models from NHTSA vPIC, under Import.</p>
              <Link href="/dashboard/catalogue/imports" className="g-btn g-btn-primary">Import models</Link>
            </div>
          ) : (
            <div className="cat-grid">
              {models.map(m => (
                <Link key={m.id} href={`/dashboard/catalogue/models/${m.id}`} className="g-card cat-card">
                  <div className="cat-thumb">
                    {m.thumbnail
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={m.thumbnail} alt={`${m.make} ${m.model} (representative photo)`} loading="lazy" />
                      : <span className="cat-noimg"><ImageOff size={20} aria-hidden="true" /> No photo</span>}
                  </div>
                  <div style={{ fontWeight: 800 }}>{m.make} {m.model}</div>
                  <div className="g-td-sm">{[m.generation, m.prod_year_from && `${m.prod_year_from}–${m.prod_year_to ?? ""}`, m.engine_code].filter(Boolean).join(" · ")}</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    <span className="g-badge g-badge-gray">{m.asset_class}</span>
                    <span className="g-badge g-badge-blue">{m.market}</span>
                    {!!m.fitting_parts && <span className="g-badge g-badge-green">{m.fitting_parts} parts fit</span>}
                  </div>
                </Link>
              ))}
            </div>
          )
        ) : (
          <div className="g-card" style={{ padding: 0 }}>
            {parts.parts.length === 0 ? (
              <div className="g-empty"><span className="g-empty-icon"><ScanLine size={22} /></span>
                <div className="g-empty-title">{sp.scan ? `No part with number “${sp.scan}”` : sp.q ? `No parts match “${sp.q}”` : "No parts yet"}</div>
                <p className="g-empty-desc">A scan only confirms the number printed on the box. It does not prove the part is genuine.</p></div>
            ) : (
              <div className="g-table-wrap"><table className="g-table">
                <thead><tr><th>Part</th><th>Part number</th><th>Brand</th><th>Fits</th><th>Provenance</th><th>List price</th><th>Stocked</th></tr></thead>
                <tbody>{parts.parts.map(p => (
                  <tr key={p.id}>
                    <td><Link className="g-link" href={`/dashboard/catalogue/parts/${p.id}`}>{p.name}</Link>{p.superseded_by_id && <span className="g-badge g-badge-yellow" style={{ marginLeft: 8 }}>Superseded</span>}</td>
                    <td className="g-mono">{p.oem_pn}</td>
                    <td>{p.brand ?? "—"}</td>
                    <td className="g-td-muted">{p.fits_models ? `${p.fits_models} models` : "—"}</td>
                    <td><span className={`g-badge ${TIER_BADGE[p.provenance_tier]?.cls ?? "g-badge-gray"}`}>{TIER_BADGE[p.provenance_tier]?.label ?? p.provenance_tier}</span></td>
                    <td>{formatCurrency(Number(p.list_price), p.currency)}</td>
                    <td>{p.product_id ? <span className="g-badge g-badge-green">Yes</span> : <span className="g-td-muted">No</span>}</td>
                  </tr>))}</tbody>
              </table></div>
            )}
          </div>
        )}
      </main>
    </>
  )
}
