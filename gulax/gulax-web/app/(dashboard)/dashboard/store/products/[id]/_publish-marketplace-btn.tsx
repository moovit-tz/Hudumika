"use client"

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Store } from "lucide-react"

type ListingInfo = {
  id: string
  visibility: string
  moderation_status: string
  allow_rental: boolean
  delivery_modes: string[]
}

export function PublishMarketplaceButton({ productId, productName }: { productId: string; productName: string }) {
  const [open, setOpen] = useState(false)
  const [listing, setListing] = useState<ListingInfo | null>(null)
  const [allowRental, setAllowRental] = useState(false)
  const [deliveryModes, setDeliveryModes] = useState<string[]>(["collection", "tuma_parcel"])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")

  async function loadCurrent() {
    const r = await fetch("/api/marketplace/listings?mine=true&page_size=100").then(res => (res.ok ? res.json() : null)).catch(() => null)
    const found = (r?.listings ?? []).find((l: any) => l.product_id === productId) ?? null
    setListing(found)
    if (found) {
      setAllowRental(Boolean(found.allow_rental))
      if (Array.isArray(found.delivery_modes) && found.delivery_modes.length > 0) setDeliveryModes(found.delivery_modes)
    }
  }

  useEffect(() => {
    if (open) loadCurrent()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  function toggleMode(m: string) {
    setDeliveryModes(prev => (prev.includes(m) ? prev.filter(x => x !== m) : [...prev, m]))
  }

  async function publish() {
    setBusy(true); setErr(""); setMsg("")
    const res = await fetch("/api/marketplace/listings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        product_id: productId,
        visibility: "internal_marketplace",
        allow_rental: allowRental,
        delivery_modes: deliveryModes.length > 0 ? deliveryModes : ["collection"],
      }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    setBusy(false)
    if (!res?.ok) { setErr(data?.error || "Could not publish to shared marketplace."); return }
    setMsg("Published to Shared Marketplace.")
    await loadCurrent()
  }

  async function runAction(action: "pause" | "resume" | "withdraw") {
    if (!listing) return
    setBusy(true); setErr(""); setMsg("")
    const res = await fetch(`/api/marketplace/listings/${listing.id}/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    setBusy(false)
    if (!res?.ok) { setErr(data?.error || `Could not ${action} listing.`); return }
    setMsg(`Listing ${action}d.`)
    await loadCurrent()
  }

  return (
    <>
      <button
        type="button"
        className="g-btn g-btn-outline g-btn-sm spd-tool-btn"
        onClick={() => { setErr(""); setMsg(""); setOpen(true) }}
      >
        <Store size={14} />
        <span>Marketplace</span>
      </button>

      {open && typeof document !== "undefined" && createPortal(
        <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) setOpen(false) }}>
          <div className="g-modal" style={{ width: "min(480px, 94vw)" }} role="dialog" aria-modal="true" aria-label="Shared Marketplace Publishing">
            <div className="g-modal-header">
              <div className="g-modal-title">Shared Marketplace · {productName}</div>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(false)}>✕</button>
            </div>
            <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
              {(msg || err) && (
                <div style={{ padding: "8px 10px", borderRadius: 8, fontSize: 12.5, background: err ? "color-mix(in srgb, var(--st-red, #b02840) 12%, transparent)" : "color-mix(in srgb, var(--g-brand) 12%, transparent)" }}>
                  {err || msg}
                </div>
              )}
              <div style={{ fontSize: 13, color: "var(--g-text-muted)" }}>
                Current status:{" "}
                <strong style={{ color: "var(--g-text)" }}>
                  {listing ? `${listing.visibility.replace(/_/g, " ")} (${listing.moderation_status})` : "Not published"}
                </strong>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <input type="checkbox" checked={allowRental} onChange={e => setAllowRental(e.target.checked)} />
                  Allow rental / daily hire enquiries
                </label>
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 4 }}>
                  {(["collection", "tuma_parcel", "seller_delivery"] as const).map(m => (
                    <label key={m} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <input type="checkbox" checked={deliveryModes.includes(m)} onChange={() => toggleMode(m)} />
                      {m.replace(/_/g, " ")}
                    </label>
                  ))}
                </div>
              </div>
            </div>
            <div className="g-modal-footer" style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              {listing && listing.moderation_status === "approved" && listing.visibility !== "private" && (
                <>
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={() => runAction("pause")}>Pause</button>
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={() => runAction("withdraw")}>Withdraw</button>
                </>
              )}
              {listing && listing.moderation_status === "paused" && (
                <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy} onClick={() => runAction("resume")}>Resume Listing</button>
              )}
              <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy} onClick={publish}>
                {listing ? "Update Listing" : "Publish to Marketplace"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
