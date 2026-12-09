"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Package, Search, Undo2, PackageMinus } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"
import type { IssuedPart } from "@/lib/data/job-cards"

type PartHit = { id: string; name: string; sku: string | null; sellPrice: number; quantity: number; unit: string }

/** Take a part off the shelf for this job: stock goes down and a billable line goes on the job. */
export function IssuedParts({ jobCardId, open, initial }: { jobCardId: string; open: boolean; initial: IssuedPart[] }) {
  const router = useRouter()
  const { format } = useCurrency()
  const [rows, setRows] = useState(initial)
  const [q, setQ] = useState("")
  const [hits, setHits] = useState<PartHit[]>([])
  const [pick, setPick] = useState<PartHit | null>(null)
  const [qty, setQty] = useState("1")
  const [batch, setBatch] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const key = useRef(crypto.randomUUID())

  useEffect(() => {
    if (q.trim().length < 2) return
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/parts?q=${encodeURIComponent(q.trim())}`)
        if (r.ok) {
          setHits((await r.json() as PartHit[]).slice(0, 6))
          setError("")
        } else {
          setError("Parts lookup failed — please retry your search.")
        }
      } catch {
        setError("Network error during parts lookup — please retry.")
      }
    }, 250)
    return () => clearTimeout(t)
  }, [q])

  async function issue() {
    if (!pick) return
    setBusy(true); setError("")
    const res = await fetch(`/api/jobcards/${jobCardId}/parts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId: pick.id, quantity: Number(qty), batchNo: batch.trim() || undefined, requestKey: key.current }) })
    setBusy(false)
    const d = await res.json().catch(() => ({}))
    if (!res.ok) return setError(d.error ?? "Couldn't issue the part")
    setRows(r => (d.replayed ? r : [d.part, ...r]))
    key.current = crypto.randomUUID()
    setPick(null); setQ(""); setQty("1"); setBatch("")
    router.refresh()
  }

  async function giveBack(p: IssuedPart) {
    if (!confirm(`Return ${p.quantity} × ${p.name} to stock? Its charge comes off the job.`)) return
    setBusy(true); setError("")
    const res = await fetch(`/api/jobcards/${jobCardId}/parts/${p.id}/return`, { method: "POST" })
    setBusy(false)
    const d = await res.json().catch(() => ({}))
    if (!res.ok) return setError(d.error ?? "Couldn't return the part")
    setRows(r => r.map(x => (x.id === p.id ? d : x)))
    router.refresh()
  }

  return (
    <section className="g-card" aria-labelledby="issued-h">
      <div className="g-card-header"><h2 id="issued-h">Parts from stock</h2><span className="g-td-muted">{rows.filter(r => !r.returnedAt).length} issued</span></div>
      {error && <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)", marginBottom: 12 }}>{error}</div>}

      {open && (
        <div style={{ display: "grid", gap: 10, marginBottom: 16 }}>
          {!pick ? (
            <div style={{ position: "relative" }}>
              <Search size={15} aria-hidden="true" style={{ position: "absolute", left: 12, top: 14, color: "var(--g-text-muted)" }} />
              <input className="g-input" value={q} onChange={e => { setQ(e.target.value); if (e.target.value.trim().length < 2) setHits([]) }} placeholder="Find a part to issue: name or part number" aria-label="Find a part to issue" style={{ paddingLeft: 34 }} />
              {hits.length > 0 && (
                <div className="g-dropdown" role="listbox" style={{ position: "absolute", zIndex: 30, left: 0, right: 0, top: "calc(100% + 6px)" }}>
                  {hits.map(h => (
                    <button key={h.id} type="button" role="option" aria-selected="false" className="g-dropdown-item" disabled={h.quantity <= 0}
                      onClick={() => { setPick(h); setHits([]) }}
                      style={{ display: "flex", gap: 10, width: "100%", textAlign: "left", background: "none", border: 0, minHeight: 44, alignItems: "center", cursor: h.quantity > 0 ? "pointer" : "not-allowed", opacity: h.quantity > 0 ? 1 : 0.55 }}>
                      <Package size={16} aria-hidden="true" />
                      <span style={{ flex: 1 }}><strong>{h.name}</strong><span className="g-td-sm" style={{ display: "block" }}>{h.sku ?? "no part number"} · {h.quantity > 0 ? `${h.quantity} ${h.unit} in stock` : "out of stock"}</span></span>
                      <strong>{format(h.sellPrice)}</strong>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="njc-check-item" style={{ display: "grid", gap: 10 }}>
              <div><strong>{pick.name}</strong> <span className="g-td-sm">{pick.sku ?? ""} · {pick.quantity} {pick.unit} in stock · {format(pick.sellPrice)} each</span></div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
                <div style={{ width: 110 }}><label className="g-label" htmlFor="iss-qty">Quantity</label><input id="iss-qty" className="g-input" type="number" min="0.01" step="0.01" value={qty} onChange={e => setQty(e.target.value)} /></div>
                <div style={{ flex: "1 1 160px" }}><label className="g-label" htmlFor="iss-batch">Batch / lot (if marked)</label><input id="iss-batch" className="g-input" value={batch} onChange={e => setBatch(e.target.value)} /></div>
                <button type="button" className="g-btn g-btn-primary" onClick={issue} disabled={busy || !(Number(qty) > 0)}><PackageMinus size={15} /> Issue to job</button>
                <button type="button" className="g-btn g-btn-ghost" onClick={() => setPick(null)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="g-td-muted" style={{ margin: 0 }}>{open ? "Nothing issued yet. Issued parts are charged at the catalogue price unless a manager changes it." : "No parts were issued from stock."}</p>
      ) : (
        <div className="g-table-wrap" style={{ padding: 0 }}>
          <table className="g-table">
            <thead><tr><th>Part</th><th>Qty</th><th>Charged</th><th>Batch</th><th>Issued</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {rows.map(p => (
                <tr key={p.id} style={p.returnedAt ? { opacity: 0.6 } : undefined}>
                  <td><strong>{p.name}</strong>{p.partNumber && <span className="g-td-sm"> · {p.partNumber}</span>}</td>
                  <td>{p.quantity} {p.uom}</td>
                  <td>{format(p.unitPrice * p.quantity)}</td>
                  <td className="g-td-muted">{p.batchNo ?? "—"}</td>
                  <td className="g-td-muted">{p.returnedAt ? <span className="g-badge g-badge-gray">Returned</span> : new Date(p.createdAt).toLocaleDateString("en-GB")}</td>
                  <td>{open && !p.returnedAt && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => giveBack(p)} disabled={busy} aria-label={`Return ${p.name} to stock`}><Undo2 size={15} /> Return</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
