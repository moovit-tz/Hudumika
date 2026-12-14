"use client"

import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowLeft, Bell, CircleDot, FileText, History, Mail, MessageSquare, Pencil, Receipt, Smartphone, Wallet, Wrench, X,
} from "lucide-react"
import type { HireDetail } from "@/lib/data/hire"
import { BASIS_LABEL, HIRE_STATUS, ROUNDING_LABEL } from "@/lib/data/hire-labels"
import { formatCurrency } from "@/lib/utils"
import { HireActions } from "./hire-actions"
import { Pager, useFit, usePaged } from "../_fit"
import "../hire-pages.css"

type Tab = "terms" | "money" | "charges" | "messages" | "history"
type Msg = { id: string; channel: string; recipient: string; subject: string; body: string; notice: string | null; captured_at: string }
type Tile = { k: string; v: React.ReactNode; key?: boolean }

const ROW_H = 62
const TILE_H = 62
const TILE_GAP = 10
const dt = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—")
const short = (s: string) => new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
const localInput = (s: string) => { const d = new Date(s); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
const EVENT: Record<string, string> = {
  reserved: "Reserved", extended: "Extended", deposit_received: "Deposit received", out: "Went out", returned: "Returned", damage_assessed: "Damage assessed",
  invoiced: "Invoiced", deposit_applied: "Deposit applied to the invoice", deposit_refunded: "Deposit refunded", cancelled: "Cancelled", updated: "Reservation changed",
}
const NOTICE: Record<string, string> = {
  reserved: "Reservation", deposit: "Deposit receipt", out: "Handed over", extended: "Extended", returned: "Returned",
  settled: "Invoice", cancelled: "Cancelled", due_soon: "Due back soon", overdue: "Return overdue",
}

type Props = {
  data: HireDetail
  manager: boolean
  accounts: { code: string; name: string }[]
  customers: { id: string; name: string }[] | null
}

export function ContractView({ data, manager, accounts, customers }: Props) {
  const router = useRouter()
  const { contract: c, asset, customer, events, invoice, charges } = data
  const money = (n: number) => formatCurrency(n, c.currency)
  const unit = c.basis === "day" ? "day" : "hour"
  const plural = (n: number) => `${n} ${unit}${Number(n) === 1 ? "" : "s"}`
  const priced = charges && !("error" in charges) ? charges : null
  const hasCharges = (c.status === "returned" || c.status === "settled") && !!priced
  const overdue = c.status === "out" && new Date(c.agreed_end) < new Date()

  const [tab, setTab] = useState<Tab>("terms")
  const [msgs, setMsgs] = useState<Msg[] | null>(null)
  const [openMsg, setOpenMsg] = useState<Msg | null>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const fit = useFit()

  // Refetched after every step (status or history changes), so the new SMS/email shows at once.
  useEffect(() => {
    let live = true
    fetch(`/api/hire/contracts/${c.id}/messages`).then(async r => {
      const d = await r.json().catch(() => ({}))
      if (live) setMsgs(r.ok ? d.messages ?? [] : [])
    })
    return () => { live = false }
  }, [c.id, c.status, events.length])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(t)
  }, [toast])

  async function remind() {
    setBusy(true)
    const r = await fetch(`/api/hire/contracts/${c.id}/remind`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) return setToast({ text: d.error ?? "Couldn't send the reminder", err: true })
    if (d.deduplicated) setToast({ text: `A ${d.kind === "overdue" ? "late-return" : "due-back"} reminder already went out today.` })
    else if (!d.sent?.length) setToast({ text: `Nobody to tell: ${(d.skipped ?? []).join("; ")}.`, err: true })
    else setToast({ text: `${d.kind === "overdue" ? "Late-return" : "Due-back"} reminder sent by ${d.sent.map((s: { channel: string }) => s.channel.toUpperCase()).join(" and ")}.` })
    const m = await fetch(`/api/hire/contracts/${c.id}/messages`).then(x => x.json()).catch(() => null)
    if (m?.messages) setMsgs(m.messages)
  }

  const terms: Tile[] = [
    { k: "Unit", v: <Link href={`/dashboard/assets/${asset.id}`}>{asset.permanent_code} · {asset.name}</Link> },
    { k: "Customer", v: `${customer.name}${customer.phone ? ` · ${customer.phone}` : ""}` },
    { k: "Charged", v: `${BASIS_LABEL[c.basis as keyof typeof BASIS_LABEL] ?? c.basis} · ${money(c.rate)}`, key: true },
    { k: "Minimum", v: c.minimum_units > 0 ? plural(c.minimum_units) : "None" },
    { k: `Part ${unit}s`, v: ROUNDING_LABEL[c.rounding] ?? c.rounding },
    { k: "Late return", v: `${money(c.late_rate)} per ${unit} after ${c.grace_minutes} min` },
    { k: "Agreed from", v: dt(c.agreed_start) },
    { k: "Agreed until", v: dt(c.agreed_end) },
    { k: "Went out", v: `${dt(c.out_at)}${c.out_meter != null ? ` · meter ${c.out_meter}` : ""}` },
    { k: "Returned", v: `${dt(c.returned_at)}${c.return_meter != null ? ` · meter ${c.return_meter}` : ""}` },
    ...(c.return_condition ? [{ k: "Condition at return", v: c.return_condition }] : []),
    ...(c.notes ? [{ k: "Notes", v: c.notes }] : []),
  ]
  const balance = invoice && c.charge_total != null ? Math.max(0, c.charge_total - invoice.received) : null
  const moneyTiles: Tile[] = [
    { k: "Deposit required", v: money(c.deposit_required), key: true },
    { k: "Deposit held now", v: money(c.deposit_held - c.deposit_applied - c.deposit_refunded), key: true },
    { k: "Applied to invoice", v: c.deposit_applied > 0 ? money(c.deposit_applied) : "—" },
    { k: "Refunded", v: c.deposit_refunded > 0 ? money(c.deposit_refunded) : "—" },
    { k: "Invoice", v: invoice ? <Link href={`/dashboard/invoices/${invoice.id}`}>{invoice.invoice_number}</Link> : "Issued when the hire is settled" },
    { k: "Invoice total", v: c.charge_total != null ? money(c.charge_total) : "—" },
    { k: "Received", v: invoice ? money(invoice.received) : "—" },
    { k: "Balance due", v: balance != null ? money(balance) : "—", key: true },
    { k: "Invoice status", v: invoice?.status ?? "—" },
  ]
  const chargeRows = priced ? [
    ...priced.lines.map((l, i) => ({ id: `l${i}`, title: l.kind === "late" ? "Late return" : "Hire", sub: l.explanation, units: `${l.units} ${l.unit}`, rate: money(l.rate), amount: money(l.amount), waived: false, icon: l.kind === "late" ? "late" : "hire" })),
    ...priced.damage.map(d => ({ id: d.id, title: `Damage: ${d.description}`, sub: d.decision === "waive" ? `Waived${d.reason ? `: ${d.reason}` : ""}` : "Charged to the customer", units: "", rate: "", amount: money(Number(d.amount)), waived: d.decision === "waive", icon: "damage" })),
  ] : []
  const history = useMemo(() => [...events].reverse(), [events])
  const messages = msgs ?? []

  const listRows = Math.max(1, Math.floor(fit.h / ROW_H))
  const cols = fit.w >= 1000 ? 3 : fit.w >= 600 ? 2 : 1
  const tileRows = Math.max(1, Math.floor((fit.h - 28 + TILE_GAP) / (TILE_H + TILE_GAP)))
  const pTerms = usePaged(terms, tileRows * cols)
  const pMoney = usePaged(moneyTiles, tileRows * cols)
  const pCharges = usePaged(chargeRows, listRows)
  const pMsgs = usePaged(messages, listRows)
  const pHist = usePaged(history, listRows)
  const pager = { terms: pTerms, money: pMoney, charges: pCharges, messages: pMsgs, history: pHist }[tab]

  const tabs: [Tab, string, React.ReactNode, number | null][] = [
    ["terms", "Terms", <FileText key="i" size={14} />, null],
    ["money", "Deposit & invoice", <Wallet key="i" size={14} />, null],
    ...(hasCharges ? [["charges", "Charges", <Receipt key="i" size={14} />, chargeRows.length] as [Tab, string, React.ReactNode, number]] : []),
    ["messages", "Messages", <MessageSquare key="i" size={14} />, msgs ? messages.length : null],
    ["history", "History", <History key="i" size={14} />, events.length],
  ]

  const grid = (tiles: Tile[]) => (
    <div className="hcx-kv" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {tiles.map(t => <div key={t.k} className={`hcx-tile${t.key ? " is-key" : ""}`}><span>{t.k}</span><b title={typeof t.v === "string" ? t.v : undefined}>{t.v}</b></div>)}
    </div>
  )

  const footNote = {
    terms: "A hire keeps the terms it started with; changing a rate card never reprices it.",
    money: "Deposits are held as a liability (2180) until settlement; they are not income.",
    charges: priced?.total != null ? <>Total before tax <strong>{money(priced.total)}</strong>{c.status === "returned" ? " · settling adds sales tax and applies the deposit" : ""}</> : "Charges",
    messages: "Kept in the outbox; no SMS or email service is connected yet.",
    history: "Kept permanently.",
  }[tab]

  return (
    <>
      <section className="g-card hcx" aria-label={`Hire contract ${c.contract_number}`}>
        <div className="hcx-head">
          <Link href="/dashboard/hire" className="hcx-back" aria-label="Back to hire"><ArrowLeft size={16} /></Link>
          <div className="hcx-title">
            <strong>{c.contract_number} · {asset.name}</strong>
            <small>
              {customer.name}{customer.phone ? ` · ${customer.phone}` : ""}
              <span className={`g-badge ${HIRE_STATUS[c.status]?.[1] ?? "g-badge-gray"}`}>{HIRE_STATUS[c.status]?.[0] ?? c.status}</span>
              {overdue && <span className="g-badge g-badge-red">Overdue since {short(c.agreed_end)}</span>}
            </small>
          </div>
          <div className="hcx-acts">
            {c.status === "reserved" && <button type="button" className="g-btn g-btn-outline g-btn-sm" aria-haspopup="dialog" onClick={() => setEditing(true)}><Pencil size={14} /> Edit reservation</button>}
            <HireActions id={c.id} status={c.status} basis={c.basis} currency={c.currency} agreedEnd={c.agreed_end} manager={manager} accounts={accounts}
              depositDue={Math.max(0, c.deposit_required - c.deposit_held)} meter={asset.current_meter} />
          </div>
        </div>

        <div className="hcx-bar">
          <div className="hcx-tabs" role="tablist" aria-label="Contract">
            {tabs.map(([k, label, icon, n]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "is-on" : ""} onClick={() => setTab(k)}>
                {icon} {label}{n != null && <span className="hcx-count">{n}</span>}
              </button>))}
          </div>
          <div className="hcx-tools">
            {tab === "messages" && c.status === "out" && <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy} onClick={remind}><Bell size={14} /> {busy ? "Sending…" : "Remind customer"}</button>}
            {tab === "history" && manager && <a className="g-btn g-btn-outline g-btn-sm" href={`/api/audit-export?kind=hire&id=${c.id}`}>Audit export (CSV)</a>}
          </div>
        </div>

        <div className="hcx-list" ref={fit.ref} role="tabpanel">
          {tab === "terms" && grid(pTerms.slice)}
          {tab === "money" && grid(pMoney.slice)}
          {tab === "charges" && (charges && "error" in charges
            ? <div className="hcx-empty"><strong>Charges can&apos;t be priced</strong><span>{charges.error}</span></div>
            : pCharges.slice.map(r => (
              <div key={r.id} className="hcx-row">
                <span className={`hcx-ic${r.icon === "damage" ? "" : " is-brand"}`} aria-hidden="true">{r.icon === "damage" ? <Wrench size={15} /> : r.icon === "late" ? <Bell size={15} /> : <Receipt size={15} />}</span>
                <span className="hcx-two"><strong>{r.title}</strong><small>{r.sub}</small></span>
                <span className="hcx-cell">{r.units}{r.rate ? ` × ${r.rate}` : ""}</span>
                <span className="hcx-num">{r.waived ? <s>{r.amount}</s> : r.amount}</span>
              </div>)))}
          {tab === "messages" && (msgs === null
            ? <div className="hcx-empty">Loading…</div>
            : messages.length === 0
              ? <div className="hcx-empty"><span className="hcx-empty-art"><MessageSquare size={34} /></span><strong>No messages yet</strong><span>The customer gets an SMS and an email at every step of the hire.</span></div>
              : pMsgs.slice.map(m => (
                <button key={m.id} type="button" className="hcx-row is-btn" aria-haspopup="dialog" onClick={() => setOpenMsg(m)}>
                  <span className="hcx-ic" aria-hidden="true">{m.channel === "email" ? <Mail size={15} /> : <Smartphone size={15} />}</span>
                  <span className="hcx-two"><strong>{m.subject}</strong><small>{m.body}</small></span>
                  <span className="hcx-cell">{m.channel.toUpperCase()} to {m.recipient}</span>
                  <span className="hcx-num">{short(m.captured_at)}<small>{m.notice ? NOTICE[m.notice] ?? m.notice : ""}</small></span>
                </button>)))}
          {tab === "history" && pHist.slice.map((e, i) => {
            const bits = [e.detail.reason, e.detail.description, e.detail.condition].filter(x => typeof x === "string" && x) as string[]
            return (
              <div key={`${e.created_at}-${i}`} className="hcx-row">
                <span className="hcx-ic" aria-hidden="true"><CircleDot size={15} /></span>
                <span className="hcx-two">
                  <strong>{EVENT[e.kind] ?? e.kind}{e.amount != null ? ` · ${money(e.amount)}` : ""}</strong>
                  <small>{[...bits, e.journal_id ? "posted to the ledger" : ""].filter(Boolean).join(" · ") || " "}</small>
                </span>
                <span className="hcx-num">{short(e.created_at)}<small>{e.actor_name ?? ""}</small></span>
              </div>)
          })}
          {!(tab === "messages" && messages.length === 0) && !(tab === "charges" && charges && "error" in charges) && <Fill tab={tab} status={c.status} />}
        </div>

        <div className="hcx-foot">
          <span>{footNote}</span>
          <Pager page={pager.page} pages={pager.pages} setPage={pager.setPage} label={tab} />
        </div>

        {toast && (
          <div className={`hcx-toast${toast.err ? " is-err" : ""}`} role={toast.err ? "alert" : "status"}>
            <span>{toast.text}</span>
            <button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
          </div>
        )}
      </section>

      {openMsg && createPortal(
        <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) setOpenMsg(null) }}>
          <div className="g-modal hcx-modal" role="dialog" aria-modal="true" aria-label={openMsg.subject}>
            <div className="g-modal-header">
              <div className="g-modal-title">{openMsg.channel === "email" ? <Mail size={16} /> : <Smartphone size={16} />} {openMsg.subject}</div>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpenMsg(null)} aria-label="Close"><X size={15} /></button>
            </div>
            <div className="g-modal-body">
              <dl className="hcx-dl">
                <div><dt>Channel</dt><dd>{openMsg.channel.toUpperCase()}</dd></div>
                <div><dt>To</dt><dd>{openMsg.recipient}</dd></div>
                <div><dt>When</dt><dd>{dt(openMsg.captured_at)}</dd></div>
                <div><dt>About</dt><dd>{openMsg.notice ? NOTICE[openMsg.notice] ?? openMsg.notice : "Hire"}</dd></div>
              </dl>
              <pre className="hcx-msg">{openMsg.body}</pre>
              <p className="g-td-sm" style={{ margin: 0 }}>Kept in the outbox. No SMS or email service is connected, so this was not delivered to the customer&apos;s phone or inbox.</p>
            </div>
            <div className="g-modal-footer"><button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setOpenMsg(null)}>Close</button></div>
          </div>
        </div>, document.body)}

      {editing && (
        <EditReservation id={c.id} start={c.agreed_start} end={c.agreed_end} notes={c.notes} customerId={c.customer_id} customers={customers}
          onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); setToast({ text: "Reservation changed. The change is in the history." }); router.refresh() }} />
      )}
    </>
  )
}

function EditReservation({ id, start, end, notes, customerId, customers, onClose, onSaved }: {
  id: string; start: string; end: string; notes: string | null; customerId: string; customers: { id: string; name: string }[] | null
  onClose: () => void; onSaved: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [busy, onClose])

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const body: Record<string, unknown> = {}
    const s = String(f.get("start")); const en = String(f.get("end"))
    if (s !== localInput(start)) body.agreed_start = new Date(s).toISOString()
    if (en !== localInput(end)) body.agreed_end = new Date(en).toISOString()
    const n = String(f.get("notes") ?? "").trim()
    if (n !== (notes ?? "")) body.notes = n || null
    const cust = f.get("customer_id")
    if (cust && cust !== customerId) body.customer_id = cust
    if (Object.keys(body).length === 0) return onClose()
    setBusy(true); setError("")
    const r = await fetch(`/api/hire/contracts/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) return setError(d.error ?? "Couldn't change the reservation")
    onSaved()
  }

  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <form className="g-modal hcx-modal" role="dialog" aria-modal="true" aria-labelledby="hcx-edit-t" onSubmit={submit}>
        <div className="g-modal-header">
          <div className="g-modal-title" id="hcx-edit-t"><Pencil size={16} /> Edit reservation</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Close" disabled={busy} onClick={onClose}><X size={15} /></button>
        </div>
        <div className="g-modal-body">
          <div className="hcx-fields">
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Starts</span><input name="start" type="datetime-local" required defaultValue={localInput(start)} className="g-input" /></label>
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Ends</span><input name="end" type="datetime-local" required defaultValue={localInput(end)} className="g-input" /></label>
            {customers && (
              <label className="g-form-group is-wide" style={{ margin: 0 }}><span className="g-label">Customer</span>
                <select name="customer_id" className="g-input" defaultValue={customerId}>{customers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>)}
            <label className="g-form-group is-wide" style={{ margin: 0 }}><span className="g-label">Notes</span><textarea name="notes" rows={2} maxLength={2000} defaultValue={notes ?? ""} className="g-input" /></label>
          </div>
          <p className="g-td-sm" style={{ margin: 0 }}>The rate stays as booked, and the new period can&apos;t overlap another booking of this unit.{customers ? "" : " A deposit is held, so the customer can't change."}</p>
          {error && <div role="alert" style={{ color: "var(--st-red)" }}>{error}</div>}
        </div>
        <div className="g-modal-footer">
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="g-btn g-btn-primary g-btn-sm" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
        </div>
      </form>
    </div>, document.body)
}

const FILL: Record<Tab, [typeof FileText, string, string]> = {
  terms: [FileText, "Terms locked at booking", "Rate, minimum, rounding and late charges stay as agreed for the whole hire."],
  money: [Wallet, "Deposit held apart", "It sits in Customer Deposits Held until settlement, then pays the invoice first."],
  charges: [Receipt, "Priced from the agreed terms", "Hire, late return and damage, each with how it was worked out."],
  messages: [Mail, "Every step tells the customer", "An SMS and an email go out at each step and wait here in the outbox."],
  history: [History, "Nothing is ever rewritten", "Each step is kept with who did it and when, and what reached the ledger."],
}

/** Fills the space under a short list; hidden by a container query once the list needs the room. */
function Fill({ tab, status }: { tab: Tab; status: string }) {
  const [Icon, title, text] = FILL[tab]
  return (
    <div className="hcx-fill" aria-hidden="true">
      <div className="hcx-fill-in">
        <span className="hcx-fill-art"><Icon size={38} strokeWidth={1.6} /></span>
        <strong>{title}</strong>
        <span>{text}{tab === "terms" && status === "reserved" ? " Edit the reservation until it goes out." : ""}</span>
      </div>
    </div>
  )
}
