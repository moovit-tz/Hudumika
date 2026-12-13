import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft, ImageOff, CheckCircle2, XCircle, FileText, Package } from "lucide-react"
import { Header } from "@/components/layout/header"
import { HudumikaError } from "@/lib/hudumika/client"
import { formatCurrency } from "@/lib/utils"
import { getPart } from "@/lib/data/catalog"
import { TIER_BADGE } from "../../_shared"

export const metadata = { title: "Part" }

export default async function CataloguePartPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const d = await getPart(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e })
  const p = d.part
  const tier = TIER_BADGE[p.provenance_tier] ?? { label: p.provenance_tier, cls: "g-badge-gray", help: "" }
  const totalStock = d.stock.reduce((s, x) => s + x.on_hand, 0)

  return (
    <>
      <Header title={p.name} />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <Link href="/dashboard/catalogue?tab=parts" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Parts</Link>
            <h1 className="jc-page-title">{p.name}</h1>
            <p className="jc-page-sub"><span className="g-mono">{p.oem_pn}</span>{p.brand ? ` · ${p.brand}` : ""} · {p.category} · list {formatCurrency(Number(p.list_price), p.currency)}</p>
          </div>
          <div className="jc-page-actions">
            {d.product && <Link href={`/dashboard/estimates/new`} className="g-btn g-btn-outline"><FileText size={15} /> Quote it</Link>}
            {d.product && <Link href={`/dashboard/parts/${encodeURIComponent(d.product.id)}`} className="g-btn g-btn-primary"><Package size={15} /> Stock &amp; sell</Link>}
          </div>
        </div></div>

        {d.superseded_by && (
          <div className="g-alert" role="status" style={{ background: "var(--st-amber-bg)", color: "var(--st-amber)", marginBottom: 16 }}>
            Superseded by <Link className="g-link" href={`/dashboard/catalogue/parts/${d.superseded_by.id}`}>{d.superseded_by.oem_pn} · {d.superseded_by.name}</Link>. Prefer the newer part when ordering.
          </div>
        )}

        <div className="est-grid">
          <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
            <section className="g-card" aria-labelledby="p-photo">
              <div className="g-card-header"><h2 id="p-photo">Photo</h2></div>
              {d.images.length === 0 ? (
                <div className="g-empty"><span className="g-empty-icon"><ImageOff size={22} /></span>
                  <div className="g-empty-title">No photo of this part</div>
                  <p className="g-empty-desc">There is no licensed photo for this part number. Check the box label against the part number before fitting.</p></div>
              ) : (
                <div className="cat-gallery">{d.images.map(i => (
                  <figure key={i.id}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={i.url} alt={`${p.name}${i.depicts_exact_item ? "" : " (representative)"}`} loading="lazy" />
                    <figcaption>{i.depicts_exact_item ? "Shows this exact part" : "Representative image"} · {i.rights}{i.attribution ? ` · ${i.attribution}` : ""} · {i.source}</figcaption>
                  </figure>))}</div>
              )}
            </section>

            <section className="g-card" style={{ padding: 0 }} aria-labelledby="p-fit">
              <div className="g-card-header" style={{ padding: "18px 20px 0" }}><h2 id="p-fit">Fitment</h2><span className="g-td-muted">{d.fitment.length}</span></div>
              {d.fitment.length === 0 ? <p className="g-td-muted" style={{ padding: "0 20px 18px" }}>No fitment recorded. Without it, confirm fit against the vehicle before selling or fitting.</p> : (
                <div className="g-table-wrap"><table className="g-table">
                  <thead><tr><th>Model</th><th>Market</th><th>Applies to</th><th>Evidence</th></tr></thead>
                  <tbody>{d.fitment.map((f, i) => (
                    <tr key={i}>
                      <td>{f.fits ? <CheckCircle2 size={14} color="var(--st-green)" aria-label="Fits" style={{ verticalAlign: "-2px", marginRight: 6 }} /> : <XCircle size={14} color="var(--st-red)" aria-label="Does not fit" style={{ verticalAlign: "-2px", marginRight: 6 }} />}
                        <Link className="g-link" href={`/dashboard/catalogue/models/${f.model_id}`}>{f.make} {f.model}</Link>{f.generation ? <span className="g-td-sm"> {f.generation}</span> : null}</td>
                      <td className="g-td-sm">{f.market}</td>
                      <td className="g-td-sm">{[f.year_from && `${f.year_from}–${f.year_to ?? ""}`, f.engine_code, f.serial_from && `S/N ${f.serial_from}–${f.serial_to ?? ""}`].filter(Boolean).join(" · ") || "All"}</td>
                      <td className="g-td-sm">{f.evidence_note}{f.evidence_source ? ` (${f.evidence_source})` : ""}</td>
                    </tr>))}</tbody>
                </table></div>
              )}
            </section>
          </div>

          <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
            <section className="g-card" aria-labelledby="p-stock">
              <div className="g-card-header"><h2 id="p-stock">Branch stock</h2>{d.product && <span className="g-td-muted">{totalStock} {d.product.unit}</span>}</div>
              {!d.product ? <p className="g-td-muted" style={{ margin: 0 }}>Not stocked here. Link it to a product in Parts to sell, quote or issue it.</p>
                : d.stock.length === 0 ? <p className="g-td-muted" style={{ margin: 0 }}>Stocked as {d.product.name}, but none on hand at any location.</p>
                : <div className="ins-detail-rows">{d.stock.map(s => <div key={s.location_id} className="ins-dr"><span className="ins-dr-k">{s.location}</span><span className="ins-dr-v">{s.on_hand}</span></div>)}</div>}
              {d.product && <p className="g-td-sm" style={{ marginTop: 10 }}>Selling price {formatCurrency(Number(d.product.sale_price), p.currency)}</p>}
            </section>
            <section className="g-card" aria-labelledby="p-prov">
              <div className="g-card-header"><h2 id="p-prov">Provenance</h2><span className={`g-badge ${tier.cls}`}>{tier.label}</span></div>
              <p className="g-td-sm" style={{ marginTop: 0, lineHeight: 1.5 }}>{tier.help}</p>
              <div className="ins-detail-rows">
                <div className="ins-dr"><span className="ins-dr-k">Declared by</span><span className="ins-dr-v">{p.provenance_issuer ?? "—"}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Source</span><span className="ins-dr-v">{p.source_url ? <a className="g-link" href={p.source_url} target="_blank" rel="noreferrer">{p.source_name}</a> : p.source_name ?? "—"}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Effective</span><span className="ins-dr-v">{p.effective_date ? new Date(p.effective_date).toLocaleDateString("en-GB") : "—"}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Revision</span><span className="ins-dr-v">{p.revision ?? 1}</span></div>
                {(p.aftermarket_refs?.length ?? 0) > 0 && <div className="ins-dr"><span className="ins-dr-k">Cross-refs</span><span className="ins-dr-v g-mono">{p.aftermarket_refs!.join(", ")}</span></div>}
                {d.supersedes.length > 0 && <div className="ins-dr"><span className="ins-dr-k">Replaces</span><span className="ins-dr-v">{d.supersedes.map(s => <Link key={s.id} className="g-link" href={`/dashboard/catalogue/parts/${s.id}`}>{s.oem_pn} </Link>)}</span></div>}
                <div className="ins-dr"><span className="ins-dr-k">Controls</span><span className="ins-dr-v">{[p.serial_controlled && "Serial", p.lot_controlled && "Lot"].filter(Boolean).join(" + ") || "None"}</span></div>
              </div>
            </section>
          </aside>
        </div>
      </main>
    </>
  )
}
