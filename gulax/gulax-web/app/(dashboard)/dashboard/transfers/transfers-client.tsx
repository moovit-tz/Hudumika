"use client"

/**
 * Branch transfers. One card that fills the screen: status tabs with counts, one search, a list
 * that pages to fit (no scrolling), a "Send stock" popup and a transfer popup that holds Receive
 * and Call back. Stock on its way is "in transit" and can't be sold until the branch receives it.
 */
import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { ArrowRight, ArrowLeftRight, ChevronLeft, ChevronRight, PackageCheck, Search, Send, Undo2, X } from "lucide-react"
import type { TransferRow } from "@/lib/data/recalls"
import "./transfers.css"
import { NumberInput } from "@/components/ui/number-input"

type Item = { id: string; name: string; sku: string; onHand: number; uom: string }
type Dest = { id: string; label: string }
type Source = { batch_no: string; location_id: string; label: string; qty: number; hold: boolean }

const ROW_H = 60
const HEAD_H = 40
const TABS = [
  { v: "in_transit", l: "In transit" }, { v: "received", l: "Received" }, { v: "returned", l: "Called back" }, { v: "", l: "All" },
] as const

const dt = (s: string | null) => (s ? new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—")

function StatusBadge({ t }: { t: TransferRow }) {
  if (t.status === "in_transit") return <span className="g-badge g-badge-yellow">In transit</span>
  if (t.status === "returned") return <span className="g-badge g-badge-gray">Called back</span>
  return <span className="g-badge g-badge-green">Received</span>
}

function useFitRows(): [(n: HTMLDivElement | null) => void, number, boolean] {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const [h, setH] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return [setEl, Math.max(1, Math.floor((h - HEAD_H) / ROW_H)), h > 0]
}

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error ?? "That didn't work. Try again.")
  return d
}

export default function TransfersClient({ transfers, items, destinations }: { transfers: TransferRow[]; items: Item[]; destinations: Dest[] }) {
  const router = useRouter()
  const counts = useMemo(() => {
    const c: Record<string, number> = { "": transfers.length, in_transit: 0, received: 0, returned: 0 }
    for (const t of transfers) c[t.status] = (c[t.status] ?? 0) + 1
    return c
  }, [transfers])
  const [tab, setTab] = useState<string>(() => (transfers.some(t => t.status === "in_transit") ? "in_transit" : ""))
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const [bodyRef, per, measured] = useFitRows()

  useEffect(() => {
    if (!toast || toast.err) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toast])

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase()
    return transfers.filter(t => (!tab || t.status === tab) && (!s || [t.transfer_number, t.item_name, t.sku, t.batch_no, t.from_name, t.to_name].some(v => (v ?? "").toLowerCase().includes(s))))
  }, [transfers, tab, search])

  const pages = Math.max(1, Math.ceil(filtered.length / per))
  const pg = Math.min(page, pages - 1)
  const rows = filtered.slice(pg * per, pg * per + per)
  const open = openId ? transfers.find(t => t.id === openId) ?? null : null
  const done = (text: string) => { setToast({ text }); router.refresh() }

  return (
    <>
      <Header
        title="Branch transfers"
        badge={counts.in_transit ? `${counts.in_transit} in transit` : undefined}
        actions={<button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setSending(true)} disabled={items.length === 0} title={items.length === 0 ? "No stock on hand to send" : undefined}><Send size={14} /> Send stock</button>}
      />
      <main className="g-main btr-main">
        <section className="g-card btr" aria-label="Branch transfers">
          <div className="btr-toolbar">
            <div className="btr-seg" role="radiogroup" aria-label="Status">
              {TABS.map(t => (
                <button key={t.v} type="button" role="radio" aria-checked={tab === t.v} className={tab === t.v ? "is-on" : ""} onClick={() => { setTab(t.v); setPage(0) }}>
                  {t.l}<span className="btr-count">{counts[t.v] ?? 0}</span>
                </button>
              ))}
            </div>
            <label className="btr-search">
              <Search size={15} aria-hidden="true" />
              <input value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} placeholder="Search number, part, batch or branch" aria-label="Search transfers" />
              {search && <button type="button" onClick={() => { setSearch(""); setPage(0) }} aria-label="Clear search"><X size={13} /></button>}
            </label>
          </div>

          <div ref={bodyRef} className="btr-body">
            {filtered.length === 0 ? (
              <div className="btr-empty">
                <ArrowLeftRight size={28} aria-hidden="true" />
                <span>{transfers.length === 0 ? "No transfers yet. Stock sent to another branch shows here until it's received." : "Nothing matches."}</span>
                {transfers.length === 0 && items.length > 0 && <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setSending(true)}><Send size={14} /> Send stock</button>}
              </div>
            ) : measured && (
              <table className="btr-table">
                <thead><tr><th>Transfer</th><th>Part</th><th className="num">Qty</th><th>Route</th><th className="btr-col-sent">Sent</th><th>Status</th></tr></thead>
                <tbody>
                  {rows.map(t => (
                    <tr key={t.id} className="btr-row" tabIndex={0} onClick={() => setOpenId(t.id)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpenId(t.id) } }} aria-label={`Open ${t.transfer_number}`}>
                      <td className="g-mono btr-no">{t.transfer_number}</td>
                      <td><div className="btr-two"><strong>{t.item_name}</strong><small className="g-mono">{[t.sku, t.batch_no].filter(Boolean).join(" · ")}</small></div></td>
                      <td className="num"><strong>{t.qty}</strong></td>
                      <td><span className="btr-route"><span>{t.from_name}</span><ArrowRight size={13} aria-hidden="true" /><span>{t.to_name}</span></span></td>
                      <td className="btr-col-sent g-td-muted">{dt(t.dispatched_at)}</td>
                      <td><StatusBadge t={t} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {toast && (
              <div className={`btr-toast${toast.err ? " is-err" : ""}`} role={toast.err ? "alert" : "status"}>
                {toast.text}<button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
              </div>
            )}
          </div>

          <footer className="btr-foot">
            <span>{filtered.length === 0 ? "0 transfers" : `${pg * per + 1}–${Math.min(filtered.length, pg * per + per)} of ${filtered.length}`}</span>
            {pages > 1 && (
              <div className="btr-pager">
                <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous page"><ChevronLeft size={16} /></button>
                <span>{pg + 1} / {pages}</span>
                <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={16} /></button>
              </div>
            )}
          </footer>
        </section>
      </main>

      {open && <TransferPopup t={open} onClose={() => setOpenId(null)} onDone={text => { setOpenId(null); done(text) }} />}
      {sending && <SendPopup items={items} destinations={destinations} onClose={() => setSending(false)} onDone={text => { setSending(false); setTab("in_transit"); setPage(0); done(text) }} />}
    </>
  )
}

function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [onClose])
  return (
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="g-modal btr-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="g-modal-header btr-modal-head">
          <div className="g-modal-title">{title}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        <div className="g-modal-body btr-modal-body">{children}</div>
        <div className="g-modal-footer btr-modal-foot">{footer}</div>
      </div>
    </div>
  )
}

function TransferPopup({ t, onClose, onDone }: { t: TransferRow; onClose: () => void; onDone: (text: string) => void }) {
  const [mode, setMode] = useState<"view" | "callback">("view")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const moving = t.status === "in_transit"

  async function run(kind: "receive" | "return") {
    if (kind === "return" && !reason.trim()) { setError("Say why it's being called back."); return }
    setBusy(true); setError("")
    try {
      await post(`/api/stock-trace/stock-transfers/${t.id}/${kind}`, kind === "return" ? { reason: reason.trim() } : {})
      onDone(kind === "receive" ? `${t.transfer_number} received at ${t.to_name}.` : `${t.transfer_number} called back to ${t.from_name}.`)
    } catch (e) {
      setError((e as Error).message); setBusy(false)
    }
  }

  return (
    <Modal title={t.transfer_number} onClose={onClose} footer={
      !moving ? <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose}>Close</button>
        : mode === "callback" ? <>
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => { setMode("view"); setError("") }} disabled={busy}>Back</button>
          <button type="button" className="g-btn g-btn-danger g-btn-sm" onClick={() => void run("return")} disabled={busy}><Undo2 size={14} /> {busy ? "Calling back…" : "Call back"}</button>
        </> : <>
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setMode("callback")} disabled={busy}><Undo2 size={14} /> Call back</button>
          <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => void run("receive")} disabled={busy}><PackageCheck size={14} /> {busy ? "Receiving…" : `Receive at ${t.to_name}`}</button>
        </>
    }>
      <div className="btr-detail-head">
        <div className="btr-two"><strong>{t.item_name}</strong><small className="g-mono">{t.sku}</small></div>
        <StatusBadge t={t} />
      </div>
      <dl className="btr-facts">
        <div><dt>Quantity</dt><dd>{t.qty}</dd></div>
        <div><dt>Batch</dt><dd className="g-mono">{t.batch_no || "—"}</dd></div>
        <div><dt>From</dt><dd>{t.from_name}</dd></div>
        <div><dt>To</dt><dd>{t.to_name}</dd></div>
      </dl>
      <ol className="btr-steps" aria-label="Progress">
        <li className="is-done"><span>Sent</span><small>{dt(t.dispatched_at)}</small></li>
        {t.status === "returned"
          ? <li className="is-done"><span>Called back to {t.from_name}</span><small>{t.return_reason || "No reason recorded"}</small></li>
          : <li className={t.status === "received" ? "is-done" : ""}><span>Received at {t.to_name}</span><small>{t.status === "received" ? dt(t.received_at) : "Waiting. It can't be sold until it's received."}</small></li>}
      </ol>
      {moving && mode === "callback" && (
        <label className="g-form-group btr-field"><span className="g-label">Why is it being called back?</span>
          <input className="g-input" value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Sent to the wrong branch" autoFocus />
          <small className="g-td-muted">The stock goes back on the shelf at {t.from_name}.</small>
        </label>
      )}
      {error && <p className="btr-error" role="alert">{error}</p>}
    </Modal>
  )
}

function SendPopup({ items, destinations, onClose, onDone }: { items: Item[]; destinations: Dest[]; onClose: () => void; onDone: (text: string) => void }) {
  const [itemId, setItemId] = useState("")
  const [sources, setSources] = useState<Source[] | null>(null)
  const [loadingSrc, setLoadingSrc] = useState(false)
  const [src, setSrc] = useState(0)
  const [to, setTo] = useState("")
  const [qty, setQty] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [key] = useState(() => crypto.randomUUID())
  const item = items.find(i => i.id === itemId)
  const from = sources?.[src]
  const targets = destinations.filter(d => d.id !== from?.location_id)
  const validTo = targets.some(d => d.id === to) ? to : ""

  function handleSelectItem(nextId: string) {
    setItemId(nextId)
    setSources(null)
    setSrc(0)
    setError("")
    setLoadingSrc(Boolean(nextId))
  }

  useEffect(() => {
    if (!itemId) return
    let live = true
    fetch(`/api/stock-trace/stock/batches?item_id=${encodeURIComponent(itemId)}`)
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then((d: { batches: { batch_no: string; hold: string | null; locations: { location_id: string; location_name: string; location_type: string; warehouse_name: string; qty: number }[] }[] }) => {
        if (!live) return
        setSources(d.batches.flatMap(b => b.locations.filter(l => l.location_type !== "transit" && l.qty > 0).map(l => ({
          batch_no: b.batch_no, location_id: l.location_id, qty: l.qty, hold: !!b.hold,
          label: `${b.batch_no || "No batch"} · ${l.warehouse_name} · ${l.location_name} · ${l.qty} on hand${b.hold ? " · on hold" : ""}`,
        }))))
      })
      .catch(() => { if (live) { setSources([]); setError("Couldn't load where this part is kept.") } })
      .finally(() => { if (live) setLoadingSrc(false) })
    return () => { live = false }
  }, [itemId])

  const n = Number(qty)
  const tooMany = !!from && n > from.qty
  const ready = !!from && !!validTo && n > 0 && !tooMany

  async function send() {
    if (!ready || !from) return
    setBusy(true); setError("")
    try {
      const d = await post("/api/stock-trace/stock-transfers", { item_id: itemId, batch_no: from.batch_no || undefined, qty: n, from_location_id: from.location_id, to_location_id: validTo, request_key: key })
      onDone(`${d.transfer_number ?? "Transfer"} is on its way to ${targets.find(x => x.id === validTo)?.label ?? "the branch"}.`)
    } catch (e) {
      setError((e as Error).message); setBusy(false)
    }
  }

  return (
    <Modal title="Send stock to a branch" onClose={onClose} footer={<>
      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
      <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => void send()} disabled={!ready || busy}><Send size={14} /> {busy ? "Sending…" : "Dispatch"}</button>
    </>}>
      <div className="btr-form">
        <label className="g-form-group btr-field"><span className="g-label">Part</span>
          <select className="g-select" value={itemId} onChange={e => handleSelectItem(e.target.value)} autoFocus>
            <option value="">Choose a part…</option>
            {items.map(i => <option key={i.id} value={i.id}>{i.name} ({i.sku}) · {i.onHand} {i.uom}</option>)}
          </select>
        </label>
        {item && (loadingSrc ? <p className="g-td-muted btr-note">Finding where it&apos;s kept…</p>
          : sources && sources.length === 0 ? <p className="g-td-muted btr-note">Nothing of this part is on a shelf to send.</p>
          : sources && <>
            <label className="g-form-group btr-field"><span className="g-label">From</span>
              <select className="g-select" value={src} onChange={e => setSrc(Number(e.target.value))}>
                {sources.map((s, i) => <option key={i} value={i}>{s.label}</option>)}
              </select>
            </label>
            <div className="btr-row2">
              <label className="g-form-group btr-field"><span className="g-label">To</span>
                <select className="g-select" value={validTo} onChange={e => setTo(e.target.value)}>
                  <option value="">Choose a branch shelf…</option>
                  {targets.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
                </select>
              </label>
              <label className="g-form-group btr-field btr-qty"><span className="g-label">Quantity</span>
                <NumberInput className="g-input" min="0.001" step="any" max={from?.qty} value={qty} onChange={e => setQty(e.target.value)} aria-invalid={tooMany} placeholder={`Max ${from?.qty ?? 0}`} />
              </label>
            </div>
            {targets.length === 0 && <p className="btr-error" role="alert">No other branch shelf exists to receive this stock. Add another branch location first.</p>}
            {!tooMany && from && n > 0 && <p className="g-td-muted btr-note">{from.qty - n} remaining on shelf at {from.label.split(" · ")[1] ?? "source"} after dispatch.</p>}
            {tooMany && <p className="btr-error" role="alert">Only {from?.qty} on hand there.</p>}
            {from?.hold && <p className="g-td-muted btr-note">This batch is on hold. Check the hold before sending it.</p>}
          </>)}
        {error && <p className="btr-error" role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
