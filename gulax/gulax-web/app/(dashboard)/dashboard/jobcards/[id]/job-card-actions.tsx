"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Printer, FileText, Receipt, Pencil, X } from "lucide-react"
import Link from "next/link"
import { NEXT_STAGES, STAGE_LABEL, type HudumikaStage } from "@/lib/data/job-status"
import { NumberInput } from "@/components/ui/number-input"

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
      body: JSON.stringify({
        type: itemType,
        description: itemDesc,
        quantity: Number(itemQty),
        unitPrice: Number(itemPrice),
        chargeTo,
        warrantyClaimId: chargeTo === "warranty" ? claimId || undefined : undefined,
        componentId: componentId || undefined,
      }),
    })
    if (ok) {
      setItemDesc("")
      setItemPrice("")
      setItemQty("1")
      setChargeTo("customer")
      setClaimId("")
      setComponentId("")
    }
  }

  const removeItem = (lineId: string) =>
    call(`rm-${lineId}`, `/api/jobcards/${job.id}/items?lineId=${encodeURIComponent(lineId)}`, { method: "DELETE" })

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Unified Stage Control & Compact 2-Column Action Keys */}
      <div className="g-card">
        <div className="g-card-header">
          <h2 className="g-card-title">Actions &amp; Documents</h2>
        </div>

        {error && <div role="alert" style={{ marginBottom: 10, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}

        <div className="jcd-stage-btns">
          {forward.map(stage => (
            <button
              key={stage}
              type="button"
              className="g-btn g-btn-primary"
              style={{ width: "100%", justifyContent: "center" }}
              onClick={() => moveTo(stage)}
              disabled={busy !== null}
            >
              {busy === stage ? "Updating…" : `Move to ${STAGE_LABEL[stage]}`}
            </button>
          ))}

          {closed && (
            <div style={{ fontSize: 13, color: "var(--g-text-muted)", textAlign: "center", padding: "4px 0" }}>
              This job card is {STAGE_LABEL[job.stage].toLowerCase()}.
            </div>
          )}
        </div>

        <div className="jcd-doc-grid">
          {!closed && (
            <Link href={`${jobUrl}/edit`} className="g-btn g-btn-outline g-btn-sm" style={{ justifyContent: "center" }}>
              <Pencil size={13} /> Edit
            </Link>
          )}

          <Link href={`${jobUrl}/booking`} className="g-btn g-btn-outline g-btn-sm" style={{ justifyContent: "center" }}>
            <Printer size={13} /> Booking Form
          </Link>

          <Link
            href={`/dashboard/estimates/new?jobCardId=${job.id}&vehicleId=${job.vehicleId ?? ""}`}
            className="g-btn g-btn-outline g-btn-sm"
            style={{ justifyContent: "center" }}
          >
            <FileText size={13} /> {!closed && !job.invoiced && job.vehicleId ? "Estimate" : "Quote"}
          </Link>

          {!job.invoiced && job.stage !== "cancelled" && (
            <button
              type="button"
              className="g-btn g-btn-outline g-btn-sm"
              style={{ justifyContent: "center" }}
              onClick={createInvoice}
              disabled={busy !== null}
            >
              <Receipt size={13} /> {busy === "bill" ? "Billing…" : "Create Invoice"}
            </button>
          )}

          {canCancel && (
            <button
              type="button"
              className="g-btn g-btn-ghost g-btn-sm jcd-span-full"
              style={{ justifyContent: "center", color: "var(--st-red)" }}
              onClick={cancel}
              disabled={busy !== null}
            >
              Cancel job card
            </button>
          )}
        </div>
      </div>

      {/* Add Work Item */}
      {!closed && (
        <div className="g-card">
          <div className="g-card-header">
            <h2 className="g-card-title">Add Work Item</h2>
          </div>
          <form onSubmit={addItem} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1.35fr", gap: 8 }}>
              <select className="g-select" value={itemType} onChange={e => setItemType(e.target.value)} aria-label="Item type">
                <option value="labour">Labour</option>
                <option value="part">Part</option>
                <option value="sublet">Sublet</option>
                <option value="other">Other</option>
              </select>
              <select className="g-select" value={chargeTo} onChange={e => setChargeTo(e.target.value)} aria-label="Charged to">
                <option value="customer">Bill customer</option>
                <option value="warranty" disabled={claims.length === 0}>
                  Warranty{claims.length === 0 ? " (none)" : ""}
                </option>
                <option value="goodwill">Goodwill</option>
                <option value="internal">Internal</option>
              </select>
            </div>

            <input
              className="g-input"
              placeholder="Work description *"
              required
              aria-label="Description"
              value={itemDesc}
              onChange={e => setItemDesc(e.target.value)}
            />

            <div style={{ display: "grid", gridTemplateColumns: "0.8fr 1.2fr", gap: 8 }}>
              <NumberInput
                className="g-input"
                placeholder="Qty"
                min="0.1"
                step="0.1"
                aria-label="Quantity"
                value={itemQty}
                onChange={e => setItemQty(e.target.value)}
              />
              <NumberInput
                className="g-input"
                placeholder="Unit Price *"
                step="0.01"
                min="0"
                required
                aria-label="Unit price"
                value={itemPrice}
                onChange={e => setItemPrice(e.target.value)}
              />
            </div>

            {chargeTo === "warranty" && (
              <select className="g-select" value={claimId} onChange={e => setClaimId(e.target.value)} aria-label="Warranty claim" required>
                <option value="">Which warranty claim…</option>
                {claims.map(c => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
            )}

            {components.length > 0 && (
              <select className="g-select" value={componentId} onChange={e => setComponentId(e.target.value)} aria-label="Done on component">
                <option value="">Whole vehicle / vessel</option>
                {components.map(c => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
            )}

            {chargeTo !== "customer" && (
              <span style={{ fontSize: 12, color: "var(--g-text-muted)" }}>Kept off the customer&apos;s invoice.</span>
            )}

            <button type="submit" className="g-btn g-btn-outline" disabled={busy !== null}>
              {busy === "item" ? "Adding…" : "+ Add Work Item"}
            </button>
          </form>

          {openLines.length > 0 && (
            <div className="jcd-open-lines">
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--g-text-muted)" }}>
                Not yet invoiced ({openLines.length})
              </div>
              {openLines.map(l => (
                <div key={l.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 12.5 }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.description}</span>
                  <button
                    type="button"
                    className="g-btn g-btn-ghost g-btn-sm"
                    aria-label={`Remove ${l.description}`}
                    onClick={() => removeItem(l.id)}
                    disabled={busy !== null}
                  >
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
