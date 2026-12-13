import Link from "next/link"
import { Boxes, Plus } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { listDiagrams, diagramCoverage } from "@/lib/data/diagrams"
import { InstallStarters } from "./install-starters"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Parts diagrams",
  description: "Parts diagrams workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

const CLASS_LABEL: Record<string, string> = {
  car: "Cars", motorcycle: "Motorcycles", commercial: "Commercial", trailer: "Trailers", tractor: "Tractors", implement: "Implements", plant: "Plant",
  boat: "Boats", yacht: "Yachts", aircraft: "Aircraft", generator: "Generators", engine: "Engines", component: "Components",
}

export default async function DiagramsPage({ searchParams }: { searchParams: Promise<{ cls?: string; model?: string }> }) {
  const { cls, model } = await searchParams
  const session = await auth()
  const canEdit = !!session && can(session.user.role, "manage:jobcards") && session.user.role !== "receptionist"
  const [diagrams, coverage] = await Promise.all([
    listDiagrams({ asset_class: cls || undefined, model_id: model || undefined, include_drafts: canEdit }),
    diagramCoverage(),
  ])
  const covered = coverage.filter(c => c.published > 0)
  const qs = (c?: string) => { const p = new URLSearchParams(); if (c) p.set("cls", c); if (model) p.set("model", model); const s = p.toString(); return s ? `?${s}` : "" }

  return (
    <>
      <Header title="Parts diagrams" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <h2 className="jc-page-title">Parts diagrams</h2>
            <p className="jc-page-sub">Tap a region to see its parts, fitment for the chosen model, stock and price. Generic diagrams are labelled and never confirm fitment on their own.</p>
          </div>
          <div className="jc-page-actions">
            {canEdit && <InstallStarters />}
            {canEdit && <Link href="/dashboard/diagrams/new" className="g-btn g-btn-primary"><Plus size={15} /> New diagram</Link>}
          </div>
        </div></div>

        <nav className="mkt2-tab-bar" aria-label="Asset classes" style={{ marginBottom: 16 }}>
          <Link href={`/dashboard/diagrams${qs()}`} className={`mkt2-tab-btn${!cls ? " active" : ""}`} aria-current={!cls ? "page" : undefined}>All</Link>
          {covered.map(c => (
            <Link key={c.asset_class} href={`/dashboard/diagrams${qs(c.asset_class)}`} className={`mkt2-tab-btn${cls === c.asset_class ? " active" : ""}`} aria-current={cls === c.asset_class ? "page" : undefined}>
              {CLASS_LABEL[c.asset_class] ?? c.asset_class} · {c.published}
            </Link>
          ))}
        </nav>

        {diagrams.length === 0 ? (
          <div className="g-card g-empty">
            <span className="g-empty-icon"><Boxes size={22} /></span>
            <div className="g-empty-title">No diagrams yet</div>
            <p className="g-empty-desc">Install the generic starter set (car, yacht, aircraft, generator, tractor), or upload your own licensed diagram and draw its regions.</p>
          </div>
        ) : (
          <div className="cat-grid">
            {diagrams.map(d => (
              <Link key={d.id} href={`/dashboard/diagrams/${d.id}${model ? `?model=${model}` : ""}`} className="g-card cat-card">
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                  <span className="g-badge g-badge-gray">{CLASS_LABEL[d.asset_class] ?? d.asset_class}</span>
                  {d.is_generic ? <span className="g-badge g-badge-yellow">Generic</span> : <span className="g-badge g-badge-green">Model-specific</span>}
                  {d.status === "draft" && <span className="g-badge g-badge-blue">Draft</span>}
                  {d.has_draft && d.status !== "draft" && <span className="g-badge g-badge-blue">Draft in progress</span>}
                </div>
                <div style={{ fontWeight: 800 }}>{d.title}</div>
                <div className="g-td-sm" style={{ marginTop: 4 }}>{d.view_type.replace(/_/g, " ")} · rev {d.revision} · {d.regions} regions · {d.mapped_parts} parts mapped</div>
                {d.parent_diagram_code && <div className="g-td-sm">Part of {d.parent_diagram_code}</div>}
              </Link>
            ))}
          </div>
        )}

        <section className="g-card" style={{ marginTop: 16 }} aria-labelledby="dg-cov">
          <div className="g-card-header"><h2 id="dg-cov">Coverage</h2></div>
          <div className="ins-detail-rows">
            {coverage.filter(c => c.published || c.drafts).map(c => (
              <div key={c.asset_class} className="ins-dr"><span className="ins-dr-k">{CLASS_LABEL[c.asset_class] ?? c.asset_class}</span>
                <span className="ins-dr-v">{c.published} published ({c.model_specific} model-specific){c.drafts ? ` · ${c.drafts} draft` : ""}</span></div>
            ))}
            {coverage.every(c => !c.published && !c.drafts) && <p className="g-td-muted" style={{ margin: 0 }}>No diagrams published yet.</p>}
          </div>
        </section>
      </main>
    </>
  )
}
