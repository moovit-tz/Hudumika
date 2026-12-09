"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, Save } from "lucide-react"

export type BookingFormData = {
  customer_id: string
  asset_id: string
  industry_key: string
  tasks: string
  preferred_date: string
  assigned_provider_id: string
  internal_notes: string
}

type Opt = { value: string; label: string }

function localInput(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? "" : new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

/** New and edit share this form. On edit the customer, asset and industry are fixed. */
export function BookingForm({
  mode, bookingId, initial, customers, assets, industries, team,
}: {
  mode: "new" | "edit"
  bookingId?: string
  initial: Partial<BookingFormData> & { preferred_date_iso?: string | null }
  customers: Opt[]
  assets: { id: string; label: string; ownerId: string | null }[]
  industries: Opt[]
  team: Opt[]
}) {
  const router = useRouter()
  const [f, setF] = useState<BookingFormData>({
    customer_id: initial.customer_id ?? "",
    asset_id: initial.asset_id ?? "",
    industry_key: initial.industry_key ?? industries[0]?.value ?? "cars",
    tasks: initial.tasks ?? "",
    preferred_date: localInput(initial.preferred_date_iso),
    assigned_provider_id: initial.assigned_provider_id ?? "",
    internal_notes: initial.internal_notes ?? "",
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const set = (k: keyof BookingFormData) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF(s => ({ ...s, [k]: e.target.value, ...(k === "customer_id" ? { asset_id: "" } : {}) }))

  const customerAssets = useMemo(
    () => assets.filter(a => !f.customer_id || a.ownerId === f.customer_id || a.ownerId === null),
    [assets, f.customer_id],
  )

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError("")
    const tasks = f.tasks.split("\n").map(t => t.trim()).filter(t => t.length >= 2).map(title => ({ title }))
    if (mode === "new" && (!f.customer_id || !f.asset_id)) { setError("Choose the customer and the asset."); return }
    if (tasks.length === 0) { setError("Add at least one task, one per line."); return }
    const preferred = f.preferred_date ? new Date(f.preferred_date).toISOString() : null
    const body = mode === "new"
      ? { customer_id: f.customer_id, asset_id: f.asset_id, industry_key: f.industry_key, requested_tasks: tasks, preferred_date: preferred, assigned_provider_id: f.assigned_provider_id || null }
      : { requested_tasks: tasks, preferred_date: preferred, assigned_provider_id: f.assigned_provider_id || null, internal_notes: f.internal_notes || null }
    setSaving(true)
    const res = await fetch(mode === "new" ? "/api/gereji-v2/bookings" : `/api/gereji-v2/bookings/${bookingId}`, {
      method: mode === "new" ? "POST" : "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    const d = await res.json().catch(() => ({}))
    setSaving(false)
    if (!res.ok) { setError(d.error ?? `Could not save (${res.status})`); return }
    router.push("/dashboard/fundi")
    router.refresh()
  }

  const locked = mode === "edit"
  return (
    <form onSubmit={submit} className="g-card" style={{ maxWidth: 820, display: "grid", gap: 16 }}>
      <Link href="/dashboard/fundi" className="g-btn g-btn-ghost g-btn-sm" style={{ justifySelf: "start" }}><ArrowLeft size={14} /> Back to bookings</Link>
      {error && <div className="g-alert" role="alert" style={{ background: "rgba(220,38,38,0.12)", color: "#b91c1c" }}>{error}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 14 }}>
        <div className="g-form-group">
          <label className="g-label" htmlFor="bk-customer">Customer *</label>
          <select id="bk-customer" className="g-select" value={f.customer_id} onChange={set("customer_id")} disabled={locked}>
            <option value="">Choose…</option>
            {customers.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div className="g-form-group">
          <label className="g-label" htmlFor="bk-asset">Asset *</label>
          <select id="bk-asset" className="g-select" value={f.asset_id} onChange={set("asset_id")} disabled={locked}>
            <option value="">Choose…</option>
            {customerAssets.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
          {!locked && customerAssets.length === 0 && (
            <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>No assets for this customer. <Link href="/dashboard/assets/new">Register one</Link>.</div>
          )}
        </div>
        <div className="g-form-group">
          <label className="g-label" htmlFor="bk-industry">Industry</label>
          <select id="bk-industry" className="g-select" value={f.industry_key} onChange={set("industry_key")} disabled={locked}>
            {industries.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div className="g-form-group">
          <label className="g-label" htmlFor="bk-date">Preferred date</label>
          <input id="bk-date" type="datetime-local" className="g-input" value={f.preferred_date} onChange={set("preferred_date")} />
        </div>
        <div className="g-form-group">
          <label className="g-label" htmlFor="bk-assign">Assign to</label>
          <select id="bk-assign" className="g-select" value={f.assigned_provider_id} onChange={set("assigned_provider_id")}>
            <option value="">Not assigned yet</option>
            {team.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div className="g-form-group" style={{ gridColumn: "1 / -1" }}>
          <label className="g-label" htmlFor="bk-tasks">Tasks * <span style={{ fontWeight: 400, color: "var(--g-text-muted)" }}>(one per line)</span></label>
          <textarea id="bk-tasks" className="g-textarea" rows={5} value={f.tasks} onChange={set("tasks")} placeholder={"Engine oil and filter change\nBrake pad inspection"} />
        </div>
        {mode === "edit" && (
          <div className="g-form-group" style={{ gridColumn: "1 / -1" }}>
            <label className="g-label" htmlFor="bk-notes">Workshop notes <span style={{ fontWeight: 400, color: "var(--g-text-muted)" }}>(not shown to the customer)</span></label>
            <textarea id="bk-notes" className="g-textarea" rows={3} value={f.internal_notes} onChange={set("internal_notes")} />
          </div>
        )}
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Link href="/dashboard/fundi" className="g-btn g-btn-ghost">Cancel</Link>
        <button type="submit" className="g-btn g-btn-primary" disabled={saving}><Save size={14} /> {saving ? "Saving…" : mode === "new" ? "Create booking" : "Save changes"}</button>
      </div>
    </form>
  )
}
