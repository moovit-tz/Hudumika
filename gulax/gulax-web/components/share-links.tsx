"use client"

import { useEffect, useState } from "react"
import { NumberInput } from "@/components/ui/number-input"

type Link = { id: string; recipient: string; purpose: string; include_costs: boolean; include_prior_owners: boolean; expires_at: string; revoked_at: string | null; last_used_at: string | null; uses: number }

/**
 * Share one passport (read-only), one job card (an outside contractor) or one job report (the
 * customer, read-only) by private link, and withdraw it. Managers only; Hudumika enforces it.
 * The link is shown once, when it's made.
 */
export function ShareLinks({ kind, targetId, auditKind }: { kind: "passport" | "contractor_job" | "job_report"; targetId: string; auditKind?: "asset_history" | "hire" | "recall" }) {
  const report = kind === "job_report"
  const [links, setLinks] = useState<Link[] | null>(null)
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [version, setVersion] = useState(0)
  const load = () => setVersion(v => v + 1)
  useEffect(() => {
    let live = true
    fetch(`/api/sharing/links?kind=${kind}&target_id=${targetId}`)
      .then(async r => ({ ok: r.ok, d: await r.json().catch(() => ({})) }))
      .then(({ ok, d }) => { if (live) setLinks(ok ? d.links : []) })
      .catch(() => { if (live) setLinks([]) })
    return () => { live = false }
  }, [kind, targetId, version])
  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true); setError("")
    const r = await fetch("/api/sharing/links", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      kind, target_id: targetId, recipient: f.get("recipient"), purpose: f.get("purpose"), days: Number(f.get("days")),
      ...(kind === "passport" ? { include_costs: f.get("costs") === "on", include_prior_owners: f.get("owners") === "on" } : {}),
      ...(report ? { include_costs: f.get("costs") === "on" } : {}) }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setError(d.error ?? "Couldn't create the link"); return }
    setUrl(window.location.origin + d.path); setOpen(false); load()
  }
  async function revoke(id: string) {
    const r = await fetch(`/api/sharing/links/${id}/revoke`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
    if (!r.ok) { setError((await r.json().catch(() => ({}))).error ?? "Couldn't withdraw it"); return }
    load()
  }
  const live = (links ?? []).filter(l => !l.revoked_at && new Date(l.expires_at) > new Date())
  return (
    <section className="g-card" aria-labelledby={`share-${kind}`} style={{ display: "grid", gap: 10 }}>
      <div className="g-card-header"><h2 id={`share-${kind}`}>{kind === "passport" ? "Share this service record" : report ? "Customer report link" : "Outside contractor"}</h2>
        {auditKind && <a className="g-btn g-btn-ghost g-btn-sm" href={`/api/audit-export?kind=${auditKind}&id=${targetId}`}>Audit export (CSV)</a>}</div>
      {url && (
        <div style={{ display: "grid", gap: 6, padding: "0 16px" }}>
          <input readOnly value={url} aria-label="Shared link" className="g-input g-mono" onFocus={e => e.currentTarget.select()} />
          <span className="g-td-sm">Send this link; it&apos;s shown only once. <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => navigator.clipboard?.writeText(url).catch(() => {})}>Copy</button></span>
        </div>)}
      {live.length > 0 && (
        <ul style={{ listStyle: "none", margin: 0, padding: "0 16px", display: "grid", gap: 6 }}>
          {live.map(l => <li key={l.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <span>{l.recipient} <span className="g-td-sm">· {l.purpose} · until {new Date(l.expires_at).toLocaleDateString("en-GB")} · {l.uses} use{l.uses === 1 ? "" : "s"}
              {kind === "passport" ? ` · ${l.include_costs ? "with costs" : "no costs"}${l.include_prior_owners ? ", earlier owners shown" : ""}` : report ? ` · ${l.include_costs ? "with prices" : "no prices"}` : ""}</span></span>
            <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => revoke(l.id)}>Withdraw</button></li>)}
        </ul>)}
      {!open ? <div style={{ padding: "0 16px 16px" }}><button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setOpen(true)}>{kind === "passport" ? "Share by link" : report ? "Create a link for the customer" : "Send to a contractor"}</button></div> : (
        <form onSubmit={create} style={{ display: "grid", gap: 8, padding: "0 16px 16px" }}>
          <input name="recipient" required minLength={2} placeholder={kind === "passport" ? "Who it's for (buyer, insurer, ministry…)" : report ? "Who it's for (the customer's name)" : "Contractor's business name"} aria-label="Recipient" className="g-input" />
          <input name="purpose" required minLength={3} placeholder={kind === "passport" ? "Why (pre-purchase check…)" : report ? "Why (job completed, progress update…)" : "Work you're asking them to do"} aria-label="Purpose" className="g-input" />
          <label className="g-td-sm">Valid for <NumberInput name="days" min="1" max="90" defaultValue={14} className="g-input" style={{ width: 80, display: "inline-block" }} /> days</label>
          {kind === "passport" && <>
            <label className="g-td-sm"><input type="checkbox" name="costs" /> Show what work cost (only from the current owner&apos;s time)</label>
            <label className="g-td-sm"><input type="checkbox" name="owners" /> Name earlier owners and holders (needs their agreement)</label>
          </>}
          {report && <>
            <label className="g-td-sm"><input type="checkbox" name="costs" /> Show the prices of each line and the total</label>
            <span className="g-td-sm">They see every step, the proof photos, videos and reports, and the notes. Staff are never named.</span>
          </>}
          {kind === "contractor_job" && <span className="g-td-sm">They see the vehicle and this work only, never the customer, and can send a report and charge for you to approve.</span>}
          {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
          <span style={{ display: "flex", gap: 8 }}><button className="g-btn g-btn-primary g-btn-sm" disabled={busy}>Create link</button><button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(false)}>Cancel</button></span>
        </form>)}
    </section>
  )
}
