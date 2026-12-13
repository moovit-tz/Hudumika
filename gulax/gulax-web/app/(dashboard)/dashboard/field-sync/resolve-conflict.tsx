"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { NumberInput } from "@/components/ui/number-input"

/** Discard, retry as captured, or (for a meter reading) retry as a meter replacement. */
export function ResolveConflict({ id, meter }: { id: string; meter: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [replaced, setReplaced] = useState(false)
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const action = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ?? "retry"
    setBusy(true); setError("")
    const override = meter && replaced ? { replacement: true, old_meter_final: Number(f.get("old_final")) } : undefined
    const r = await fetch(`/api/specialist/field-sync/${id}/resolve`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, note: f.get("note"), override }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setError(d.error ?? "Couldn't resolve it"); return }
    if (d.status === "conflict") { setError(`Still refused: ${d.result?.error ?? "check the details"}`); return }
    router.refresh()
  }
  return (
    <form onSubmit={submit} style={{ display: "grid", gap: 6, minWidth: 220 }}>
      {meter && (
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          <input type="checkbox" checked={replaced} onChange={e => setReplaced(e.target.checked)} /> The meter was replaced
        </label>)}
      {meter && replaced && <NumberInput name="old_final" min="0" step="0.1" required placeholder="Old meter's final reading" aria-label="Old meter's final reading" className="g-input" />}
      <input name="note" required minLength={3} maxLength={1000} placeholder="Why" aria-label="Why" className="g-input" />
      <span style={{ display: "flex", gap: 6 }}>
        <button className="g-btn g-btn-primary g-btn-sm" value="retry" disabled={busy}>Apply</button>
        <button className="g-btn g-btn-ghost g-btn-sm" value="discard" disabled={busy}>Discard</button>
      </span>
      {error && <span role="alert" style={{ color: "var(--st-red)", fontSize: 12 }}>{error}</span>}
    </form>
  )
}
