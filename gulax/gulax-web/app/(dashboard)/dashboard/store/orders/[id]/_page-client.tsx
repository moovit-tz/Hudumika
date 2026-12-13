"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { useParams, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { useCurrency } from "@/lib/currency-context"
import { can } from "@/lib/permissions"
import { ChevronLeft, User, Phone, Mail, Package, Check, ShieldCheck, RotateCcw, XCircle } from "lucide-react"

type OrderItem = { id: string; productName: string; productSku: string | null; price: number; quantity: number; total: number }
type OrderPayment = {
  id: string; amount: number; method: string | null; date: string; note: string | null
  reversesPaymentId: string | null; reversedAt: string | null; reversalReason: string | null; reversalJournalEntryId: string | null
}
type Order = {
  id: string; orderNumber: string; invoiceId: string; invoiceNumber: string | null
  status: string; paymentStatus: string; paymentMethod: string | null
  paymentVerificationStatus: string; submittedPaymentRef: string | null
  paymentVerifiedAt: string | null; paymentRejectedReason: string | null
  paymentReversedAt: string | null; paymentReversalReason: string | null
  customerName: string; customerEmail: string | null; customerPhone: string | null
  subtotal: number; discountAmount: number; taxAmount: number; shippingAmount: number
  total: number; received: number; balance: number
  notes: string | null; source: string; shippingAddress: string | null; createdAt: string; updatedAt: string
}

const ORDER_STATUSES = ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled"]
const PAY_STATUSES   = ["unpaid", "partial", "paid", "refunded", "reversed"]
const STATUS_CLASS: Record<string, string> = {
  pending: "ec-status ec-status-pending", confirmed: "ec-status ec-status-confirmed",
  processing: "ec-status ec-status-processing", shipped: "ec-status ec-status-shipped",
  delivered: "ec-status ec-status-delivered", cancelled: "ec-status ec-status-cancelled",
}
const PAY_CLASS: Record<string, string> = {
  unpaid: "ec-status ec-pay-unpaid", paid: "ec-status ec-pay-paid",
  partial: "ec-status ec-pay-partial", refunded: "ec-status ec-pay-refunded",
  reversed: "ec-status ec-pay-refunded",
}

export default function OrderDetailPage() {
  const { format } = useCurrency()
  const { id } = useParams<{ id: string }>()
  const { data: session } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role ?? ""
  const canReconcile = can(role, "manage:finance") || role === "owner" || role === "super_admin"
  const router = useRouter()
  const [order, setOrder]     = useState<Order | null>(null)
  const [items, setItems]     = useState<OrderItem[]>([])
  const [payments, setPayments] = useState<OrderPayment[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving]   = useState(false)
  const [reconcileBusy, setReconcileBusy] = useState(false)
  const [reconcileError, setReconcileError] = useState("")
  const [reconcileNotice, setReconcileNotice] = useState("")
  const [verifyRef, setVerifyRef] = useState("")
  const [verifyAmount, setVerifyAmount] = useState("")
  const [rejectReason, setRejectReason] = useState("")
  const [reversalTargetId, setReversalTargetId] = useState<string | null>(null)
  const [reversalReason, setReversalReason] = useState("")
  const verifyKey = useRef(crypto.randomUUID())
  const reverseKey = useRef(crypto.randomUUID())
  const [newStatus, setNewStatus]   = useState("")
  const [newPayStatus, setNewPayStatus] = useState("")

  const loadOrder = useCallback(async () => {
    const r = await fetch(`/api/ec/orders/${id}`)
    const d = await r.json()
    if (!d.order) { router.push("/dashboard/store/orders"); return }
    setOrder(d.order)
    setItems(d.items ?? [])
    setPayments(d.payments ?? [])
    setNewStatus(d.order.status)
    setNewPayStatus(d.order.paymentStatus)
    setVerifyRef(d.order.submittedPaymentRef ?? "")
    setVerifyAmount(d.order.balance > 0 ? String(d.order.balance) : "")
    setLoading(false)
  }, [id, router])

  useEffect(() => {
    loadOrder().catch(() => setLoading(false))
  }, [loadOrder])

  async function handleUpdate() {
    if (!order) return
    setSaving(true)
    await fetch(`/api/ec/orders/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: newStatus, paymentStatus: newPayStatus }),
    })
    setSaving(false)
    await loadOrder()
  }

  async function handleVerify() {
    if (!order) return
    setReconcileError(""); setReconcileNotice(""); setReconcileBusy(true)
    try {
      const amt = Number(verifyAmount)
      const res = await fetch(`/api/ec/orders/${id}/verify-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify",
          verifiedRef: verifyRef.trim() || undefined,
          ...(amt > 0 ? { recordPaymentAmount: amt } : {}),
          requestKey: verifyKey.current,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? "Verification failed")
      verifyKey.current = crypto.randomUUID()
      setReconcileNotice(amt > 0 ? "Payment verified and posted to FinOps ledger." : "Payment reference verified.")
      await loadOrder()
    } catch (e) {
      setReconcileError((e as Error).message)
    } finally {
      setReconcileBusy(false)
    }
  }

  async function handleReject() {
    if (!order) return
    if (rejectReason.trim().length < 3) {
      setReconcileError("Enter a rejection reason (at least 3 characters).")
      return
    }
    setReconcileError(""); setReconcileNotice(""); setReconcileBusy(true)
    try {
      const res = await fetch(`/api/ec/orders/${id}/verify-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reject", reason: rejectReason.trim() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? "Rejection failed")
      setRejectReason("")
      setReconcileNotice("Unverified payment submission rejected.")
      await loadOrder()
    } catch (e) {
      setReconcileError((e as Error).message)
    } finally {
      setReconcileBusy(false)
    }
  }

  async function handleReverse(paymentId?: string) {
    if (!order) return
    if (reversalReason.trim().length < 3) {
      setReconcileError("Enter a FinOps reversal reason (at least 3 characters).")
      return
    }
    setReconcileError(""); setReconcileNotice(""); setReconcileBusy(true)
    try {
      const res = await fetch(`/api/ec/orders/${id}/reverse-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(paymentId ? { paymentId } : {}),
          reason: reversalReason.trim(),
          requestKey: reverseKey.current,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? "Reversal failed")
      reverseKey.current = crypto.randomUUID()
      setReversalTargetId(null)
      setReversalReason("")
      setReconcileNotice(`Payment reversed cleanly on FinOps ledger (journal ${data.reversal?.reversal_journal_entry_id ?? "posted"}).`)
      await loadOrder()
    } catch (e) {
      setReconcileError((e as Error).message)
    } finally {
      setReconcileBusy(false)
    }
  }

  function fmt(d: string) {
    return new Date(d).toLocaleString("en-TZ", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
  }

  if (loading) return <><Header title="Order" /><main className="g-main"><div style={{ textAlign: "center", padding: 60, color: "var(--g-text-muted)" }}>Loading…</div></main></>
  if (!order) return null

  const initials = order.customerName.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2)

  return (
    <>
      <Header title={order.orderNumber} />
      <main className="g-main">
        <div className="g-page-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Link href="/dashboard/store/orders" className="g-btn g-btn-outline g-btn-sm"><ChevronLeft size={14} /> Orders</Link>
            <div>
              <div className="g-page-title">{order.orderNumber}</div>
              <div className="g-page-sub">Placed {fmt(order.createdAt)} · via {order.source}</div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <span className={STATUS_CLASS[order.status] ?? "ec-status ec-status-draft"}>{order.status}</span>
            <span className={PAY_CLASS[order.paymentStatus] ?? "ec-status ec-pay-unpaid"}>{order.paymentStatus}</span>
          </div>
        </div>

        <div className="ec-order-grid">
          {/* Left: order content */}
          <div>
            {/* Items */}
            <div className="ec-order-card">
              <div className="ec-order-card-title">Order Items</div>
              {items.length === 0 ? (
                <div style={{ textAlign: "center", padding: "20px 0", color: "var(--g-text-muted)", fontSize: 13 }}>
                  <Package size={28} style={{ opacity: 0.2, display: "block", margin: "0 auto 8px" }} />
                  No items added to this order yet
                </div>
              ) : (
                <>
                  <table className="ec-items-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th style={{ textAlign: "right" }}>Price</th>
                        <th style={{ textAlign: "right" }}>Qty</th>
                        <th style={{ textAlign: "right" }}>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map(item => (
                        <tr key={item.id}>
                          <td>
                            <div style={{ fontWeight: 600, fontSize: 13 }}>{item.productName}</div>
                            {item.productSku && <div style={{ fontSize: 11.5, color: "var(--g-text-muted)" }}>SKU: {item.productSku}</div>}
                          </td>
                          <td style={{ textAlign: "right" }}>{format(item.price)}</td>
                          <td style={{ textAlign: "right" }}>{item.quantity}</td>
                          <td style={{ textAlign: "right", fontWeight: 600 }}>{format(item.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="ec-totals" style={{ marginTop: 12 }}>
                    <div className="ec-total-row"><span style={{ color: "var(--g-text-muted)" }}>Subtotal</span><span>{format(order.subtotal)}</span></div>
                    {order.discountAmount > 0 && <div className="ec-total-row"><span style={{ color: "var(--st-green)" }}>Discount</span><span style={{ color: "var(--st-green)" }}>−{format(order.discountAmount)}</span></div>}
                    {order.taxAmount > 0 && <div className="ec-total-row"><span style={{ color: "var(--g-text-muted)" }}>Tax</span><span>{format(order.taxAmount)}</span></div>}
                    {order.shippingAmount > 0 && <div className="ec-total-row"><span style={{ color: "var(--g-text-muted)" }}>Shipping</span><span>{format(order.shippingAmount)}</span></div>}
                    <div className="ec-total-row ec-total-final"><span>Total</span><span>{format(order.total)}</span></div>
                  </div>
                </>
              )}
            </div>

            {/* Status timeline */}
            <div className="ec-order-card">
              <div className="ec-order-card-title">Order Timeline</div>
              <div className="ec-order-timeline">
                {ORDER_STATUSES.map((s, i) => {
                  const currentIdx = ORDER_STATUSES.indexOf(order.status)
                  const done = i <= currentIdx && order.status !== "cancelled"
                  const isCurrent = s === order.status
                  return (
                    <div key={s} className="ec-timeline-item">
                      <div className="ec-timeline-line">
                        <div className={`ec-timeline-dot${done ? " done" : ""}`} style={isCurrent ? { boxShadow: "0 0 0 3px rgba(9,113,254,0.2)" } : undefined} />
                        {i < ORDER_STATUSES.length - 1 && <div className="ec-timeline-connector" />}
                      </div>
                      <div className="ec-timeline-body">
                        <div className="ec-timeline-label" style={{ color: done ? "var(--g-text)" : "var(--g-text-muted)" }}>
                          {s.charAt(0).toUpperCase() + s.slice(1)}
                          {isCurrent && <Check size={12} style={{ marginLeft: 6, color: "var(--g-brand-text)", display: "inline" }} />}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {order.notes && (
              <div className="ec-order-card">
                <div className="ec-order-card-title">Notes</div>
                <p style={{ fontSize: 13.5, color: "var(--g-text)", margin: 0, lineHeight: 1.6 }}>{order.notes}</p>
              </div>
            )}
          </div>

          {/* Right: side panels */}
          <div>
            {/* Update status */}
            <div className="ec-order-card">
              <div className="ec-order-card-title">Update Status</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div className="g-form-group">
                  <label className="g-label">Order Status</label>
                  <select className="g-select" value={newStatus} onChange={e => setNewStatus(e.target.value)}>
                    {ORDER_STATUSES.map(s => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Payment Status</label>
                  <select className="g-select" value={newPayStatus} onChange={e => setNewPayStatus(e.target.value)}>
                    {PAY_STATUSES.map(s => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
                  </select>
                </div>
                <button type="button" className="g-btn g-btn-primary" onClick={handleUpdate} disabled={saving}>
                  {saving ? "Saving…" : "Update Order"}
                </button>
              </div>
            </div>

            {/* Customer info */}
            <div className="ec-order-card">
              <div className="ec-order-card-title">Customer</div>
              <div className="ec-cust-card">
                <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
                  <div className="ec-cust-av">{initials}</div>
                  <div className="ec-cust-name">{order.customerName}</div>
                </div>
                {order.customerPhone && (
                  <div className="ec-cust-detail">
                    <Phone size={13} style={{ color: "var(--g-text-muted)" }} />
                    <a href={`tel:${order.customerPhone}`} className="g-link">{order.customerPhone}</a>
                  </div>
                )}
                {order.customerEmail && (
                  <div className="ec-cust-detail">
                    <Mail size={13} style={{ color: "var(--g-text-muted)" }} />
                    <a href={`mailto:${order.customerEmail}`} className="g-link">{order.customerEmail}</a>
                  </div>
                )}
              </div>
            </div>

            {/* Payment info & FinOps reconciliation */}
            <div className="ec-order-card">
              <div className="ec-order-card-title">Payment &amp; Reconciliation</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                  <span style={{ color: "var(--g-text-muted)" }}>Method</span>
                  <span style={{ fontWeight: 600 }}>{order.paymentMethod ?? "—"}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                  <span style={{ color: "var(--g-text-muted)" }}>Invoice Status</span>
                  <span className={PAY_CLASS[order.paymentStatus] ?? "ec-status ec-pay-unpaid"}>{order.paymentStatus}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                  <span style={{ color: "var(--g-text-muted)" }}>Verification</span>
                  <span className="g-badge g-badge-gray">{order.paymentVerificationStatus}</span>
                </div>
                {order.submittedPaymentRef && (
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                    <span style={{ color: "var(--g-text-muted)" }}>Reference</span>
                    <span className="g-mono">{order.submittedPaymentRef}</span>
                  </div>
                )}
                {order.paymentRejectedReason && (
                  <div className="g-alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)", fontSize: 12 }}>
                    Rejected: {order.paymentRejectedReason}
                  </div>
                )}
                {order.paymentReversalReason && (
                  <div className="g-alert" style={{ background: "var(--st-yellow-bg)", color: "var(--st-yellow)", fontSize: 12 }}>
                    Reversed: {order.paymentReversalReason}
                  </div>
                )}
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                  <span style={{ color: "var(--g-text-muted)" }}>Received</span>
                  <span style={{ fontWeight: 600 }}>{format(order.received)}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                  <span style={{ color: "var(--g-text-muted)" }}>Balance</span>
                  <span style={{ fontWeight: 600 }}>{format(order.balance)}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, fontWeight: 800, borderTop: "1px solid var(--g-border)", paddingTop: 8 }}>
                  <span>Total</span>
                  <span>{format(order.total)}</span>
                </div>

                {payments.length > 0 && (
                  <div style={{ borderTop: "1px solid var(--g-border)", paddingTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "var(--g-text-muted)" }}>Ledger Postings</div>
                    {payments.map(p => {
                      const isRevRow = p.reversesPaymentId !== null || p.amount < 0
                      const isRevOrig = p.reversedAt !== null
                      return (
                        <div key={p.id} style={{ fontSize: 12, padding: "6px 8px", borderRadius: 6, background: "var(--g-hover)", display: "flex", flexDirection: "column", gap: 4 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                            <span style={{ fontWeight: 700, textDecoration: isRevOrig ? "line-through" : undefined }}>
                              {p.amount < 0 ? `−${format(Math.abs(p.amount))}` : format(p.amount)} · {p.method ?? "payment"}
                            </span>
                            {isRevRow ? (
                              <span className="g-badge g-badge-yellow">Reversal</span>
                            ) : isRevOrig ? (
                              <span className="g-badge g-badge-red">Reversed</span>
                            ) : (
                              <span className="g-badge g-badge-green">Posted</span>
                            )}
                          </div>
                          {p.note && <div style={{ color: "var(--g-text-muted)" }}>{p.note}</div>}
                          {!isRevRow && !isRevOrig && canReconcile && (
                            <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
                              {reversalTargetId === p.id ? (
                                <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 6 }}>
                                  <input
                                    className="g-input"
                                    placeholder="FinOps reversal reason…"
                                    value={reversalReason}
                                    onChange={e => setReversalReason(e.target.value)}
                                  />
                                  <div style={{ display: "flex", gap: 6 }}>
                                    <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={reconcileBusy} onClick={() => handleReverse(p.id)}>
                                      <RotateCcw size={12} /> Confirm Reversal
                                    </button>
                                    <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => { setReversalTargetId(null); setReversalReason("") }}>
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => { setReversalTargetId(p.id); setReconcileError("") }}>
                                  <RotateCcw size={12} /> Reverse (FinOps)
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                {reconcileError && (
                  <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)", fontSize: 12 }}>
                    {reconcileError}
                  </div>
                )}
                {reconcileNotice && (
                  <div className="g-alert" role="status" style={{ background: "var(--st-green-bg)", color: "var(--st-green)", fontSize: 12 }}>
                    {reconcileNotice}
                  </div>
                )}

                {canReconcile && order.paymentVerificationStatus !== "verified" && order.received <= 0 && order.status !== "cancelled" && (
                  <div style={{ borderTop: "1px solid var(--g-border)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "var(--g-text-muted)" }}>Reconciliation Actions</div>
                    <input className="g-input" placeholder="Verified payment ref" value={verifyRef} onChange={e => setVerifyRef(e.target.value)} />
                    <input className="g-input" inputMode="decimal" placeholder="Post FinOps payment amount (optional)" value={verifyAmount} onChange={e => setVerifyAmount(e.target.value)} />
                    <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={reconcileBusy} onClick={handleVerify}>
                      <ShieldCheck size={14} /> Verify Payment
                    </button>
                    <input className="g-input" placeholder="Rejection reason (unverified only)" value={rejectReason} onChange={e => setRejectReason(e.target.value)} />
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={reconcileBusy} onClick={handleReject}>
                      <XCircle size={14} /> Reject Unverified Submission
                    </button>
                  </div>
                )}
                {order.paymentVerificationStatus === "verified" && (
                  <p style={{ margin: 0, fontSize: 12, color: "var(--g-text-muted)" }}>
                    Verified payments are locked against ordinary rejection. Corrections must use FinOps Reversal above.
                  </p>
                )}
              </div>
            </div>

            {/* Shipping address */}
            {order.shippingAddress && (() => {
              try {
                const addr = JSON.parse(order.shippingAddress)
                return (
                  <div className="ec-order-card">
                    <div className="ec-order-card-title">Shipping Address</div>
                    <div style={{ fontSize: 13, color: "var(--g-text)", lineHeight: 1.7 }}>
                      {addr.street && <div>{addr.street}</div>}
                      {addr.city && <div>{addr.city}{addr.state ? `, ${addr.state}` : ""}</div>}
                      {addr.country && <div>{addr.country}</div>}
                    </div>
                  </div>
                )
              } catch { return null }
            })()}
          </div>
        </div>
      </main>
    </>
  )
}
