"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { CalendarPlus } from "lucide-react"

/** Applies the industry's standard service plan to a machine (gereji-api apply-template). */
export function StartServicePlan({ assetId, industryKey }: { assetId: string; industryKey: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  async function start() {
    setBusy(true); setErr("")
    const res = await fetch(`/api/gereji-v2/service-plans/assets/${assetId}/apply-template`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ industry_key: industryKey }),
    }).catch(() => null)
    setBusy(false)
    if (!res?.ok) { const d = await res?.json().catch(() => ({})); setErr(d?.error ?? "Couldn't start the service plan"); return }
    router.refresh()
  }
  return (
    <div style={{ display: "grid", gap: 6 }}>
      <button type="button" className="g-btn g-btn-primary g-btn-sm" style={{ justifySelf: "start" }} onClick={start} disabled={busy}>
        <CalendarPlus size={14} /> {busy ? "Starting…" : "Start the standard service plan"}
      </button>
      <p className="g-td-sm" style={{ margin: 0 }}>Uses this industry&apos;s standard intervals, counted from today and the current meter reading. They are a starting point: adjust them to the manufacturer&apos;s schedule.</p>
      {err && <p role="alert" className="g-td-sm" style={{ margin: 0, color: "#b91c1c" }}>{err}</p>}
    </div>
  )
}
