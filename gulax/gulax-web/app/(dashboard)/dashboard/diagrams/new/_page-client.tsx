"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, Save } from "lucide-react"
import { Header } from "@/components/layout/header"

const CLASSES = ["car", "motorcycle", "commercial", "trailer", "tractor", "implement", "plant", "boat", "yacht", "aircraft", "generator", "engine", "component"]

/** Start a diagram as a draft: artwork + rights first, regions in the editor. */
export default function NewDiagramPage() {
  const router = useRouter()
  const [f, setF] = useState({ code: "", title: "", asset_class: "car", view_type: "exterior", is_generic: true, rights_label: "", rights_source: "" })
  const [art, setArt] = useState<{ svg?: string; url?: string; name?: string }>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function pick(file: File) {
    setError("")
    if (file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")) return setArt({ svg: await file.text(), name: file.name })
    const fd = new FormData(); fd.append("file", file); fd.append("field", "diagram")
    const r = await fetch("/api/settings/logo", { method: "POST", body: fd }); const x = await r.json().catch(() => ({}))
    if (!r.ok) return setError(x.error ?? "Upload failed")
    setArt({ url: x.url, name: file.name })
  }

  async function create() {
    setError("")
    if (!art.svg && !art.url) return setError("Add the artwork")
    setBusy(true)
    const r = await fetch("/api/diagrams", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...f, code: f.code.trim().toUpperCase(), rights_source: f.rights_source || null, ...(art.svg ? { artwork_svg: art.svg } : { artwork_url: art.url }) }),
    })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) return setError(d.error ?? (d.details?.[0]?.message ?? "Couldn't create the diagram"))
    router.push(`/dashboard/diagrams/${d.diagram.id}/edit`)
  }

  return (
    <>
      <Header title="New diagram" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/diagrams" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Diagrams</Link>
          <h2 className="jc-page-title">New diagram</h2>
          <p className="jc-page-sub">Use artwork you drew or are licensed to use, and say which. Regions and parts are added next, in the editor.</p>
        </div></div></div>
        {error && <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)", marginBottom: 16 }}>{error}</div>}
        <section className="g-card" style={{ maxWidth: 820 }}>
          <div className="st-grid-2">
            <div className="g-form-group"><label className="g-label" htmlFor="nd-code">Code</label><input id="nd-code" className="g-input" value={f.code} onChange={e => setF({ ...f, code: e.target.value })} placeholder="e.g. HILUX-AN120-BRAKES" /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="nd-class">Asset class</label>
              <select id="nd-class" className="g-select" value={f.asset_class} onChange={e => setF({ ...f, asset_class: e.target.value })}>{CLASSES.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
            <div className="g-form-group st-full"><label className="g-label" htmlFor="nd-title">Title</label><input id="nd-title" className="g-input" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="nd-view">View</label><input id="nd-view" className="g-input" value={f.view_type} onChange={e => setF({ ...f, view_type: e.target.value })} /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="nd-gen">Applies to</label>
              <select id="nd-gen" className="g-select" value={f.is_generic ? "g" : "s"} onChange={e => setF({ ...f, is_generic: e.target.value === "g" })}>
                <option value="g">Generic (any model; never confirms fit)</option><option value="s">Specific models (set in the editor)</option></select></div>
            <div className="g-form-group st-full"><label className="g-label" htmlFor="nd-rights">Rights / licence of the artwork</label><input id="nd-rights" className="g-input" value={f.rights_label} onChange={e => setF({ ...f, rights_label: e.target.value })} placeholder="e.g. Own drawing, workshop staff, 2026" /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="nd-src">Artwork source (optional)</label><input id="nd-src" className="g-input" value={f.rights_source} onChange={e => setF({ ...f, rights_source: e.target.value })} /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="nd-art">Artwork (SVG, PNG, JPEG)</label>
              <input id="nd-art" className="g-input" type="file" accept=".svg,image/svg+xml,image/png,image/jpeg,image/webp" onChange={e => { const x = e.target.files?.[0]; if (x) void pick(x) }} />
              {art.name && <div className="g-td-sm" style={{ marginTop: 6 }}>{art.name}</div>}</div>
          </div>
          <button type="button" className="g-btn g-btn-primary" disabled={busy} onClick={create}><Save size={15} /> {busy ? "Creating…" : "Create draft and draw regions"}</button>
        </section>
      </main>
    </>
  )
}
