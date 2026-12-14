"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Check, Clock, FileDown, FileSpreadsheet, Link2, Printer, Smartphone, X } from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import "./invoice-view.css"

type Inv = {
  id: string; number: string; status: string; badge: string; currency: string
  total: number; received: number; balance: number; subtotal: number; taxAmount: number
  dueDate: string | null; customerName: string | null; customerPhone: string | null
  workReference: string | null; jobCardId: string | null; hireContractId: string | null
}
type Item = { description: string; quantity: number; unitPrice: number; total: number }
type HpRequest = { id: string; reference: string; amount: number; msisdn: string; status: "PENDING" | "SUCCESS" | "FAILED"; failure_message: string | null; simulated: boolean; requested_at: string }
type HpState = { mode: "live" | "simulated" | "off"; balance: number; requests: HpRequest[]; customer_phone: string | null }

const PAYABLE = ["Unpaid", "Partial", "Overdue"]
const when = (s: string) => new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
const phoneOf = (msisdn: string) => (msisdn.startsWith("255") ? `0${msisdn.slice(3, 6)} ${msisdn.slice(6, 9)} ${msisdn.slice(9)}` : msisdn)

/**
 * Everything around the invoice sheet (the sheet itself is the server-rendered children, unchanged):
 * the action bar, the sheet scaled to fit the screen so nothing scrolls, and a side panel with the
 * balance, HuduPay payment requests and exports. Print still prints the sheet at full size.
 */
export function InvoiceView({ invoice: inv, items, canVoid, children }: { invoice: Inv; items: Item[]; canVoid: boolean; children: React.ReactNode }) {
  const router = useRouter()
  const stage = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const [hp, setHp] = useState<HpState | null>(null)
  const [paying, setPaying] = useState(false)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const money = (n: number) => formatCurrency(n, inv.currency)
  const payable = PAYABLE.includes(inv.status) && inv.balance > 0
  const paidPct = inv.total > 0 ? Math.min(100, Math.round((inv.received / inv.total) * 100)) : 0

  // Fit the whole sheet in the stage: scale down (never up) to whichever of width or height binds.
  useLayoutEffect(() => {
    const st = stage.current, sh = sheet.current
    if (!st || !sh) return
    const fit = () => {
      const w = st.clientWidth - 24, h = st.clientHeight - 24
      const nw = sh.offsetWidth, nh = sh.offsetHeight
      if (nw && nh && w > 0 && h > 0) setScale(Math.min(1, w / nw, h / nh))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(st); ro.observe(sh)
    return () => ro.disconnect()
  }, [])

  const loadHp = useCallback(async () => {
    const r = await fetch(`/api/invoices/${inv.id}/hudupay`)
    const d = await r.json().catch(() => null)
    if (r.ok && d) setHp(d)
    return r.ok ? (d as HpState) : null
  }, [inv.id])
  useEffect(() => { void loadHp() }, [loadHp])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 6000)
    return () => clearTimeout(t)
  }, [toast])

  async function downloadPdf() {
    setToast({ text: "Preparing the PDF…" })
    const r = await fetch(`/api/invoices/${inv.id}/pdf`)
    if (!r.ok) { const d = await r.json().catch(() => ({})); return setToast({ text: d.error ?? "Couldn't make the PDF", err: true }) }
    save(await r.blob(), `${inv.number.replace(/[^\w.-]+/g, "-")}.pdf`)
    setToast({ text: "PDF downloaded." })
  }
  function downloadCsv() {
    const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`
    const rows = [
      ["Invoice", inv.number], ["Customer", inv.customerName ?? ""], ["Status", inv.status], ["Currency", inv.currency], [],
      ["Description", "Qty", "Unit price", "Total"],
      ...items.map(i => [i.description, i.quantity, i.unitPrice, i.total]),
      [], ["Subtotal", "", "", inv.subtotal], ["Tax", "", "", inv.taxAmount], ["Total", "", "", inv.total], ["Received", "", "", inv.received], ["Balance due", "", "", inv.balance],
    ]
    save(new Blob(["﻿" + rows.map(r => r.map(q).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }), `${inv.number.replace(/[^\w.-]+/g, "-")}.csv`)
    setToast({ text: "CSV downloaded." })
  }
  function save(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const latest = hp?.requests.slice(0, 3) ?? []
  const waiting = hp?.requests.find(r => r.status === "PENDING")
  const source = inv.hireContractId
    ? <Link href={`/dashboard/hire/${inv.hireContractId}`}>Hire {inv.workReference}</Link>
    : inv.jobCardId ? <Link href={`/dashboard/jobcards/${inv.jobCardId}`}>Job card {inv.workReference}</Link> : inv.workReference

  return (
    <main className="g-main ivx-main">
      <div className="ivx">
        <div className="ivx-bar no-print">
          <Link href="/dashboard/invoices" className="ivx-back" aria-label="Back to invoices"><ArrowLeft size={16} /></Link>
          <div className="ivx-title">
            <strong>{inv.number}</strong>
            <span className={`g-badge ${inv.badge}`}>{inv.status}</span>
          </div>
          <div className="ivx-acts">
            {payable && (
              <button type="button" className="g-btn g-btn-primary g-btn-sm" aria-haspopup="dialog" aria-label="Pay with HuduPay" onClick={() => setPaying(true)}>
                <Smartphone size={14} /> <span className="ivx-lbl">Pay with HuduPay</span>
              </button>)}
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={downloadPdf} aria-label="Download PDF"><FileDown size={14} /> <span className="ivx-lbl">PDF</span></button>
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={downloadCsv} aria-label="Download CSV"><FileSpreadsheet size={14} /> <span className="ivx-lbl">CSV</span></button>
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => window.print()} aria-label="Print"><Printer size={14} /> <span className="ivx-lbl">Print</span></button>
            {canVoid && <DeleteRecordButton endpoint={`/api/invoices/${inv.id}/void`} method="POST" askReason label="Void" confirmText={`Void ${inv.number}? Its ledger entries are reversed and it stays on record as Void. Only admins and finance staff can void, and not in a closed period.`} />}
          </div>
        </div>

        <div className="ivx-body">
          <div className="ivx-stage" ref={stage}>
            <div className="ivx-scale" ref={sheet} style={{ transform: `translateX(-50%) scale(${scale})` }}>{children}</div>
          </div>

          <aside className="ivx-side no-print" aria-label="Payment and export">
            <section className="ivx-panel">
              <span className="ivx-k">Balance due</span>
              <strong className="ivx-big">{money(inv.balance)}</strong>
              <div className="ivx-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={paidPct} aria-label="Share of the invoice paid"><span style={{ width: `${paidPct}%` }} /></div>
              <dl className="ivx-dl">
                <div><dt>Total</dt><dd>{money(inv.total)}</dd></div>
                <div><dt>Received</dt><dd>{money(inv.received)}</dd></div>
                {inv.dueDate && <div><dt>Due</dt><dd>{new Date(inv.dueDate).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</dd></div>}
                {source && <div><dt>From</dt><dd>{source}</dd></div>}
              </dl>
            </section>

            <section className="ivx-panel ivx-grow">
              <div className="ivx-head"><Smartphone size={15} /> <strong>HuduPay</strong>
                {hp && <span className="ivx-mode">{hp.mode === "live" ? "Connected" : hp.mode === "simulated" ? "Simulated" : "Not connected"}</span>}</div>
              {latest.length === 0
                ? <p className="ivx-note">{payable ? "Send the balance to the customer's phone; they approve it there and it is recorded here." : "Nothing left to collect on this invoice."}</p>
                : <ul className="ivx-reqs">{latest.map(r => (
                  <li key={r.id}>
                    <span className={`ivx-dot is-${r.status.toLowerCase()}`} aria-hidden="true">{r.status === "SUCCESS" ? <Check size={11} /> : r.status === "FAILED" ? <X size={11} /> : <Clock size={11} />}</span>
                    <span className="ivx-req">
                      <b>{money(r.amount)} · {r.status === "SUCCESS" ? "Paid" : r.status === "FAILED" ? "Not paid" : "Waiting"}</b>
                      <small>{phoneOf(r.msisdn)} · {when(r.requested_at)}{r.simulated ? " · simulated" : ""}</small>
                      {r.failure_message && <small className="ivx-bad">{r.failure_message}</small>}
                    </span>
                  </li>))}</ul>}
              {payable && <button type="button" className="g-btn g-btn-primary g-btn-sm ivx-wide" aria-haspopup="dialog" onClick={() => setPaying(true)}><Smartphone size={14} /> {waiting ? "Check the request" : "Request payment"}</button>}
            </section>

            <section className="ivx-panel">
              <div className="ivx-head"><Link2 size={15} /> <strong>Export</strong></div>
              <div className="ivx-exports">
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={downloadPdf}><FileDown size={14} /> PDF</button>
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={downloadCsv}><FileSpreadsheet size={14} /> CSV</button>
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => window.print()}><Printer size={14} /> Print</button>
              </div>
            </section>
          </aside>
        </div>

        {toast && (
          <div className={`ivx-toast no-print${toast.err ? " is-err" : ""}`} role={toast.err ? "alert" : "status"}>
            <span>{toast.text}</span>
            <button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
          </div>
        )}
      </div>

      {paying && (
        <HuduPayDialog inv={inv} hp={hp} reload={loadHp}
          onClose={() => setPaying(false)}
          onPaid={() => { setPaying(false); setToast({ text: "Paid with HuduPay and recorded on the invoice." }); router.refresh() }} />
      )}
    </main>
  )
}

function HuduPayDialog({ inv, hp, reload, onClose, onPaid }: {
  inv: Inv; hp: HpState | null; reload: () => Promise<HpState | null>; onClose: () => void; onPaid: () => void
}) {
  const [phone, setPhone] = useState(inv.customerPhone ?? hp?.customer_phone ?? "")
  const [amount, setAmount] = useState(String(inv.balance))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [watching, setWatching] = useState<HpRequest | null>(hp?.requests.find(r => r.status === "PENDING") ?? null)
  const money = (n: number) => formatCurrency(n, inv.currency)
  const paidRef = useRef(onPaid)
  useEffect(() => { paidRef.current = onPaid }, [onPaid])

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [busy, onClose])

  // While a request waits on the customer's phone, ask every 3 s (reading reconciles with HuduPay).
  useEffect(() => {
    if (!watching || watching.status !== "PENDING") return
    let live = true
    const started = Date.now()
    const tick = async () => {
      if (!live) return
      const d = await reload()
      const r = d?.requests.find(x => x.id === watching.id)
      if (!live) return
      if (r && r.status !== "PENDING") { setWatching(r); if (r.status === "SUCCESS" && !r.failure_message) paidRef.current(); return }
      if (Date.now() - started < 180_000) setTimeout(tick, 3000)
    }
    const t = setTimeout(tick, 3000)
    return () => { live = false; clearTimeout(t) }
  }, [watching, reload])

  async function send(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError("")
    const r = await fetch(`/api/invoices/${inv.id}/hudupay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone, amount: Number(amount) }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) return setError(d.error ?? "Couldn't send the request")
    setWatching(d.request)
    void reload()
  }

  const mode = hp?.mode
  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <form className="g-modal ivx-modal" role="dialog" aria-modal="true" aria-labelledby="ivx-hp-t" onSubmit={send}>
        <div className="g-modal-header">
          <div className="g-modal-title" id="ivx-hp-t"><Smartphone size={16} /> Pay {inv.number} with HuduPay</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Close" disabled={busy} onClick={onClose}><X size={15} /></button>
        </div>
        <div className="g-modal-body">
          {watching ? (
            <div className="ivx-wait" role="status">
              <span className={`ivx-wait-art is-${watching.status.toLowerCase()}`}>{watching.status === "SUCCESS" ? <Check size={30} /> : watching.status === "FAILED" ? <X size={30} /> : <Smartphone size={30} />}</span>
              <strong>{watching.status === "PENDING" ? "Waiting for the customer" : watching.status === "SUCCESS" ? "Paid" : "Not paid"}</strong>
              <span>
                {watching.status === "PENDING" && <>A prompt for {money(watching.amount)} went to {phoneOf(watching.msisdn)}. It is recorded here as soon as they approve it.</>}
                {watching.status === "SUCCESS" && (watching.failure_message ?? <>{money(watching.amount)} received and recorded on the invoice.</>)}
                {watching.status === "FAILED" && (watching.failure_message ?? "The customer didn't approve it, or it timed out.")}
              </span>
              {watching.simulated && <small>Simulated: HuduPay isn&apos;t connected on this server, so no phone was asked and no money moved.</small>}
            </div>
          ) : (<>
            <div className="ivx-fields">
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Customer&apos;s mobile number</span>
                <input className="g-input" type="tel" inputMode="tel" required value={phone} onChange={e => setPhone(e.target.value)} placeholder="0712 345 678" /></label>
              <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Amount ({inv.currency})</span>
                <input className="g-input" type="number" inputMode="decimal" min="1" step="0.01" max={inv.balance} required value={amount} onChange={e => setAmount(e.target.value)} /></label>
            </div>
            <p className="ivx-note">
              {inv.customerName ?? "The customer"} gets a mobile-money prompt for this amount (the balance is {money(inv.balance)}).
              {mode === "simulated" && " HuduPay isn't connected on this server, so this is simulated: it is marked paid after a few seconds and recorded on the invoice like a real payment."}
              {mode === "off" && " HuduPay isn't connected yet; take the payment another way for now."}
            </p>
          </>)}
          {error && <div role="alert" style={{ color: "var(--st-red)" }}>{error}</div>}
        </div>
        <div className="g-modal-footer">
          {watching && watching.status === "FAILED" && <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setWatching(null)}>Try again</button>}
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} onClick={onClose}>{watching ? "Close" : "Cancel"}</button>
          {!watching && <button className="g-btn g-btn-primary g-btn-sm" disabled={busy || mode === "off"}><Smartphone size={14} /> {busy ? "Sending…" : "Send to their phone"}</button>}
        </div>
      </form>
    </div>, document.body)
}
