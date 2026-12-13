"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { NumberInput } from "@/components/ui/number-input"

async function post(path: string, body: unknown) {
  const r = await fetch(`/api/stock-trace/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error ?? "Something went wrong")
  return d
}
const box = { display: "grid", gap: 10, padding: 16 } as const
const CHANNELS: [string, string][] = [["phone", "Phone"], ["sms", "SMS"], ["email", "Email"], ["in_person", "In person"]]

type Props = { id: string; manager: boolean; onShelf: number; batches: string[]; locations: { id: string; label: string }[]; anonymousNeedsNotice: boolean }

export function RecallActions({ id, manager, onShelf, batches, locations, anonymousNeedsNotice }: Props) {
  const router = useRouter()
  const [panel, setPanel] = useState<"" | "returned" | "notice" | "close">("")
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  async function run(path: string, body: unknown, done?: (d: { moved: { qty: number }[] }) => string) {
    setBusy(true); setMsg(null)
    try { const d = await post(path, body); setMsg({ ok: true, text: done ? done(d) : "Done." }); setPanel(""); router.refresh() }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }) } finally { setBusy(false) }
  }
  const form = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); return new FormData(e.currentTarget) }
  return (
    <section className="g-card" aria-label="Recall actions" style={{ padding: 16, display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className={`g-btn ${onShelf > 0 ? "g-btn-primary" : "g-btn-outline"} g-btn-sm`} disabled={busy}
          onClick={() => run(`recalls/${id}/quarantine`, {}, d => d.moved.length ? `Moved ${d.moved.reduce((s, m) => s + m.qty, 0)} unit(s) to quarantine.` : "Nothing on sale shelves to move.")}>
          Quarantine shelf stock{onShelf > 0 ? ` (${onShelf})` : ""}</button>
        <button type="button" className="g-btn g-btn-outline g-btn-sm" aria-expanded={panel === "returned"} onClick={() => setPanel(panel === "returned" ? "" : "returned")}>Unit came back</button>
        <button type="button" className={`g-btn ${anonymousNeedsNotice ? "g-btn-primary" : "g-btn-outline"} g-btn-sm`} aria-expanded={panel === "notice"} onClick={() => setPanel(panel === "notice" ? "" : "notice")}>
          Public notice{anonymousNeedsNotice ? " (needed)" : ""}</button>
        {manager && <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-expanded={panel === "close"} onClick={() => setPanel(panel === "close" ? "" : "close")}>Close recall</button>}
      </div>

      {panel === "returned" && (
        <form style={box} onSubmit={e => { const f = form(e); void run(`recalls/${id}/actions`, { kind: "unit_returned", qty: Number(f.get("qty")), batch_no: f.get("batch"),
          return_location_id: f.get("loc"), note: f.get("note") }, () => "Recorded; the unit is in quarantine.") }}>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Batch</span><select name="batch" className="g-input">{batches.map(b => <option key={b}>{b}</option>)}</select></label>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">How many</span><NumberInput name="qty" min="1" step="1" defaultValue={1} required className="g-input" /></label>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Brought to</span><select name="loc" className="g-input">{locations.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}</select></label>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">From whom / which vehicle</span><input name="note" required minLength={3} maxLength={2000} className="g-input" /></label>
          <div><button className="g-btn g-btn-primary" disabled={busy}>Record return</button></div>
        </form>)}

      {panel === "notice" && (
        <form style={box} onSubmit={e => { const f = form(e); void run(`recalls/${id}/actions`, { kind: "public_notice", channel: f.get("channel"), note: f.get("note") }) }}>
          <p className="g-td-sm" style={{ margin: 0 }}>For buyers nobody can identify: where was the notice put up or published?</p>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Channel</span>
            <select name="channel" className="g-input"><option value="notice_board">Notice at the counters</option><option value="social">Social media</option><option value="radio">Radio</option><option value="sms">SMS broadcast</option></select></label>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Details</span><input name="note" required minLength={3} maxLength={2000} className="g-input" /></label>
          <div><button className="g-btn g-btn-primary" disabled={busy}>Record notice</button></div>
        </form>)}

      {panel === "close" && (
        <form style={box} onSubmit={e => { const f = form(e); void run(`recalls/${id}/close`, { note: f.get("note") }) }}>
          <p className="g-td-sm" style={{ margin: 0 }}>Closing needs nothing on sale shelves and every unit accounted for. The batches stay on hold for good.</p>
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Closing note</span><textarea name="note" required minLength={5} rows={2} className="g-input" /></label>
          <div><button className="g-btn g-btn-primary" disabled={busy}>Close</button></div>
        </form>)}

      {msg && <span role={msg.ok ? "status" : "alert"} style={{ color: msg.ok ? "var(--st-green)" : "var(--st-red)" }}>{msg.text}</span>}
    </section>
  )
}

export function ContactButton({ id, targetType, targetId }: { id: string; targetType: string; targetId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  if (!open) return <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setOpen(true)}>Record contact</button>
  return (
    <form style={{ display: "flex", gap: 6, flexWrap: "wrap" }} onSubmit={async e => {
      e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true); setError("")
      try { await post(`recalls/${id}/actions`, { kind: "outreach", target_type: targetType, target_id: targetId, channel: f.get("channel"), note: f.get("note") }); router.refresh() }
      catch (err) { setError((err as Error).message) } finally { setBusy(false) }
    }}>
      <select name="channel" aria-label="How" className="g-input" style={{ width: "auto" }}>{CHANNELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <input name="note" required minLength={3} placeholder="What they were told" aria-label="What they were told" className="g-input" style={{ flex: "1 1 160px" }} />
      <button className="g-btn g-btn-primary g-btn-sm" disabled={busy}>Save</button>
      {error && <span role="alert" style={{ color: "var(--st-red)", fontSize: 12 }}>{error}</span>}
    </form>
  )
}

export function EvidenceForm({ itemId, batches }: { itemId: string; batches: string[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState("")
  const [busy, setBusy] = useState(false)
  if (!open) return <div><button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setOpen(true)}>Add evidence</button></div>
  return (
    <form style={{ display: "grid", gap: 8 }} onSubmit={async e => {
      e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true); setMsg("")
      try {
        await post("provenance", { item_id: itemId, batch_no: f.get("batch"), kind: f.get("kind"), issuer: f.get("issuer") || undefined, method: f.get("method"),
          checked_on: f.get("on"), result: f.get("result"), document_ref: f.get("doc") || undefined })
        setOpen(false); router.refresh()
      } catch (err) { setMsg((err as Error).message) } finally { setBusy(false) }
    }}>
      <select name="batch" aria-label="Batch" className="g-input">{batches.map(b => <option key={b}>{b}</option>)}</select>
      <select name="kind" aria-label="Evidence" className="g-input" defaultValue="manufacturer_portal_check">
        <option value="supplier_declaration">Supplier declaration</option><option value="manufacturer_certificate">Manufacturer certificate</option>
        <option value="manufacturer_portal_check">Manufacturer portal check</option><option value="lab_test">Lab test</option><option value="physical_inspection">Physical inspection</option>
        <option value="identifier_scan">Label / barcode scan</option><option value="remanufacture_certificate">Remanufacture certificate</option>
        <option value="alternative_approval">Approved alternative</option><option value="suspect_report">Suspect report</option></select>
      <input name="issuer" placeholder="Issued by (for declarations and certificates)" className="g-input" />
      <input name="method" required minLength={3} placeholder="How it was checked" className="g-input" />
      <input name="on" type="date" required max={new Date().toISOString().slice(0, 10)} defaultValue={new Date().toISOString().slice(0, 10)} aria-label="Checked on" className="g-input" />
      <select name="result" aria-label="Result" className="g-input"><option value="pass">Passed</option><option value="fail">Failed</option><option value="inconclusive">Inconclusive</option></select>
      <input name="doc" placeholder="Document reference" className="g-input" />
      <p className="g-td-sm" style={{ margin: 0 }}>You are recorded as the verifier.</p>
      {msg && <span role="alert" style={{ color: "var(--st-red)", fontSize: 12 }}>{msg}</span>}
      <span style={{ display: "flex", gap: 6 }}><button className="g-btn g-btn-primary g-btn-sm" disabled={busy}>Save</button><button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(false)}>Cancel</button></span>
    </form>
  )
}
