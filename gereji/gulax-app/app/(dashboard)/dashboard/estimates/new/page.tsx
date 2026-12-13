"use client"

import { Suspense, useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, Car, Save } from "lucide-react"
import { Header } from "@/components/layout/header"
import { LineEditor, newLine, toLineInput, type DraftLine } from "../_line-editor"

type VehicleHit = { id: string; plate: string; make: string; model: string; year: number | null; customerId: string | null; customerName: string | null }

export default function NewEstimatePage() {
  return <Suspense fallback={null}><NewEstimate /></Suspense>
}

function NewEstimate() {
  const router = useRouter()
  const sp = useSearchParams()
  const jobCardId = sp.get("jobCardId") ?? undefined
  const [vehicles, setVehicles] = useState<VehicleHit[]>([])
  const [vehicleQ, setVehicleQ] = useState("")
  const [vehicleId, setVehicleId] = useState(sp.get("vehicleId") ?? "")
  const [lines, setLines] = useState<DraftLine[]>([newLine("labour")])
  const [notes, setNotes] = useState("")
  const [validUntil, setValidUntil] = useState(() => new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  // One key per form: a double tap or a retry after a timeout creates one estimate.
  const requestKey = useRef(crypto.randomUUID())

  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await fetch(`/api/vehicles${vehicleQ.trim() ? `?q=${encodeURIComponent(vehicleQ.trim())}` : ""}`)
      if (r.ok) setVehicles(await r.json())
    }, 200)
    return () => clearTimeout(t)
  }, [vehicleQ])

  const vehicle = useMemo(() => vehicles.find(v => v.id === vehicleId), [vehicles, vehicleId])

  // Started from the quick calculator: take its lines over (once) so nothing is retyped.
  useEffect(() => {
    if (sp.get("from") !== "calculator") return
    try {
      const raw = sessionStorage.getItem("gereji-calc-lines")
      sessionStorage.removeItem("gereji-calc-lines")
      const parsed = raw ? (JSON.parse(raw) as DraftLine[]) : []
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hand-off from sessionStorage on arrival
      if (parsed.length) setLines(parsed.map(l => ({ ...l, key: crypto.randomUUID() })))
    } catch { /* nothing to take over */ }
  }, [sp])

  // Started from a diagram or catalogue part: begin with that part at its catalogue price.
  const productId = sp.get("productId")
  useEffect(() => {
    if (!productId) return
    let gone = false
    fetch(`/api/parts/${encodeURIComponent(productId)}`).then(r => (r.ok ? r.json() : null)).then((p: { id: string; name: string; sku: string | null; sellPrice: number } | null) => {
      if (!p || gone) return
      setLines([{ key: crypto.randomUUID(), line_type: "part", description: p.name, quantity: 1, unit_price: p.sellPrice, product_id: p.id, part_number: p.sku ?? undefined, catalogue_price: p.sellPrice }, newLine("labour")])
    }).catch(() => {})
    return () => { gone = true }
  }, [productId])

  async function save() {
    setError("")
    if (!vehicleId) return setError("Choose the vehicle this estimate is for")
    const filled = lines.filter(l => l.description.trim())
    if (filled.length === 0) return setError("Add at least one line")
    if (filled.some(l => l.unit_price === "")) return setError("Every line needs a price (a missing price is shown on the line)")
    setSaving(true)
    const res = await fetch("/api/estimates", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        vehicle_id: vehicleId, parent_job_card_id: jobCardId, notes: notes.trim() || undefined, valid_until: validUntil || undefined,
        lines: filled.map(toLineInput), request_key: requestKey.current,
      }),
    })
    setSaving(false)
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error ?? "Couldn't save the estimate")
    const est = await res.json() as { id: string }
    router.push(`/dashboard/estimates/${est.id}`)
    router.refresh()
  }

  return (
    <>
      <Header title={jobCardId ? "Supplementary estimate" : "New estimate"} />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <div>
              <Link href="/dashboard/estimates" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Estimates</Link>
              <h1 className="jc-page-title">{jobCardId ? <>Supplementary <span className="jc-page-title-accent">estimate</span></> : <>New <span className="jc-page-title-accent">estimate</span></>}</h1>
              <p className="jc-page-sub">{jobCardId ? "Extra work found on an open job. Once the customer approves, it is added to that job card." : "Quote the work before it starts. The customer can approve it line by line."}</p>
            </div>
            <div className="jc-page-actions">
              <button type="button" className="g-btn g-btn-primary" onClick={save} disabled={saving}><Save size={15} /> {saving ? "Saving…" : "Save draft"}</button>
            </div>
          </div>
        </div>

        {error && <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)", marginBottom: 16 }}>{error}</div>}

        <div className="est-grid">
          <section className="g-card" aria-labelledby="est-vehicle">
            <div className="g-card-header"><h2 id="est-vehicle">Vehicle</h2></div>
            <div className="g-form-group">
              <label className="g-label" htmlFor="veh-q">Find by registration, make or owner</label>
              <input id="veh-q" className="g-input" value={vehicleQ} onChange={e => setVehicleQ(e.target.value)} placeholder="e.g. T 482 DXR" disabled={!!jobCardId && !!vehicleId} />
            </div>
            <div style={{ display: "grid", gap: 8, maxHeight: 300, overflowY: "auto" }}>
              {vehicles.slice(0, 12).map(v => (
                <button key={v.id} type="button" onClick={() => setVehicleId(v.id)} aria-pressed={v.id === vehicleId}
                  className={`njc-check-item${v.id === vehicleId ? " is-selected" : ""}`}
                  style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 52, textAlign: "left", cursor: "pointer", outline: v.id === vehicleId ? "2px solid var(--g-brand)" : undefined }}>
                  <Car size={18} aria-hidden="true" />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <strong className="g-plate-pill">{v.plate}</strong>{" "}
                    <span>{[v.make, v.model, v.year].filter(Boolean).join(" ")}</span>
                    <span className="g-td-muted" style={{ display: "block", fontSize: 12 }}>{v.customerName ?? "No owner on file"}</span>
                  </span>
                </button>
              ))}
              {vehicles.length === 0 && <p className="g-td-muted">No vehicles found. <Link className="g-link" href="/dashboard/vehicles/new">Add a vehicle</Link></p>}
            </div>
            {vehicle && !vehicle.customerId && <p className="g-td-sm" style={{ color: "var(--st-amber)", marginTop: 10 }}>This vehicle has no owner on file; add one before converting the estimate to a job.</p>}
            <div className="g-form-group" style={{ marginTop: 16 }}>
              <label className="g-label" htmlFor="est-valid">Valid until</label>
              <input id="est-valid" className="g-input" type="date" value={validUntil} onChange={e => setValidUntil(e.target.value)} />
            </div>
            <div className="g-form-group">
              <label className="g-label" htmlFor="est-notes">Notes for the customer</label>
              <textarea id="est-notes" className="g-textarea" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Findings, assumptions, what isn't included" />
            </div>
          </section>

          <section className="g-card" aria-labelledby="est-lines" style={{ minWidth: 0 }}>
            <div className="g-card-header"><h2 id="est-lines">Work and parts</h2></div>
            <LineEditor lines={lines} onChange={setLines} taxPct={null} />
          </section>
        </div>
      </main>
    </>
  )
}
