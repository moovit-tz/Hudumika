"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import Link from "next/link"
import { createPortal } from "react-dom"
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Monitor,
  Plus,
  ShoppingCart,
  X,
} from "lucide-react"
import { PageBanner } from "@/components/layout/header"
import { useCurrency } from "@/lib/currency-context"
import { formatCurrency } from "@/lib/utils"
import type { StoreOrder } from "@/lib/data/store"
import "./orders.css"
import { NumberInput } from "@/components/ui/number-input"

type FilterKey = "all" | "active" | "completed" | "unpaid" | "cancelled"

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "active", label: "In queue" },
  { key: "completed", label: "Delivered" },
  { key: "unpaid", label: "Unpaid / Verify" },
  { key: "cancelled", label: "Closed / Void" },
]

const STATUS_BADGE: Record<string, [string, string]> = {
  pending: ["Pending", "g-badge-amber"],
  confirmed: ["Confirmed", "g-badge-blue"],
  processing: ["Processing", "g-badge-orange"],
  shipped: ["Shipped", "g-badge-blue"],
  delivered: ["Delivered", "g-badge-green"],
  cancelled: ["Cancelled", "g-badge-gray"],
}

const PAY_BADGE: Record<string, [string, string]> = {
  paid: ["Paid", "g-badge-green"],
  partial: ["Partial", "g-badge-orange"],
  unpaid: ["Unpaid", "g-badge-red"],
  refunded: ["Refunded", "g-badge-gray"],
  reversed: ["Reversed", "g-badge-gray"],
}

function formatMethodLabel(method: string | null) {
  if (!method) return null
  const low = method.toLowerCase()
  const map: Record<string, string> = {
    cash: "Cash",
    mpesa: "M-Pesa",
    tigopesa: "Tigo Pesa",
    airtel: "Airtel Money",
    hudupay: "HuduPay (Petti)",
    hudupay_simulated: "HuduPay (Simulated)",
    petti: "Petti Wallet",
    payment_link: "Payment Link",
    stripe: "Stripe",
    flutterwave: "Flutterwave",
    paystack: "Paystack",
    selcom: "Selcom",
    azampay: "Azam Pay",
    card: "Card",
    bank: "Bank transfer",
    credit: "Store credit",
    mobile_money: "Mobile money",
  }
  if (low.startsWith("gateway:")) {
    const gw = low.slice(8)
    return map[gw] ?? `${gw.charAt(0).toUpperCase()}${gw.slice(1)} Link`
  }
  return map[low] ?? method.replace(/_/g, " ")
}

function formatSourceLabel(source: string) {
  const map: Record<string, string> = {
    counter: "Counter",
    pos: "POS",
    storefront: "Storefront",
    online: "Online",
    api: "API",
  }
  return map[source.toLowerCase()] ?? source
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
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  useEffect(() => {
    fetch("/api/ec/products?status=active&limit=200")
      .then(r => r.json())
      .then(d => setCatalogue(d.products ?? []))
      .catch(() => {})
  }, [])

  const total = lines.reduce((t, l) => t + (catalogue.find(p => p.id === l.productId)?.price ?? 0) * l.quantity, 0)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const items = lines.filter(l => l.productId && l.quantity > 0)
    if (items.length === 0) { setError("Add at least one product."); return }
    setSaving(true)
    setError(null)
    const res = await fetch("/api/ec/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, customerName: form.customerName.trim() || undefined, items, requestKey, source: "counter" }),
    })
    setSaving(false)
    if (!res.ok) {
      setError(await res.json().then((b: { error?: string }) => b.error ?? null).catch(() => null) ?? "Could not create the order.")
      return
    }
    onSave()
  }

  if (typeof document === "undefined") return null
  return createPortal(
    <div className="g-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="g-modal ord-modal" role="dialog" aria-modal="true" aria-label="New Manual Order">
        <div className="g-modal-header">
          <div className="g-modal-title">New Manual Order</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="g-modal-body">
            <div className="g-form-group">
              <label className="g-label" htmlFor="ord-customer-name">Customer Name</label>
              <input
                id="ord-customer-name"
                className="g-input"
                value={form.customerName}
                onChange={e => setF("customerName", e.target.value)}
                placeholder="Leave blank for a walk-in customer"
              />
            </div>

            <div className="ord-modal-row">
              <div className="g-form-group">
                <label className="g-label" htmlFor="ord-customer-phone">Phone</label>
                <input
                  id="ord-customer-phone"
                  className="g-input"
                  value={form.customerPhone}
                  onChange={e => setF("customerPhone", e.target.value)}
                  placeholder="+255…"
                />
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="ord-customer-email">Email</label>
                <input
                  id="ord-customer-email"
                  className="g-input"
                  type="email"
                  value={form.customerEmail}
                  onChange={e => setF("customerEmail", e.target.value)}
                />
              </div>
            </div>

            <div className="g-form-group">
              <label className="g-label" htmlFor="ord-payment-method">Payment Method</label>
              <select
                id="ord-payment-method"
                className="g-select"
                value={form.paymentMethod}
                onChange={e => setF("paymentMethod", e.target.value)}
              >
                <option value="cash">Cash</option>
                <option value="mpesa">M-Pesa</option>
                <option value="card">Card</option>
                <option value="bank">Bank Transfer</option>
                <option value="credit">Store Credit</option>
              </select>
            </div>

            <div className="g-form-group">
              <label className="g-label" htmlFor="ord-notes">Notes</label>
              <textarea
                id="ord-notes"
                className="g-textarea"
                rows={2}
                value={form.notes}
                onChange={e => setF("notes", e.target.value)}
                placeholder="Order notes…"
              />
            </div>

            <div className="g-form-group">
              <label className="g-label" htmlFor="ord-product-0">Products *</label>
              {lines.map((l, i) => {
                const p = catalogue.find(c => c.id === l.productId)
                return (
                  <div key={i} className="ord-line-row">
                    <select
                      id={`ord-product-${i}`}
                      className="g-select"
                      aria-label={`Product ${i + 1}`}
                      value={l.productId}
                      onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, productId: e.target.value } : x))}
                    >
                      <option value="">Choose a product…</option>
                      {catalogue.map(c => (
                        <option key={c.id} value={c.id} disabled={c.stock !== null && c.stock <= 0}>
                          {c.name}{c.sku ? ` · ${c.sku}` : ""}{c.stock !== null ? ` (${c.stock} in stock)` : ""}
                        </option>
                      ))}
                    </select>
                    <NumberInput
                      className="g-input"
                      min={1}
                      step={1}
                      aria-label={`Quantity ${i + 1}`}
                      value={l.quantity}
                      max={p?.stock ?? undefined}
                      onChange={e => setLines(ls => ls.map((x, j) => j === i ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x))}
                    />
                    <button
                      type="button"
                      className="g-btn g-btn-ghost g-btn-sm ord-line-remove"
                      aria-label={`Remove product ${i + 1}`}
                      onClick={() => setLines(ls => ls.length > 1 ? ls.filter((_, j) => j !== i) : [{ productId: "", quantity: 1 }])}
                    >
                      <X size={14} />
                    </button>
                  </div>
                )
              })}
              <button
                type="button"
                className="g-btn g-btn-outline g-btn-sm"
                style={{ width: "fit-content" }}
                onClick={() => setLines(ls => [...ls, { productId: "", quantity: 1 }])}
              >
                + Add product
              </button>
              <div className="ord-sub" style={{ marginTop: 6, whiteSpace: "normal" }}>
                Total before tax: <strong style={{ color: "var(--g-text)" }}>{total.toLocaleString()}</strong> · VAT is added from your workspace&apos;s tax settings
              </div>
            </div>

            {error && <div role="alert" style={{ fontSize: 13, color: "var(--g-red)" }}>{error}</div>}
          </div>
          <div className="g-modal-footer">
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose}>Cancel</button>
            <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={saving}>
              {saving ? "Creating…" : "Create Order"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}

export default function OrdersClient({
  initialOrders,
  currency,
}: {
  initialOrders: StoreOrder[]
  currency: string
}) {
  const { currency: activeCurrency } = useCurrency()
  const displayCurrency = activeCurrency || currency
  const [orders, setOrders] = useState<StoreOrder[]>(initialOrders)
  const [filter, setFilter] = useState<FilterKey>("all")
  // A dashboard card can open this page on a tab: /dashboard/store/orders?filter=active
  useEffect(() => {
    const want = new URLSearchParams(window.location.search).get("filter")
    if (want && FILTERS.some(f => f.key === want)) setFilter(want as FilterKey)
  }, [])
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(6)
  const [showNew, setShowNew] = useState(false)
  const tableAreaRef = useRef<HTMLDivElement | null>(null)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/ec/orders?limit=200")
      const data = await res.json()
      if (Array.isArray(data.orders)) setOrders(data.orders)
    } catch { /* ignore transient error */ }
  }, [])

  useEffect(() => {
    function onFilter(e: Event) {
      setSearch(String((e as CustomEvent).detail ?? ""))
      setPage(1)
    }
    window.addEventListener("gulax:filter-query", onFilter)
    return () => window.removeEventListener("gulax:filter-query", onFilter)
  }, [])

  useEffect(() => {
    const el = tableAreaRef.current
    if (!el) return
    const measure = () => {
      const h = el.clientHeight
      if (!h) return
      setPageSize(Math.max(4, Math.floor((h - 46) / 52)))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener("resize", measure)
    return () => { ro.disconnect(); window.removeEventListener("resize", measure) }
  }, [])

  const stats = useMemo(() => {
    const active = orders.filter(o => ["pending", "confirmed", "processing", "shipped"].includes(o.status))
    const delivered = orders.filter(o => o.status === "delivered")
    const paid = orders.filter(o => o.paymentStatus === "paid")
    const verifyPending = orders.filter(o => o.paymentVerificationStatus === "pending_verification")
    const unpaid = orders.filter(o => o.paymentStatus === "unpaid" || o.paymentStatus === "partial")
    const totalValue = orders.reduce((s, o) => s + Number(o.total || 0), 0)
    const collectedValue = orders.reduce((s, o) => s + Number(o.received || 0), 0)
    const outstandingValue = orders.reduce((s, o) => s + Number(o.balance || 0), 0)
    return { active, delivered, paid, verifyPending, unpaid, totalValue, collectedValue, outstandingValue }
  }, [orders])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return orders.filter(o => {
      if (filter === "active" && !["pending", "confirmed", "processing"].includes(o.status)) return false
      if (filter === "completed" && !["shipped", "delivered"].includes(o.status)) return false
      if (filter === "unpaid" && !["unpaid", "partial"].includes(o.paymentStatus) && o.paymentVerificationStatus !== "pending_verification") return false
      if (filter === "cancelled" && o.status !== "cancelled" && !["refunded", "reversed"].includes(o.paymentStatus)) return false
      if (!q) return true
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        (o.customerPhone?.toLowerCase().includes(q) ?? false) ||
        (o.invoiceNumber?.toLowerCase().includes(q) ?? false) ||
        (o.submittedPaymentRef?.toLowerCase().includes(q) ?? false) ||
        o.source.toLowerCase().includes(q)
      )
    })
  }, [orders, filter, search])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const slice = filtered.slice((safePage - 1) * pageSize, safePage * pageSize)

  function fmtDate(d: string) {
    return new Date(d).toLocaleDateString("en-TZ", { day: "2-digit", month: "short", year: "numeric" })
  }

  return (
    <main className="kb-page">
      <div className="jc-viewport-shell ord-viewport">
        <PageBanner
          title="Store Orders"
          crumb="Orders"
          badge={`${orders.length} Orders`}
          actions={
            <div style={{ display: "inline-flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <Link href="/dashboard/store/pos" className="g-btn g-btn-outline">
                <Monitor size={14} /> POS Till
              </Link>
              <button
                type="button"
                className="g-btn g-btn-primary jc-new-btn"
                onClick={() => setShowNew(true)}
              >
                <Plus size={15} /> New order
              </button>
            </div>
          }
        />

        {/* Orders Portfolio Summary Well */}
        <section className="g-card ord-summary-card" aria-label="Store orders summary">
          <div className="ord-summary-grid">
            <div className="ord-stat-cell">
              <span className="ord-stat-label">Order book</span>
              <span className="ord-stat-val">{formatCurrency(stats.totalValue, displayCurrency)}</span>
              <span className="ord-stat-sub">{orders.length} total orders · {stats.delivered.length} delivered</span>
            </div>
            <div className="ord-stat-cell">
              <span className="ord-stat-label">Collected</span>
              <span className="ord-stat-val">{formatCurrency(stats.collectedValue, displayCurrency)}</span>
              <span className="ord-stat-sub">{stats.paid.length} settled in FinOps</span>
            </div>
            <div className="ord-stat-cell">
              <span className="ord-stat-label">Outstanding balance</span>
              <span className="ord-stat-val">{formatCurrency(stats.outstandingValue, displayCurrency)}</span>
              <span className="ord-stat-sub">
                {stats.verifyPending.length > 0
                  ? `${stats.verifyPending.length} awaiting FinOps verify`
                  : `${stats.unpaid.length} unpaid or partial`}
              </span>
            </div>
            <div className="ord-stat-cell">
              <span className="ord-stat-label">Open queue</span>
              <span className="ord-stat-val">{stats.active.length} orders</span>
              <span className="ord-stat-sub">Pending, processing &amp; dispatch</span>
            </div>
          </div>
        </section>

        {/* Main Paginated Orders Ledger */}
        <section className="g-card ord-table-card" aria-label="Customer spare-parts orders ledger">
          <div className="ord-card-bar">
            <div className="ord-bar-left">
              <h2 className="ord-card-title">Order ledger ({filtered.length})</h2>
              {search.trim() && (
                <span className="ord-search-pill">
                  <span>&ldquo;{search.trim()}&rdquo;</span>
                  <button
                    type="button"
                    className="ord-search-clear"
                    onClick={() => setSearch("")}
                    aria-label="Clear search query"
                  >
                    <X size={11} />
                  </button>
                </span>
              )}
            </div>

            <div className="ord-tabs" role="tablist" aria-label="Filter store orders">
              {FILTERS.map(f => (
                <button
                  key={f.key}
                  type="button"
                  role="tab"
                  aria-selected={filter === f.key}
                  className={`ord-tab${filter === f.key ? " is-active" : ""}`}
                  onClick={() => { setFilter(f.key); setPage(1) }}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div ref={tableAreaRef} className="ord-table-area">
            {slice.length === 0 ? (
              <div className="g-empty" style={{ height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center" }}>
                <span className="g-empty-icon"><ShoppingCart size={22} /></span>
                <div className="g-empty-title">
                  {search || filter !== "all" ? "No matching orders" : "No store orders yet"}
                </div>
                <p className="g-empty-desc">
                  Counter sales, POS till orders, and storefront purchases appear here with live FinOps payment state.
                </p>
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  {(search || filter !== "all") && (
                    <button
                      type="button"
                      className="g-btn g-btn-outline g-btn-sm"
                      onClick={() => { setFilter("all"); setSearch("") }}
                    >
                      Clear filter
                    </button>
                  )}
                  <button
                    type="button"
                    className="g-btn g-btn-primary g-btn-sm"
                    onClick={() => setShowNew(true)}
                  >
                    <Plus size={14} /> New order
                  </button>
                </div>
              </div>
            ) : (
              <table className="ord-table">
                <colgroup>
                  <col style={{ width: "15%" }} />
                  <col style={{ width: "21%" }} />
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "15%" }} />
                  <col style={{ width: "13%" }} />
                  <col style={{ width: "12%" }} />
                  <col style={{ width: "6%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>Order #</th>
                    <th>Customer</th>
                    <th>Invoice &amp; Method</th>
                    <th style={{ textAlign: "right" }}>Amount</th>
                    <th>Payment</th>
                    <th>Status</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {slice.map(o => {
                    const ordBadge = STATUS_BADGE[o.status] ?? [o.status, "g-badge-gray"]
                    const payBadge = PAY_BADGE[o.paymentStatus] ?? [o.paymentStatus, "g-badge-gray"]
                    const methodLbl = formatMethodLabel(o.paymentMethod)
                    const rowCurrency = o.currency || displayCurrency
                    return (
                      <tr key={o.id}>
                        <td>
                          <Link href={`/dashboard/store/orders/${o.id}`} className="g-mono ord-link">
                            {o.orderNumber}
                          </Link>
                          <div className="ord-sub">
                            {fmtDate(o.createdAt)} · {formatSourceLabel(o.source)}
                          </div>
                        </td>
                        <td>
                          {o.customerId ? (
                            <Link href={`/dashboard/customers/${o.customerId}`} className="ord-link">
                              {o.customerName}
                            </Link>
                          ) : (
                            <span style={{ fontWeight: 600 }}>{o.customerName}</span>
                          )}
                          {(o.customerPhone || o.customerEmail) && (
                            <div className="ord-sub">
                              {o.customerPhone ? (
                                <a href={`tel:${o.customerPhone}`} style={{ color: "inherit", textDecoration: "none" }}>
                                  {o.customerPhone}
                                </a>
                              ) : (
                                o.customerEmail
                              )}
                            </div>
                          )}
                        </td>
                        <td>
                          {o.invoiceId && o.invoiceNumber ? (
                            <Link href={`/dashboard/invoices/${o.invoiceId}`} className="ord-link g-mono" style={{ fontSize: 12.5 }}>
                              {o.invoiceNumber}
                            </Link>
                          ) : (
                            <span className="ord-sub">—</span>
                          )}
                          <div className="ord-sub">
                            {methodLbl ?? "Unspecified"}
                            {o.submittedPaymentRef ? ` · ${o.submittedPaymentRef}` : ""}
                          </div>
                        </td>
                        <td style={{ textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                          <div>{formatCurrency(o.total, rowCurrency)}</div>
                          {o.balance > 0 && o.received > 0 && (
                            <div className="ord-sub">Due {formatCurrency(o.balance, rowCurrency)}</div>
                          )}
                        </td>
                        <td>
                          <span className={`g-badge ${payBadge[1]}`}>
                            {o.paymentVerificationStatus === "pending_verification" ? "Verify" : payBadge[0]}
                          </span>
                        </td>
                        <td>
                          <span className={`g-badge ${ordBadge[1]}`}>{ordBadge[0]}</span>
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <Link
                            href={`/dashboard/store/orders/${o.id}`}
                            className="ord-open-link"
                            aria-label={`Open order ${o.orderNumber}`}
                          >
                            <ArrowUpRight size={14} />
                          </Link>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>

          <div className="ord-pager">
            <span>
              {filtered.length === 0
                ? "0 orders"
                : `Showing ${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filtered.length)} of ${filtered.length}`}
            </span>
            {totalPages > 1 && (
              <div className="ord-pager-btns">
                <button
                  type="button"
                  className="ord-pag-btn"
                  disabled={safePage <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  aria-label="Previous page"
                >
                  <ChevronLeft size={14} /> Prev
                </button>
                <span>{safePage} / {totalPages}</span>
                <button
                  type="button"
                  className="ord-pag-btn"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  aria-label="Next page"
                >
                  Next <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>
        </section>
      </div>

      {showNew && <QuickOrderModal onSave={() => { setShowNew(false); refresh() }} onClose={() => setShowNew(false)} />}
    </main>
  )
}
