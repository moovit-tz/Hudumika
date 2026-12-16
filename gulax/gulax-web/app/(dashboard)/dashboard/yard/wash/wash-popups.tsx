"use client"

/** Wash Bays popups: bill a finished wash, cancel one, sell a prepaid package, make the customer link. */
import { useState } from "react"
import { Copy, Package, Receipt, Share2 } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"
import { CustomerPicker, type PickedCustomer } from "./customer-picker"
import { Popup, postWash, type Service } from "./wash-ui"

export type Wash = {
  id: string; registration: string; starts: string; ends: string; status: "booked" | "in_progress" | "completed" | "cancelled" | "no_show"; price: string; deposit_amount: string
  visit_id: string | null; customer_id: string | null; customer_name: string | null; customer_phone: string | null
  service: string; lane: string; invoice_id: string | null; prepaid: boolean
}
export const clock = (d: string) => new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
type Sub = { onClose: () => void; onDone: (text: string) => void }

export function BillWash({ wash: w, onClose, onDone }: { wash: Wash } & Sub) {
  const { format } = useCurrency()
  const [customer, setCustomer] = useState<PickedCustomer | null>(w.customer_id ? { id: w.customer_id, name: w.customer_name ?? "" } : null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function bill() {
    if (!customer) return
    setBusy(true); setError("")
    const r = await postWash(`wash/bookings/${w.id}/settle`, { customer_id: customer.id })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    onDone(r.data.invoice_number ? `Invoice ${r.data.invoice_number} issued` : "Billed")
  }
  return (
    <Popup title={`Bill ${w.registration}`} icon={<Receipt size={16} />} busy={busy} onClose={onClose}
      footer={<button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy || !customer} onClick={bill}>{busy ? "Billing…" : "Issue invoice"}</button>}>
      <p className="wsh-sum">{w.service} · {clock(w.starts)} · {w.lane}</p>
      {w.customer_id ? <div className="wsh-picked"><span>Customer</span><strong>{customer?.name}</strong></div>
        : <CustomerPicker value={customer} onChange={setCustomer} label="Who is paying?" startName={w.customer_name ?? ""} startPhone={w.customer_phone ?? ""} />}
      <div className="wsh-total"><span>Price before tax{Number(w.deposit_amount) > 0 ? ` · ${format(Number(w.deposit_amount))} deposit already paid` : ""}</span><strong>{format(Number(w.price))}</strong></div>
      {error && <p role="alert" className="wsh-err">{error}</p>}
    </Popup>
  )
}

export function CancelWash({ wash: w, onClose, onDone }: { wash: Wash } & Sub) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function end(status: "cancelled" | "no_show") {
    setBusy(true); setError("")
    const r = await postWash(`wash/bookings/${w.id}`, { status }, "PATCH")
    setBusy(false)
    if (!r.ok) return setError(r.error)
    onDone(status === "cancelled" ? `${w.registration} cancelled` : `${w.registration} marked as didn't come`)
  }
  return (
    <Popup title={`Cancel ${w.registration}?`} busy={busy} onClose={onClose}
      footer={<><button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={() => end("no_show")}>They didn&apos;t come</button>
        <button type="button" className="g-btn g-btn-danger g-btn-sm" disabled={busy} onClick={() => end("cancelled")}>Cancel the wash</button></>}>
      <p className="wsh-sum">{w.service} at {clock(w.starts)} on {w.lane}</p>
      <p className="wsh-muted">Either way the lane is free again.{w.prepaid ? " Cancelling puts the wash back on their package; not coming uses it up." : ""}</p>
      {error && <p role="alert" className="wsh-err">{error}</p>}
    </Popup>
  )
}

export function SellPackage({ services, onClose, onDone }: { services: Service[] } & Sub) {
  const { currency, format } = useCurrency()
  const [customer, setCustomer] = useState<PickedCustomer | null>(null)
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "")
  const [count, setCount] = useState("10")
  const [typed, setTyped] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const svc = services.find(s => s.id === serviceId)
  const n = Math.min(500, Math.floor(Number(count)) || 0)
  const price = typed ?? (svc && n ? String(Number(svc.price) * n) : "")
  async function sell() {
    if (!customer || !n || !price) return
    setBusy(true); setError("")
    const r = await postWash("wash/packages", { customer_id: customer.id, service_id: serviceId || undefined, name: `${n} × ${svc?.name ?? "any wash"}`, total_washes: n, price: Number(price), currency: svc?.currency ?? currency })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    onDone(`${n} washes sold to ${customer.name}`)
  }
  return (
    <Popup title="Sell a prepaid package" icon={<Package size={16} />} busy={busy} onClose={onClose}
      footer={<button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy || !customer || !n || !price} onClick={sell}>{busy ? "Selling…" : "Issue invoice"}</button>}>
      <CustomerPicker value={customer} onChange={setCustomer} label="Customer" />
      <div className="wsh-grid">
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Good for</span>
          <select className="g-select" value={serviceId} onChange={e => { setServiceId(e.target.value); setTyped(null) }}>{services.map(s => <option key={s.id} value={s.id}>{s.name} · {s.size_class}</option>)}<option value="">Any wash</option></select></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">How many washes</span><input className="g-input" inputMode="numeric" value={count} onChange={e => { setCount(e.target.value.replace(/\D/g, "").slice(0, 3)); setTyped(null) }} /></label>
        <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Package price</span><input className="g-input" inputMode="decimal" value={price} onChange={e => setTyped(e.target.value.replace(/[^\d.]/g, ""))} /></label>
      </div>
      <p className="wsh-muted">{n && Number(price) ? `${format(Number(price) / n)} a wash. ` : ""}Invoiced now; each booking then uses one.</p>
      {error && <p role="alert" className="wsh-err">{error}</p>}
    </Popup>
  )
}

export function BookingLink({ branchId, branchName, onClose }: { branchId: string; branchName: string; onClose: () => void }) {
  const [url, setUrl] = useState("")
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function make() {
    setBusy(true); setError("")
    const r = await postWash("booking-links", { branch_id: branchId, label: `${branchName} booking` })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    setUrl(`${window.location.origin}${r.data.path}`)
  }
  async function copy() { try { await navigator.clipboard.writeText(url); setCopied(true) } catch { setError("Copying is blocked here. Select the link and copy it.") } }
  return (
    <Popup title="Customer booking link" icon={<Share2 size={16} />} busy={busy} onClose={onClose}
      footer={url ? <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={copy}><Copy size={14} /> {copied ? "Copied" : "Copy link"}</button>
        : <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={busy} onClick={make}>{busy ? "Creating…" : "Create link"}</button>}>
      {url ? <input className="g-input" readOnly value={url} aria-label="Booking link" onFocus={e => e.target.select()} />
        : <p className="wsh-muted">Customers open it on their phone and book without signing in. Creating a new link stops {branchName}&apos;s earlier one from working.</p>}
      {error && <p role="alert" className="wsh-err">{error}</p>}
    </Popup>
  )
}
