"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { CheckCircle2 } from "lucide-react"

export function ApproveLoan({ id }: { id: string }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function approve() {
    setBusy(true); setError("")
    const r = await fetch(`/api/financing/${id}/approve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setError(d.error ?? "Couldn't approve"); setConfirming(false); return }
    router.refresh()
  }
  return (
    <div style={{ display: "grid", gap: 6, justifyItems: "end" }}>
      {confirming
        ? <span style={{ display: "flex", gap: 8 }}>
            <button type="button" className="g-btn g-btn-primary" disabled={busy} onClick={approve}><CheckCircle2 size={15} /> {busy ? "Approving…" : "Yes, approve"}</button>
            <button type="button" className="g-btn g-btn-ghost" onClick={() => setConfirming(false)}>Cancel</button>
          </span>
        : <button type="button" className="g-btn g-btn-primary" onClick={() => setConfirming(true)}><CheckCircle2 size={15} /> Approve</button>}
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
    </div>
  )
}
