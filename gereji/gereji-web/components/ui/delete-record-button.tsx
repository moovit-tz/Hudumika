"use client"

/**
 * Delete / cancel / archive for any Gulax record, confirmed in place (no
 * browser dialog). The API decides what "delete" means for the record: a
 * record with history or money is kept and refused with a reason (shown here),
 * or the caller passes a cancel/archive endpoint instead of DELETE.
 */
import { useState } from "react"
import { useRouter } from "next/navigation"
import { Trash2 } from "lucide-react"

export function DeleteRecordButton({
  endpoint, method = "DELETE", body, label = "Delete", confirmText, doneHref, askReason = false, reasonField = "reason", size = "sm", onDone,
}: {
  endpoint: string
  method?: "DELETE" | "POST" | "PATCH"
  body?: Record<string, unknown>
  label?: string
  confirmText?: string
  /** Where to go afterwards; omit to stay and refresh. */
  doneHref?: string
  /** Ask for a reason, sent as `reason`. */
  askReason?: boolean
  /** Body key the reason is sent as (default `reason`). */
  reasonField?: string
  size?: "sm" | "md"
  onDone?: () => void
}) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const sm = size === "sm" ? " g-btn-sm" : ""

  async function run() {
    if (askReason && !reason.trim()) { setError("Give a reason."); return }
    setBusy(true); setError("")
    const payload = body || askReason ? { ...(body ?? {}), ...(askReason ? { [reasonField]: reason.trim() } : {}) } : undefined
    const res = await fetch(endpoint, {
      method,
      headers: payload ? { "Content-Type": "application/json" } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
    })
    const d = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) { setError(d.error ?? d.message ?? `Could not ${label.toLowerCase()} (${res.status})`); return }
    setConfirming(false)
    onDone?.()
    if (doneHref) router.push(doneHref)
    router.refresh()
  }

  if (!confirming) {
    return (
      <span style={{ display: "inline-flex", flexDirection: "column", gap: 4 }}>
        <button type="button" className={`g-btn g-btn-ghost${sm}`} style={{ color: "#dc2626" }} onClick={() => setConfirming(true)}>
          <Trash2 size={13} /> {label}
        </button>
        {error && <span role="alert" style={{ color: "#dc2626", fontSize: 12 }}>{error}</span>}
      </span>
    )
  }
  return (
    <span role="group" aria-label={`Confirm ${label.toLowerCase()}`} style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
      <span style={{ fontSize: 12 }}>{confirmText ?? `${label} this record?`}</span>
      {askReason && (
        <input className="g-input" style={{ minWidth: 180, height: 30 }} placeholder="Reason" aria-label="Reason" value={reason} onChange={e => setReason(e.target.value)} />
      )}
      <button type="button" className={`g-btn g-btn-danger${sm}`} disabled={busy} onClick={run}>{busy ? "Working…" : `Yes, ${label.toLowerCase()}`}</button>
      <button type="button" className={`g-btn g-btn-ghost${sm}`} disabled={busy} onClick={() => { setConfirming(false); setError("") }}>Keep</button>
      {error && <span role="alert" style={{ color: "#dc2626", fontSize: 12, flexBasis: "100%" }}>{error}</span>}
    </span>
  )
}
