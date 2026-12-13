import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft, ImageOff, CheckCircle2, XCircle } from "lucide-react"
import { Header } from "@/components/layout/header"
import { HudumikaError } from "@/lib/hudumika/client"
import { formatCurrency } from "@/lib/utils"
import { getModel } from "@/lib/data/catalog"
import { TIER_BADGE } from "../../_shared"
import { CommonsButton } from "./commons-button"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Model",
  description: "Model for part fitment, vehicle coverage, and catalogue imports in Gulax.",
  index: false,
})

export default async function ModelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const { model: m, images, compatible, incompatible } = await getModel(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e })
  const years = m.prod_year_from ? `${m.prod_year_from}–${m.prod_year_to ?? "present"}` : "years not given"

  return (
    <>
      <Header title={`${m.make} ${m.model}`} />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <Link href="/dashboard/catalogue" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Catalogue</Link>
            <h2 className="jc-page-title">{m.make} <span className="jc-page-title-accent">{m.model}</span></h2>
            <p className="jc-page-sub">{[m.generation, years, m.engine_code, m.trim, m.market].filter(Boolean).join(" · ")}</p>
          </div>
          <div className="jc-page-actions">
            <Link href={`/dashboard/diagrams?model=${m.id}`} className="g-btn g-btn-outline">Parts diagrams</Link>
            <CommonsButton modelId={m.id} />
          </div>
        </div></div>

        <div className="est-grid">
          <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
            <section className="g-card" aria-labelledby="m-photos">
              <div className="g-card-header"><h2 id="m-photos">Photos</h2><span className="g-td-muted">{images.length}</span></div>
              {images.length === 0 ? (
                <div className="g-empty">
                  <span className="g-empty-icon"><ImageOff size={22} /></span>
                  <div className="g-empty-title">No photo of this model yet</div>
                  <p className="g-empty-desc">Find licensed photos above, or add your own. A missing photo is shown as missing, never replaced by an illustration.</p>
                </div>
              ) : (
                <div className="cat-gallery">
                  {images.map(i => (
                    <figure key={i.id}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={i.url} alt={`${m.make} ${m.model}${i.depicts_exact_item ? "" : " (representative photo)"}`} loading="lazy" />
                      <figcaption>
                        {i.depicts_exact_item ? "Exact item" : "Representative photo of the model, not a specific vehicle"} · {i.rights}
                        {i.attribution ? ` · ${i.attribution}` : ""} · {i.source_url ? <a className="g-link" href={i.source_url} target="_blank" rel="noreferrer">{i.source}</a> : i.source}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              )}
            </section>

            <section className="g-card" style={{ padding: 0 }} aria-labelledby="m-fits">
              <div className="g-card-header" style={{ padding: "18px 20px 0" }}><h2 id="m-fits">Parts that fit</h2><span className="g-td-muted">{compatible.length}</span></div>
              {compatible.length === 0 ? <p className="g-td-muted" style={{ padding: "0 20px 18px" }}>No fitment recorded for this model yet. Import a fitment file with its evidence.</p> : (
                <div className="g-table-wrap"><table className="g-table">
                  <thead><tr><th>Part</th><th>Number</th><th>Applies to</th><th>Evidence</th><th>Provenance</th><th>List price</th></tr></thead>
                  <tbody>{compatible.map(p => (
                    <tr key={p.fitment_id}>
                      <td><CheckCircle2 size={14} color="var(--st-green)" aria-label="Fits" style={{ verticalAlign: "-2px", marginRight: 6 }} /><Link className="g-link" href={`/dashboard/catalogue/parts/${p.id}`}>{p.name}</Link>{p.superseded_by_id && <span className="g-badge g-badge-yellow" style={{ marginLeft: 6 }}>Superseded</span>}</td>
                      <td className="g-mono">{p.oem_pn}</td>
                      <td className="g-td-sm">{[p.year_from && `${p.year_from}–${p.year_to ?? ""}`, p.engine_code, p.serial_from && `S/N ${p.serial_from}–${p.serial_to ?? ""}`].filter(Boolean).join(" · ") || "All of this model"}</td>
                      <td className="g-td-sm">{p.evidence_note}</td>
                      <td><span className={`g-badge ${TIER_BADGE[p.provenance_tier]?.cls ?? "g-badge-gray"}`}>{TIER_BADGE[p.provenance_tier]?.label ?? p.provenance_tier}</span></td>
                      <td>{formatCurrency(Number(p.list_price), p.currency)}</td>
                    </tr>))}</tbody>
                </table></div>
              )}
            </section>

            {incompatible.length > 0 && (
              <section className="g-card" style={{ padding: 0 }} aria-labelledby="m-nofit">
                <div className="g-card-header" style={{ padding: "18px 20px 0" }}><h2 id="m-nofit">Known not to fit</h2><span className="g-td-muted">{incompatible.length}</span></div>
                <div className="g-table-wrap"><table className="g-table">
                  <thead><tr><th>Part</th><th>Number</th><th>Why</th></tr></thead>
                  <tbody>{incompatible.map(p => (
                    <tr key={p.fitment_id}>
                      <td><XCircle size={14} color="var(--st-red)" aria-label="Does not fit" style={{ verticalAlign: "-2px", marginRight: 6 }} /><Link className="g-link" href={`/dashboard/catalogue/parts/${p.id}`}>{p.name}</Link></td>
                      <td className="g-mono">{p.oem_pn}</td>
                      <td className="g-td-sm">{p.evidence_note}</td>
                    </tr>))}</tbody>
                </table></div>
              </section>
            )}
          </div>

          <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
            <section className="g-card" aria-labelledby="m-spec">
              <div className="g-card-header"><h2 id="m-spec">Specification</h2></div>
              <div className="ins-detail-rows">
                {([["Asset class", m.asset_class], ["Market", m.market], ["Years", years], ["Generation", m.generation], ["Engine", m.engine_code], ["Trim", m.trim],
                  ["Transmission", m.transmission], ["Drivetrain", m.drivetrain], ["Body", m.body_type], ["VIN rule", m.vin_rule]] as [string, string | null | undefined][])
                  .filter(([, v]) => v).map(([k, v]) => <div key={k} className="ins-dr"><span className="ins-dr-k">{k}</span><span className="ins-dr-v">{v}</span></div>)}
              </div>
            </section>
            <section className="g-card" aria-labelledby="m-src">
              <div className="g-card-header"><h2 id="m-src">Source</h2></div>
              <div className="ins-detail-rows">
                <div className="ins-dr"><span className="ins-dr-k">From</span><span className="ins-dr-v">{m.source_url ? <a className="g-link" href={m.source_url} target="_blank" rel="noreferrer">{m.source_name}</a> : m.source_name}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">Revision</span><span className="ins-dr-v">{m.revision ?? 1}</span></div>
              </div>
              <p className="g-td-sm" style={{ marginTop: 10, lineHeight: 1.5 }}>{m.source_license}</p>
            </section>
          </aside>
        </div>
      </main>
    </>
  )
}
