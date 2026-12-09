"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Printer, FileText, Receipt, Pencil, X } from "lucide-react"
import Link from "next/link"
import { NEXT_STAGES, STAGE_LABEL, type HudumikaStage } from "@/lib/data/job-status"

/**
 * A job card moves through Hudumika's stages (received → … → delivered, or
 * cancelled); the buttons offer exactly the moves Hudumika accepts.
 * "Create invoice" raises the FinOps sales invoice for the card's labour and
 * parts in one step.
 */
export function JobCardActions({ job, openLines, claims = [], components = [] }: {
  job: { id: string; stage: HudumikaStage; invoiced: boolean; vehicleId?: string }
  openLines: { id: string; description: string }[]
  /** Open warranty claims for this vehicle, and the components fitted to its passport. */
  claims?: { id: string; label: string }[]
  components?: { id: string; label: string }[]
}) {
  const jobUrl = `/dashboard/jobcards/${job.id}`
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [itemType, setItemType] = useState("labour")
  const [itemDesc, setItemDesc] = useState("")
  const [itemQty, setItemQty] = useState("1")
  const [itemPrice, setItemPrice] = useState("")
  const [chargeTo, setChargeTo] = useState("customer")
  const [claimId, setClaimId] = useState("")
  const [componentId, setComponentId] = useState("")

  const closed = job.stage === "delivered" || job.stage === "cancelled"
  const forward = NEXT_STAGES[job.stage].filter(s => s !== "cancelled")
  const canCancel = NEXT_STAGES[job.stage].includes("cancelled") && !job.invoiced

  async function call(key: string, url: string, init: RequestInit): Promise<boolean> {
    setBusy(key); setError(null)
    try {
      const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init })
      if (!res.ok) {
        setError(await res.json().then((b: { error?: string }) => b.error ?? null).catch(() => null) ?? "That didn't work. Try again.")
        return false
      }
      router.refresh()
      return true
    } finally {
      setBusy(null)
    }
  }

  const moveTo = (stage: HudumikaStage) =>
    call(stage, `/api/jobcards/${job.id}`, { method: "PATCH", body: JSON.stringify({ status: stage }) })

  async function cancel() {
    if (!confirm("Cancel this job card? It stays in the vehicle's history.")) return
    await moveTo("cancelled")
  }

  const createInvoice = () => call("bill", `/api/jobcards/${job.id}/bill`, { method: "POST" })

  async function addItem(e: React.FormEvent) {
    e.preventDefault()
    const ok = await call("item", `/api/jobcards/${job.id}/items`, {
      method: "POST",
      body: JSON.stringify({ type: itemType, description: itemDesc, quantity: Number(itemQty), unitPrice: Number(itemPrice),
        chargeTo, warrantyClaimId: chargeTo === "warranty" ? claimId || undefined : undefined, componentId: componentId || undefined }),
    })
    if (ok) { setItemDesc(""); setItemPrice(""); setItemQty("1"); setChargeTo("customer"); setClaimId(""); setComponentId("") }
  }

  const removeItem = (lineId: string) =>
    call(`rm-${lineId}`, `/api/jobcards/${job.id}/items?lineId=${encodeURIComponent(lineId)}`, { method: "DELETE" })

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="g-card">
        <div className="g-card-title" style={{ marginBottom: 12 }}>Actions</div>
        {error && <div role="alert" style={{ marginBottom: 8, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
        {!closed && (
          <Link href={`${jobUrl}/edit`} className="g-btn g-btn-outline g-btn-sm" style={{ width: "100%", justifyContent: "center", marginBottom: 8 }}>
            <Pencil size={13} /> Edit Job Card
          </Link>
        )}
        {!closed && !job.invoiced && job.vehicleId && (
          <Link href={`/dashboard/estimates/new?jobCardId=${job.id}&vehicleId=${job.vehicleId}`} className="g-btn g-btn-outline g-btn-sm" style={{ width: "100%", justifyContent: "center", marginBottom: 8 }}>
            <FileText size={13} /> Supplementary estimate
          </Link>
        )}
        {forward.map(stage => (
          <button key={stage} className="g-btn g-btn-primary" style={{ width: "100%", justifyContent: "center", marginBottom: 8 }}
            onClick={() => moveTo(stage)} disabled={busy !== null}>
            {busy === stage ? "Updating…" : `Move to ${STAGE_LABEL[stage]}`}
          </button>
        ))}
        {canCancel && (
          <button className="g-btn g-btn-ghost g-btn-sm" style={{ width: "100%", justifyContent: "center" }} onClick={cancel} disabled={busy !== null}>
            Cancel job card
          </button>
        )}
        {closed && (
          <div style={{ fontSize: 13, color: "var(--g-text-muted)", textAlign: "center" }}>
            This job card is {STAGE_LABEL[job.stage].toLowerCase()}.
          </div>
        )}
      </div>

      <div className="g-card">
        <div className="g-card-title" style={{ marginBottom: 12 }}>Documents</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <a href={`${jobUrl}/booking`} className="g-btn g-btn-outline g-btn-sm" style={{ justifyContent: "flex-start" }}>
            <Printer size={14} /> Vehicle Booking Form
          </a>
          {!job.invoiced && job.stage !== "cancelled" && (
            <button className="g-btn g-btn-outline g-btn-sm" style={{ justifyContent: "flex-start" }} onClick={createInvoice} disabled={busy !== null}>
              <Receipt size={14} /> {busy === "bill" ? "Creating invoice…" : "Create Invoice"}
            </button>
          )}
          <a href={`/dashboard/estimates/new?jobCardId=${job.id}&vehicleId=${job.vehicleId}`} className="g-btn g-btn-ghost g-btn-sm" style={{ justifyContent: "flex-start" }}>
            <FileText size={14} /> Create Quote
          </a>
        </div>
      </div>

      {!closed && (
        <div className="g-card">
          <div className="g-card-title" style={{ marginBottom: 12 }}>Add Work Item</div>
          <form onSubmit={addItem} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <select className="g-select" value={itemType} onChange={e => setItemType(e.target.value)} aria-label="Item type">
              <option value="labour">Labour</option>
              <option value="part">Part</option>
              <option value="sublet">Sublet</option>
              <option value="other">Other</option>
            </select>
            <input className="g-input" placeholder="Description *" required aria-label="Description"
              value={itemDesc} onChange={e => setItemDesc(e.target.value)} />
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <input className="g-input" placeholder="Qty" type="number" min="0.1" step="0.1" aria-label="Quantity"
                value={itemQty} onChange={e => setItemQty(e.target.value)} />
              <input className="g-input" placeholder="Unit Price" type="number" step="0.01" min="0" required aria-label="Unit price"
                value={itemPrice} onChange={e => setItemPrice(e.target.value)} />
            </div>
            <select className="g-select" value={chargeTo} onChange={e => setChargeTo(e.target.value)} aria-label="Charged to">
              <option value="customer">Charge the customer</option>
              <option value="warranty" disabled={claims.length === 0}>Warranty{claims.length === 0 ? " (raise a claim first)" : ""}</option>
              <option value="goodwill">Goodwill (no charge)</option>
              <option value="internal">Internal</option>
            </select>
            {chargeTo === "warranty" && (
              <select className="g-select" value={claimId} onChange={e => setClaimId(e.target.value)} aria-label="Warranty claim" required>
                <option value="">Which claim…</option>{claims.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>)}
            {components.length > 0 && (
              <select className="g-select" value={componentId} onChange={e => setComponentId(e.target.value)} aria-label="Done on component">
                <option value="">Whole vehicle / vessel</option>{components.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>)}
            {chargeTo !== "customer" && <span style={{ fontSize: 12, color: "var(--g-text-muted)" }}>Kept off the customer&apos;s invoice.</span>}
            <button type="submit" className="g-btn g-btn-outline" disabled={busy !== null}>
              {busy === "item" ? "Adding…" : "+ Add Item"}
            </button>
          </form>
          {openLines.length > 0 && (
            <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>Not yet invoiced</div>
              {openLines.map(l => (
                <div key={l.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 13 }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.description}</span>
                  <button className="g-btn g-btn-ghost g-btn-sm" aria-label={`Remove ${l.description}`} onClick={() => removeItem(l.id)} disabled={busy !== null}>
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
