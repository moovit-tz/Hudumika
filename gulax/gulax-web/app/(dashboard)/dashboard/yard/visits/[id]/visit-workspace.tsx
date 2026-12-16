"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useModules } from "@/lib/module-context"
import { ArrowLeft, MoveRight, KeyRound, Camera, Lock, Unlock, Receipt, LogOut, Wrench, Droplets } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"
import type { VisitDetail, Space } from "@/lib/data/yard"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"

const STATUS: Record<string, { label: string; cls: string }> = {
  expected: { label: "Expected", cls: "g-badge-blue" }, on_site: { label: "On site", cls: "g-badge-yellow" },
  ready_collection: { label: "Ready for collection", cls: "g-badge-green" }, collected: { label: "Collected", cls: "g-badge-gray" }, cancelled: { label: "Cancelled", cls: "g-badge-gray" },
}
const TYPE: Record<string, string> = { parking: "Parking", wash_lane: "Wash lane", reception: "Reception", inspection: "Inspection", workshop_bay: "Workshop bay", secure_storage: "Secure storage", collection: "Collection" }

export function VisitWorkspace({ detail: d, spaces, isManager }: { detail: VisitDetail; spaces: Space[]; isManager: boolean }) {
  const router = useRouter()
  const { wash: washOn } = useModules()
  const { format } = useCurrency()
  const v = d.visit
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [moveTo, setMoveTo] = useState("")
  const [keys, setKeys] = useState({ action: "transferred", holder: "", key_tag: "" })
  const [hold, setHold] = useState("")
  const [collect, setCollect] = useState({ name: d.customer?.name ?? "", authority: false, keys: false, on_account: false })
  const live = v.status === "on_site" || v.status === "ready_collection"
  const openHolds = d.holds.filter(h => !h.cleared_at)
  const free = spaces.filter(s => s.active && !s.blocked_reason && !s.occupant && s.id !== v.current_space_id)
  const current = spaces.find(s => s.id === v.current_space_id)

  async function act(key: string, path: string, body?: unknown, ok?: string) {
    setBusy(key); setMsg(null)
    const r = await fetch(`/api/yard/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) })
    const x = await r.json().catch(() => ({}))
    setBusy(null)
    if (!r.ok) { setMsg({ ok: false, text: x.error ?? "That didn't work" }); return null }
    if (ok) setMsg({ ok: true, text: ok })
    router.refresh()
    return x
  }

  async function addPhoto(stage: string, file: File) {
    const fd = new FormData(); fd.append("file", file); fd.append("field", "visit")
    const up = await fetch("/api/settings/logo", { method: "POST", body: fd }); const u = await up.json().catch(() => ({}))
    if (!up.ok) return setMsg({ ok: false, text: u.error ?? "Upload failed" })
    await act("photo", `visits/${v.id}/photos`, { stage, url: u.url }, "Photo added")
  }

  return (
    <>
      <div className="jc-page-head"><div className="jc-page-head-inner">
        <div>
          <Link href={`/dashboard/yard?branch=${v.branch_id}`} className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Yard</Link>
          <h1 className="jc-page-title"><span className="g-plate-pill" style={{ fontSize: 24, padding: "4px 12px" }}>{v.registration}</span> <span className={`g-badge ${STATUS[v.status]?.cls}`} style={{ verticalAlign: "middle" }}>{STATUS[v.status]?.label}</span></h1>
          <p className="jc-page-sub">{v.visit_number} · {d.customer?.name ?? "No customer yet"} · {d.branch.name} · {current ? `${current.code} (${TYPE[current.space_type]})` : "not placed"}{v.next_action ? ` · next: ${v.next_action}` : ""}</p>
        </div>
        <div className="jc-page-actions">
          {d.job_card && <Link href={`/dashboard/jobcards/${d.job_card.id}`} className="g-btn g-btn-outline"><Wrench size={15} /> Job {d.job_card.reference}</Link>}
          {!["collected", "cancelled"].includes(v.status) && <Link href={`/dashboard/yard/visits/${v.id}/edit`} className="g-btn g-btn-outline">Edit details</Link>}
          {v.status === "expected" && <DeleteRecordButton endpoint={`/api/yard/visits/${v.id}/cancel`} method="POST" askReason label="Cancel visit" confirmText="Cancel this expected visit? Unpaid wash bookings are cancelled and reserved spaces released." doneHref={`/dashboard/yard?branch=${v.branch_id}`} />}
          {washOn && <Link href={`/dashboard/yard/wash?branch=${v.branch_id}&visit=${v.id}`} className="g-btn g-btn-outline"><Droplets size={15} /> Book a wash</Link>}
        </div>
      </div></div>

      {msg && <div className="g-alert" role={msg.ok ? "status" : "alert"} style={{ background: msg.ok ? "var(--st-green-bg)" : "var(--st-red-bg)", color: msg.ok ? "var(--st-green)" : "var(--st-red)", marginBottom: 16 }}>{msg.text}</div>}
      {openHolds.length > 0 && <div className="g-alert" role="status" style={{ background: "var(--st-red-bg)", color: "var(--st-red)", marginBottom: 16 }}><Lock size={14} style={{ verticalAlign: "-2px" }} /> On hold: {openHolds.map(h => h.reason).join("; ")}</div>}

      <div className="est-grid">
        <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
          {v.status === "expected" && (
            <section className="g-card"><div className="g-card-header"><h2>Arrival</h2></div>
              <button type="button" className="g-btn g-btn-primary g-btn-lg" disabled={!!busy} onClick={() => act("arrive", `visits/${v.id}/arrive`, { handover_acknowledged: true }, "Arrived")}>Mark arrived</button></section>
          )}
          {live && (
            <section className="g-card" aria-labelledby="vw-move">
              <div className="g-card-header"><h2 id="vw-move">Move</h2></div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <select className="g-select" aria-label="Move to" value={moveTo} onChange={e => setMoveTo(e.target.value)} style={{ flex: "1 1 240px" }}>
                  <option value="">Choose a free space…</option>
                  {free.map(s => <option key={s.id} value={s.id}>{s.code} · {TYPE[s.space_type]}{s.reserved_for ? ` (reserved ${s.reserved_for})` : ""}</option>)}
                </select>
                <button type="button" className="g-btn g-btn-primary" disabled={!moveTo || !!busy} onClick={async () => { if (await act("move", `visits/${v.id}/move`, { to_space_id: moveTo }, "Moved")) setMoveTo("") }}><MoveRight size={15} /> Move</button>
              </div>
            </section>
          )}

          <section className="g-card" aria-labelledby="vw-hist">
            <div className="g-card-header"><h2 id="vw-hist">Movements</h2><span className="g-td-muted">{d.movements.length}</span></div>
            <div className="ins-detail-rows">{d.movements.map(m => (
              <div key={m.id} className="ins-dr"><span className="ins-dr-k">{new Date(m.moved_at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })} · {m.moved_by_name ?? "—"}</span>
                <span className="ins-dr-v">{m.from_code ?? "—"} → {m.to_code ?? (m.notes === "Collected" ? "collected" : "—")}{m.notes && m.notes !== "Collected" ? ` (${m.notes})` : ""}</span></div>))}</div>
          </section>

          <section className="g-card" aria-labelledby="vw-photos">
            <div className="g-card-header"><h2 id="vw-photos"><Camera size={15} style={{ verticalAlign: "-2px" }} /> Photos</h2><span className="g-td-muted">{d.photos.length}</span></div>
            {d.photos.length > 0 && <div className="cat-gallery" style={{ marginBottom: 12 }}>{d.photos.map(p => (
              // eslint-disable-next-line @next/next/no-img-element
              <figure key={p.id}><img src={p.url} alt={`${p.stage.replace("_", " ")} photo`} loading="lazy" /><figcaption>{p.stage.replace("_", " ")} · {new Date(p.at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</figcaption></figure>))}</div>}
            {live && <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {(["arrival", "condition", "before_wash", "after_wash", "collection"] as const).filter(s => washOn || !s.includes("wash")).map(stage => (
                <label key={stage} className="g-btn g-btn-outline g-btn-sm" style={{ cursor: "pointer" }}>
                  <Camera size={14} /> {stage.replace("_", " ")}
                  <input type="file" accept="image/png,image/jpeg,image/webp" capture="environment" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void addPhoto(stage, f) }} />
                </label>))}
            </div>}
          </section>

          {d.washes.length > 0 && (
            <section className="g-card" aria-labelledby="vw-wash"><div className="g-card-header"><h2 id="vw-wash">Washes</h2></div>
              <div className="ins-detail-rows">{d.washes.map(w => (
                <div key={w.id} className="ins-dr"><span className="ins-dr-k">{w.service} · {new Date(w.starts).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</span>
                  <span className="ins-dr-v">{w.status.replace("_", " ")} · {w.package_id ? "prepaid" : format(Number(w.price))}</span></div>))}</div></section>
          )}
        </div>

        <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
          <section className="g-card" aria-labelledby="vw-bill">
            <div className="g-card-header"><h2 id="vw-bill"><Receipt size={15} style={{ verticalAlign: "-2px" }} /> Parking</h2>{d.parking && <strong>{format(d.parking.total)}</strong>}</div>
            {!d.tariff ? <p className="g-td-muted" style={{ margin: 0 }}>No parking tariff at this branch: parking is not charged.</p> : d.parking && (
              <>
                <p className="g-td-sm" style={{ marginTop: 0 }}>{d.tariff.name} · {Math.floor(d.parking.minutes_on_site / 60)} h {d.parking.minutes_on_site % 60} min on site, {Math.floor(d.parking.chargeable_minutes / 60)} h {d.parking.chargeable_minutes % 60} min chargeable</p>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>{d.parking.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
              </>
            )}
            {v.parking_waived && <p className="g-td-sm">Waived: {v.waiver_reason}</p>}
            {live && !v.invoice_id && (
              <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
                {isManager && !v.parking_waived && d.parking && d.parking.total > 0 && (
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={!!busy} onClick={() => { const r = prompt("Reason for waiving parking"); if (r && r.trim().length >= 5) void act("waive", `visits/${v.id}/waive-parking`, { reason: r.trim() }, "Parking waived") }}>Waive parking</button>
                )}
                <button type="button" className="g-btn g-btn-primary" disabled={!!busy} onClick={() => act("settle", `visits/${v.id}/settle`, { approve_job_lines: true }, "Bill issued")}><Receipt size={15} /> Issue the bill</button>
                <p className="g-td-sm" style={{ margin: 0 }}>One invoice for parking, washes not covered by a package, and the job card&apos;s work. Its lines are approved as yours.</p>
              </div>
            )}
            {v.invoice_id && <Link href={`/dashboard/invoices/${v.invoice_id}`} className="g-btn g-btn-outline" style={{ width: "100%", marginTop: 12 }}><Receipt size={15} /> Open the bill</Link>}
          </section>

          <section className="g-card" aria-labelledby="vw-keys">
            <div className="g-card-header"><h2 id="vw-keys"><KeyRound size={15} style={{ verticalAlign: "-2px" }} /> Keys</h2><span className="g-td-sm">{v.keys_holder ?? "with owner"}</span></div>
            <div className="ins-detail-rows" style={{ marginBottom: 10 }}>{d.keys.map(k => (
              <div key={k.id} className="ins-dr"><span className="ins-dr-k">{new Date(k.at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })} · {k.action.replace(/_/g, " ")}</span><span className="ins-dr-v">{k.holder}{k.key_tag ? ` (${k.key_tag})` : ""}</span></div>))}</div>
            {live && <div style={{ display: "grid", gap: 8 }}>
              <input className="g-input" aria-label="New key holder" placeholder="Hand keys to…" value={keys.holder} onChange={e => setKeys({ ...keys, holder: e.target.value })} />
              <button type="button" className="g-btn g-btn-outline" disabled={!keys.holder.trim() || !!busy} onClick={async () => { if (await act("keys", `visits/${v.id}/keys`, { action: "transferred", holder: keys.holder.trim() }, "Key hand-over logged")) setKeys({ ...keys, holder: "" }) }}>Log key hand-over</button>
            </div>}
          </section>

          <section className="g-card" aria-labelledby="vw-holds">
            <div className="g-card-header"><h2 id="vw-holds"><Lock size={15} style={{ verticalAlign: "-2px" }} /> Holds</h2></div>
            {d.holds.length === 0 && <p className="g-td-muted" style={{ marginTop: 0 }}>None.</p>}
            {d.holds.map(h => (
              <div key={h.id} className="ins-dr" style={{ marginBottom: 6 }}>
                <span className="ins-dr-k">{h.reason}</span>
                <span className="ins-dr-v">{h.cleared_at ? `cleared: ${h.clear_note}` : isManager
                  ? <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { const n = prompt("How was it cleared?"); if (n && n.trim().length >= 3) void act("clear", `visits/${v.id}/holds/${h.id}/clear`, { note: n.trim() }, "Hold cleared") }}><Unlock size={13} /> Clear</button> : "open"}</span>
              </div>))}
            {live && <div style={{ display: "flex", gap: 8 }}>
              <input className="g-input" aria-label="Hold reason" placeholder="e.g. Insurer release pending" value={hold} onChange={e => setHold(e.target.value)} />
              <button type="button" className="g-btn g-btn-outline" disabled={hold.trim().length < 3 || !!busy} onClick={async () => { if (await act("hold", `visits/${v.id}/holds`, { reason: hold.trim() }, "Hold placed")) setHold("") }}>Hold</button>
            </div>}
          </section>

          {live && (
            <section className="g-card" aria-labelledby="vw-collect">
              <div className="g-card-header"><h2 id="vw-collect"><LogOut size={15} style={{ verticalAlign: "-2px" }} /> Release</h2></div>
              <div className="g-form-group"><label className="g-label" htmlFor="col-name">Collected by</label><input id="col-name" className="g-input" value={collect.name} onChange={e => setCollect({ ...collect, name: e.target.value })} /></div>
              {[["authority", "Checked their authority to collect (ID / letter)"], ["keys", "Keys handed back"], ...(isManager ? [["on_account", "Release on account (bill not yet paid)"]] : [])].map(([k, label]) => (
                <label key={k} style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44, cursor: "pointer" }}>
                  <input type="checkbox" style={{ width: 22, height: 22 }} checked={collect[k as "authority"]} onChange={e => setCollect({ ...collect, [k]: e.target.checked })} /> {label}
                </label>))}
              <button type="button" className="g-btn g-btn-primary" style={{ width: "100%", marginTop: 8 }} disabled={!!busy || !collect.authority || collect.name.trim().length < 2}
                onClick={() => act("collect", `visits/${v.id}/collect`, { collected_by_name: collect.name.trim(), authority_checked: true, keys_returned: collect.keys, on_account: collect.on_account }, "Vehicle released")}>Release vehicle</button>
            </section>
          )}
          {v.status === "collected" && <section className="g-card"><p style={{ margin: 0 }}>Collected by <strong>{v.collected_by_name}</strong> on {v.collected_at ? new Date(v.collected_at).toLocaleString("en-GB") : "—"}.</p></section>}
        </aside>
      </div>
    </>
  )
}
