"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"

const RELEASE_TYPES: [string, string][] = [["EASA_FORM_1", "EASA Form 1"], ["FAA_8130_3", "FAA 8130-3"], ["UK_CAA_FORM_1", "UK CAA Form 1"], ["TCCA_FORM_ONE", "TCCA Form One"], ["CASA_FORM_1", "CASA Form 1"], ["ANAC_F100", "ANAC F-100"]]

async function post(path: string, body: unknown) {
  const r = await fetch(`/api/specialist/anga/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const d = await r.json().catch(() => ({}))
  return { ok: r.ok, status: r.status, d }
}

export function NewComponentJob({ units }: { units: { id: string; label: string }[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  return (
    <form className="g-card" style={{ display: "grid", gap: 10, padding: 16 }} onSubmit={async e => {
      e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true); setError("")
      const r = await post("component-jobs", { stock_unit_id: f.get("unit"), work_type: f.get("type"), work_scope: f.get("scope") })
      setBusy(false)
      if (!r.ok) { setError(r.d.error ?? "Couldn't open the job"); return }
      router.push(`/dashboard/anga/component-jobs/${r.d.job.id}`)
    }}>
      <strong>Open a component job</strong>
      {units.length === 0 ? <span className="g-td-sm">No stock units on record.</span> : <>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Unit</span><select name="unit" className="g-input" required>{units.map(u => <option key={u.id} value={u.id}>{u.label}</option>)}</select></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Work</span>
          <select name="type" className="g-input" defaultValue="repair"><option value="inspection">Inspection</option><option value="test">Test</option><option value="repair">Repair</option><option value="overhaul">Overhaul</option><option value="modification">Modification</option></select></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Scope (manual reference and tasks)</span><textarea name="scope" required minLength={5} rows={3} className="g-input" /></label>
        {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
        <div><button className="g-btn g-btn-primary" disabled={busy}>Open job</button></div>
      </>}
    </form>
  )
}

export function GrantAuthorisation({ users }: { users: { id: string; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  if (!open) return <div style={{ padding: "0 16px 16px" }}><button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setOpen(true)}>Grant an authorisation</button></div>
  return (
    <form style={{ display: "grid", gap: 8, padding: "0 16px 16px" }} onSubmit={async e => {
      e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true); setError("")
      const chapters = String(f.get("chapters") ?? "").split(",").map(s => s.trim()).filter(Boolean)
      const r = await post("certifying-staff", { user_id: f.get("user"), authorisation_ref: f.get("ref"), release_types: f.getAll("types"), ata_chapters: chapters, valid_from: f.get("from"), valid_to: f.get("to") })
      setBusy(false)
      if (!r.ok) { setError(r.d.error ?? "Couldn't grant it"); return }
      setOpen(false); router.refresh()
    }}>
      <select name="user" className="g-input" required aria-label="Engineer">{users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
      <input name="ref" required minLength={3} placeholder="Authorisation number" aria-label="Authorisation number" className="g-input g-mono" />
      <fieldset style={{ border: 0, margin: 0, padding: 0, display: "flex", gap: 10, flexWrap: "wrap" }}><legend className="g-label">May sign</legend>
        {RELEASE_TYPES.map(([v, l]) => <label key={v} style={{ fontSize: 13 }}><input type="checkbox" name="types" value={v} defaultChecked={v === "EASA_FORM_1"} /> {l}</label>)}</fieldset>
      <input name="chapters" placeholder="ATA chapters, e.g. 29, 32 (blank = all)" aria-label="ATA chapters" className="g-input" pattern="^\s*(\d{2}\s*(,\s*\d{2}\s*)*)?$" />
      <span style={{ display: "flex", gap: 8 }}>
        <input name="from" type="date" required aria-label="Valid from" defaultValue={new Date().toISOString().slice(0, 10)} className="g-input" />
        <input name="to" type="date" required aria-label="Valid until" className="g-input" />
      </span>
      {error && <span role="alert" style={{ color: "var(--st-red)", fontSize: 12 }}>{error}</span>}
      <span style={{ display: "flex", gap: 8 }}><button className="g-btn g-btn-primary g-btn-sm" disabled={busy}>Grant</button><button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(false)}>Cancel</button></span>
    </form>
  )
}

/** Findings, completion and release on one job. A blocked release shows every reason. */
export function JobActions({ id, status, findings }: { id: string; status: string; findings: { id: string; description: string; status: string }[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string; reasons?: string[] } | null>(null)
  async function run(path: string, body: unknown, done: string) {
    setBusy(true); setMsg(null)
    const r = await post(`component-jobs/${id}/${path}`, body)
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: r.d.error ?? (r.d.reasons ? "Release refused:" : "Refused"), reasons: r.d.reasons }); router.refresh(); return }
    setMsg({ ok: true, text: done }); router.refresh()
  }
  if (status === "released") return null
  const open = findings.filter(f => f.status === "open")
  return (
    <section className="g-card" style={{ padding: 16, display: "grid", gap: 12 }} aria-label="Job actions">
      {open.map(f => (
        <form key={f.id} style={{ display: "grid", gap: 6 }} onSubmit={e => { e.preventDefault(); const d = new FormData(e.currentTarget); void run(`findings/${f.id}/rectify`, { rectification: d.get("fix") }, "Finding closed.") }}>
          <span><span className="g-badge g-badge-red">Open</span> {f.description}</span>
          <span style={{ display: "flex", gap: 6 }}><input name="fix" required minLength={5} placeholder="What was done to rectify it" aria-label={`Rectification for ${f.description}`} className="g-input" style={{ flex: 1 }} />
            <button className="g-btn g-btn-outline g-btn-sm" disabled={busy}>Close finding</button></span>
        </form>))}
      <form style={{ display: "flex", gap: 6 }} onSubmit={e => { e.preventDefault(); const d = new FormData(e.currentTarget); void run("findings", { description: d.get("desc") }, "Finding raised."); e.currentTarget.reset() }}>
        <input name="desc" required minLength={3} placeholder="Raise a finding" aria-label="New finding" className="g-input" style={{ flex: 1 }} />
        <button className="g-btn g-btn-ghost g-btn-sm" disabled={busy}>Raise</button>
      </form>
      {status === "open" && <div><button type="button" className="g-btn g-btn-outline" disabled={busy} onClick={() => run("complete", {}, "Work recorded as complete. Another certifying engineer must release it.")}>I&apos;ve completed the work</button></div>}
      {status === "work_complete" && (
        <form style={{ display: "grid", gap: 8 }} onSubmit={e => { e.preventDefault(); const d = new FormData(e.currentTarget); void run("release", { release_type: d.get("type"), form_number: d.get("form"), remarks: d.get("remarks") || undefined }, "Released to service; certificate recorded.") }}>
          <strong>Release to service</strong>
          <select name="type" className="g-input" aria-label="Release certificate">{RELEASE_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <input name="form" required minLength={2} placeholder="Certificate / tracking number" aria-label="Certificate number" className="g-input g-mono" />
          <input name="remarks" placeholder="Remarks (block 12)" aria-label="Remarks" className="g-input" />
          <div><button className="g-btn g-btn-primary" disabled={busy}>Sign and release</button></div>
        </form>)}
      {msg && <div role={msg.ok ? "status" : "alert"} style={{ color: msg.ok ? "var(--st-green)" : "var(--st-red)" }}>{msg.text}
        {msg.reasons && <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{msg.reasons.map(r => <li key={r}>{r}</li>)}</ul>}</div>}
    </section>
  )
}
