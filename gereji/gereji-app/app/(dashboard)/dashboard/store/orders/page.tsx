"use client"

import { useState, useEffect, useCallback } from "react"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { useCurrency } from "@/lib/currency-context"
import { Search, ShoppingCart, Plus, X } from "lucide-react"
import { createPortal } from "react-dom"

type Order = {
  id: string; orderNumber: string; customerName: string; customerPhone: string | null
  customerEmail: string | null; status: string; paymentStatus: string
  total: number; source: string; createdAt: string
}

const STATUS_OPTS = ["", "pending", "confirmed", "processing", "shipped", "delivered", "cancelled"]
const STATUS_CLASS: Record<string, string> = {
  pending: "ec-status ec-status-pending", confirmed: "ec-status ec-status-confirmed",
  processing: "ec-status ec-status-processing", shipped: "ec-status ec-status-shipped",
  delivered: "ec-status ec-status-delivered", cancelled: "ec-status ec-status-cancelled",
}
const PAY_CLASS: Record<string, string> = {
  unpaid: "ec-status ec-pay-unpaid", paid: "ec-status ec-pay-paid",
  partial: "ec-status ec-pay-partial", refunded: "ec-status ec-pay-refunded",
}

function QuickOrderModal({ onSave, onClose }: { onSave: () => void; onClose: () => void }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ customerName: "", customerPhone: "", customerEmail: "", notes: "", paymentMethod: "cash" })
  const setF = (k: keyof typeof form, v: string) => setForm(p => ({ ...p, [k]: v }))
  // Products on sale, and the order's lines. One request key per open form, so
  // a double-click or a retry can't create the sale twice.
  const [catalogue, setCatalogue] = useState<{ id: string; name: string; sku: string | null; price: number; stock: number | null }[]>([])
  const [lines, setLines] = useState<{ productId: string; quantity: number }[]>([{ productId: "", quantity: 1 }])
  const [requestKey] = useState(() => crypto.randomUUID())
  useEffect(() => {
    fetch("/api/ec/products?status=active&limit=200").then(r => r.json()).then(d => setCatalogue(d.products ?? [])).catch(() => {})
  }, [])
  const total = lines.reduce((t, l) => t + (catalogue.find(p => p.id === l.productId)?.price ?? 0) * l.quantity, 0)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const items = lines.filter(l => l.productId && l.quantity > 0)
    if (items.length === 0) { setError("Add at least one product."); return }
    setSaving(true); setError(null)
    const res = await fetch("/api/ec/orders", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, customerName: form.customerName.trim() || undefined, items, requestKey, source: "counter" }),
    })
    setSaving(false)
    if (!res.ok) { setError(await res.json().then((b: { error?: string }) => b.error ?? null).catch(() => null) ?? "Could not create the order."); return }
    onSave()
  }

  if (typeof document === "undefined") return null
  return createPortal(
    <div className="ec-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="ec-modal">
        <div className="ec-modal-head">
          <span className="ec-modal-title">New Manual Order</span>
          <button type="button" className="ec-modal-close" onClick={onClose}><X size={14} /></button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="ec-modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="g-form-group">
              <label className="g-label">Customer Name</label>
              <input className="g-input" value={form.customerName} onChange={e => setF("customerName", e.target.value)} placeholder="Leave blank for a walk-in customer" />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div className="g-form-group">
                <label className="g-label">Phone</label>
                <input className="g-input" value={form.customerPhone} onChange={e => setF("customerPhone", e.target.value)} placeholder="+254…" />
              </div>
              <div className="g-form-group">
                <label className="g-label">Email</label>
                <input className="g-input" type="email" value={form.customerEmail} onChange={e => setF("customerEmail", e.target.value)} />
              </div>
            </div>
            <div className="g-form-group">
              <label className="g-label">Payment Method</label>
              <select className="g-select" value={form.paymentMethod} onChange={e => setF("paymentMethod", e.target.value)}>
                <option value="cash">Cash</option>
                <option value="mpesa">M-Pesa</option>
                <option value="card">Card</option>
                <option value="bank">Bank Transfer</option>
                <option value="credit">Store Credit</option>
              </select>
            </div>
            <div className="g-form-group">
              <label className="g-label">Notes</label>
              <textarea className="g-textarea" rows={2} value={form.notes} onChange={e => setF("notes", e.target.value)} placeholder="Order notes…" />
            </div>
            <div className="g-form-group">
              <label className="g-label">Products *</label>
              {lines.map((l, i) => {
                const p = catalogue.find(c => c.id === l.productId)
                return (
                  <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 90px auto", gap: 8, marginBottom: 8 }}>
                    <select className="g-select" aria-label={`Product ${i + 1}`} value={l.productId}
                      onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, productId: e.target.value } : x))}>
                      <option value="">Choose a product…</option>
                      {catalogue.map(c => (
                        <option key={c.id} value={c.id} disabled={c.stock !== null && c.stock <= 0}>
                          {c.name}{c.sku ? ` · ${c.sku}` : ""}{c.stock !== null ? ` (${c.stock} in stock)` : ""}
                        </option>
                      ))}
                    </select>
                    <input className="g-input" type="number" min={1} step={1} aria-label={`Quantity ${i + 1}`} value={l.quantity}
                      max={p?.stock ?? undefined}
                      onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x))} />
                    <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label={`Remove product ${i + 1}`} style={{ minWidth: 44, minHeight: 44 }}
                      onClick={() => setLines(ls => ls.length > 1 ? ls.filter((_, j) => j !== i) : [{ productId: "", quantity: 1 }])}>
                      <X size={14} />
                    </button>
                  </div>
                )
              })}
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setLines(ls => [...ls, { productId: "", quantity: 1 }])}>
                + Add product
              </button>
              <div style={{ fontSize: 13, marginTop: 8 }}>Total before tax: <strong>{total.toLocaleString()}</strong> · VAT is added from your workspace&apos;s tax settings</div>
            </div>
            {error && <div role="alert" style={{ fontSize: 13, color: "var(--g-red, #dc2626)" }}>{error}</div>}
          </div>
          <div className="ec-modal-foot">
            <button type="button" className="g-btn g-btn-outline" onClick={onClose}>Cancel</button>
            <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
              {saving ? "Creating…" : "Create Order"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}

export default function OrdersPage() {
  const { format } = useCurrency()
  const [orders, setOrders]       = useState<Order[]>([])
  const [loading, setLoading]     = useState(true)
  const [search, setSearch]       = useState("")
  const [filterStatus, setStatus] = useState("")
  const [showNew, setShowNew]     = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    const p = new URLSearchParams()
    if (filterStatus) p.set("status", filterStatus)
    fetch("/api/ec/orders?" + p.toString())
      .then(r => r.json())
      .then(d => { setOrders(d.orders ?? []); setLoading(false) })
      .catch(() => setLoading(false))
  }, [filterStatus])

  useEffect(() => { load() }, [load])

  const filtered = orders.filter(o =>
    !search ||
    o.orderNumber.toLowerCase().includes(search.toLowerCase()) ||
    o.customerName.toLowerCase().includes(search.toLowerCase()) ||
    (o.customerPhone?.includes(search) ?? false),
  )

  function fmt(d: string) {
    return new Date(d).toLocaleDateString("en-TZ", { day: "2-digit", month: "short", year: "numeric" })
  }

  return (
    <>
      <Header title="Orders" />
      <main className="g-main">
        <div className="g-page-header">
          <div>
            <div className="g-page-title">Orders</div>
            <div className="g-page-sub">{filtered.length} orders</div>
          </div>
          <button type="button" className="g-btn g-btn-primary" onClick={() => setShowNew(true)}>
            <Plus size={15} /> New Order
          </button>
        </div>

        <div className="ec-toolbar">
          <div className="ec-search-wrap">
            <Search size={14} className="ec-search-icon" />
            <input className="ec-search-input" placeholder="Search order, customer…" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <select className="ec-filter-select" value={filterStatus} onChange={e => setStatus(e.target.value)}>
            <option value="">All Status</option>
            {STATUS_OPTS.filter(Boolean).map(s => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
          </select>
        </div>

        {loading ? (
          <div style={{ textAlign: "center", padding: 48, color: "var(--g-text-muted)", fontSize: 13 }}>Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="g-card">
            <div className="g-empty">
              <ShoppingCart size={40} style={{ opacity: 0.25, display: "block", margin: "0 auto 10px" }} />
              <div className="g-empty-title">No orders found</div>
              <div className="g-empty-desc">Customer orders will appear here</div>
            </div>
          </div>
        ) : (
          <div className="g-card">
            <div className="g-table-wrap">
              <table className="g-table">
                <thead>
                  <tr>
                    <th>Order #</th>
                    <th>Customer</th>
                    <th>Date</th>
                    <th>Amount</th>
                    <th>Payment</th>
                    <th>Status</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(o => (
                    <tr key={o.id}>
                      <td>
                        <Link href={`/dashboard/store/orders/${o.id}`} className="g-link" style={{ fontWeight: 700, fontSize: 13 }}>
                          {o.orderNumber}
                        </Link>
                      </td>
                      <td>
                        <div style={{ fontWeight: 500, fontSize: 13 }}>{o.customerName}</div>
                        {o.customerPhone && <div style={{ fontSize: 11.5, color: "var(--g-text-muted)" }}>{o.customerPhone}</div>}
                      </td>
                      <td style={{ color: "var(--g-text-muted)", fontSize: 12.5, whiteSpace: "nowrap" }}>{fmt(o.createdAt)}</td>
                      <td style={{ fontWeight: 700, fontSize: 13 }}>{format(o.total)}</td>
                      <td><span className={PAY_CLASS[o.paymentStatus] ?? "ec-status ec-status-draft"}>{o.paymentStatus}</span></td>
                      <td><span className={STATUS_CLASS[o.status] ?? "ec-status ec-status-draft"}>{o.status}</span></td>
                      <td style={{ fontSize: 12, color: "var(--g-text-muted)" }}>{o.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>

      {showNew && <QuickOrderModal onSave={() => { setShowNew(false); load() }} onClose={() => setShowNew(false)} />}
    </>
  )
}
