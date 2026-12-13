"use client"

import { useEffect, useRef, useState } from "react"
import {
  X, ShoppingCart, Minus, Plus, Trash2, CheckCircle, AlertCircle,
  ChevronRight, ArrowLeft, User, MapPin, Smartphone, Building2, Car, ShieldCheck,
} from "lucide-react"
import { useCart } from "@/lib/cart-context"

type Step = "cart" | "checkout" | "pay" | "done"
type PayMethod = "mpesa" | "tigopesa" | "airtel" | "bank" | "cash"

interface VerifiedDestination {
  id: string
  method: PayMethod
  provider_name: string
  account_name: string
  account_number: string
  branch_or_instructions?: string | null
  is_verified: boolean
}

interface ReceiptSnapshot {
  orderNumber: string
  invoiceNumber: string | null
  total: number
  payMethodName: string
  submittedRef: string | null
  verificationStatus: string
  phone: string
  itemCount: number
  replayed: boolean
}

const PAY_METHODS: Array<{
  id: PayMethod; name: string; icon: React.ReactNode; color: string; desc: string; needsRef: boolean
}> = [
  { id: "mpesa",    name: "M-Pesa",           icon: <Smartphone size={16} />, color: "#ff9900", desc: "Mobile money",     needsRef: true  },
  { id: "tigopesa", name: "Tigo Pesa",        icon: <Smartphone size={16} />, color: "#d97f00", desc: "Mobile money",     needsRef: true  },
  { id: "airtel",   name: "Airtel Money",     icon: <Smartphone size={16} />, color: "#b86b00", desc: "Mobile money",     needsRef: true  },
  { id: "bank",     name: "Bank Transfer",    icon: <Building2  size={16} />, color: "#8a5200", desc: "Direct bank wire", needsRef: true  },
  { id: "cash",     name: "Cash on Delivery", icon: <Car        size={16} />, color: "#696b61", desc: "Pay on arrival",   needsRef: false },
]

export function CartDrawer({ currency, buyerName }: { currency: string; buyerName: string }) {
  const { cart, remove, updateQty, clear, count, total } = useCart()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<Step>("cart")
  const [payMethod, setPayMethod] = useState<PayMethod>("mpesa")
  const [payRef, setPayRef] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [form, setForm] = useState({ name: buyerName, phone: "", address: "", notes: "" })
  const [destinations, setDestinations] = useState<VerifiedDestination[]>([])
  const [destLoaded, setDestLoaded] = useState(false)
  const [receipt, setReceipt] = useState<ReceiptSnapshot | null>(null)

  // One idempotency requestKey per logical checkout so retries after a lost response never duplicate orders
  const checkoutKeyRef = useRef<string | null>(null)

  useEffect(() => {
    if (!open || destLoaded) return
    fetch("/api/gereji-v2/industries/payment-destinations")
      .then((r) => (r.ok ? r.json() : { destinations: [] }))
      .then((d) => setDestinations(Array.isArray(d.destinations) ? d.destinations : []))
      .catch(() => setDestinations([]))
      .finally(() => setDestLoaded(true))
  }, [open, destLoaded])

  const fmt = (n: number) =>
    new Intl.NumberFormat("en-TZ", { style: "currency", currency: currency || "TZS", maximumFractionDigits: 0 }).format(n)

  function openCart() {
    setOpen(true)
    setStep("cart")
    setError("")
    if (!checkoutKeyRef.current) checkoutKeyRef.current = crypto.randomUUID()
  }

  function closeDrawer() {
    setOpen(false)
    setStep("cart")
    setError("")
  }

  const selectedPay = PAY_METHODS.find((p) => p.id === payMethod)!
  const activeDest = destinations.find((d) => d.method === payMethod && d.is_verified) ?? null
  const pendingUnverifiedDest = !activeDest ? destinations.find((d) => d.method === payMethod && !d.is_verified) ?? null : null

  async function placeOrder() {
    if (!checkoutKeyRef.current) checkoutKeyRef.current = crypto.randomUUID()
    setBusy(true)
    setError("")
    try {
      const res = await fetch("/api/ec/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestKey: checkoutKeyRef.current,
          customerName: form.name.trim() || buyerName,
          customerPhone: form.phone.trim() || null,
          shippingAddress: form.address.trim() ? { address: form.address.trim() } : null,
          notes: form.notes.trim() || null,
          paymentMethod: payMethod,
          submittedPaymentRef: payRef.trim() || null,
          paymentDestinationId: activeDest?.id ?? null,
          source: "gms_marketplace",
          items: cart.map((c) => ({
            productId: c.id,
            productName: c.name,
            productSku: c.sku,
            price: c.price,
            quantity: c.qty,
          })),
        }),
      })
      if (res.ok) {
        const { order } = await res.json()
        const orderNumber = order.orderNumber ?? order.order_number ?? order.id
        const invoiceNumber = order.invoiceNumber ?? order.invoice_number ?? null
        setReceipt({
          orderNumber,
          invoiceNumber,
          total: Number(order.total ?? total),
          payMethodName: selectedPay.name,
          submittedRef: payRef.trim() || order.submittedPaymentRef || order.submitted_payment_ref || null,
          verificationStatus: order.paymentVerificationStatus ?? order.payment_verification_status ?? (selectedPay.needsRef ? "unverified" : "not_required"),
          phone: form.phone.trim() || "—",
          itemCount: count,
          replayed: Boolean(order.replayed),
        })
        setStep("done")
        clear()
        setPayRef("")
        checkoutKeyRef.current = null
      } else {
        const data = await res.json().catch(() => ({}))
        setError(data.error ?? "Failed to place order. You can safely retry without duplicating the order.")
      }
    } catch {
      setError("Network error. Retry safely — your checkout key prevents duplicate orders.")
    } finally {
      setBusy(false)
    }
  }

  const stepIdx = { cart: 0, checkout: 1, pay: 2, done: 3 }

  return (
    <>
      <button type="button" className="mkt2-cart-fab" onClick={openCart} aria-label="Open cart">
        <ShoppingCart size={20} />
        {count > 0 && <span className="mkt2-cart-fab-count">{count}</span>}
        {count > 0 && <span className="mkt2-cart-fab-total">{fmt(total)}</span>}
        <ChevronRight size={15} />
      </button>

      {open && (
        <div className="mkt2-overlay" onClick={(e) => { if (e.target === e.currentTarget) closeDrawer() }}>
          <div className="mkt2-drawer">
            <div className="mkt2-drawer-head">
              {(step === "checkout" || step === "pay") && (
                <button type="button" className="mkt2-drawer-back"
                  onClick={() => setStep(step === "pay" ? "checkout" : "cart")} aria-label="Go back">
                  <ArrowLeft size={14} /> Back
                </button>
              )}
              <span className="mkt2-drawer-title">
                {step === "cart"     && <><ShoppingCart size={15} /> Cart {count > 0 ? `(${count})` : ""}</>}
                {step === "checkout" && "Delivery & Payment"}
                {step === "pay"      && "Verified Payment Destination"}
                {step === "done"     && (receipt?.verificationStatus === "unverified" ? "Order Recorded — Awaiting Payment Verification" : "Order Recorded")}
              </span>
              <button type="button" className="mkt2-drawer-close" onClick={closeDrawer} aria-label="Close drawer">
                <X size={18} />
              </button>
            </div>

            {step !== "done" && (
              <div className="mkt2-steps">
                {[{ key: "cart", label: "Cart" }, { key: "checkout", label: "Details" }, { key: "pay", label: "Payment" }].map((s, i) => (
                  <div key={s.key} className={["mkt2-step", step === s.key ? "active" : "", stepIdx[step] > i ? "done" : ""].filter(Boolean).join(" ")}>
                    <div className="mkt2-step-circle">{stepIdx[step] > i ? <CheckCircle size={12} /> : <span>{i + 1}</span>}</div>
                    <span className="mkt2-step-label">{s.label}</span>
                  </div>
                ))}
              </div>
            )}

            {step === "cart" && (
              cart.length === 0 ? (
                <div className="mkt2-cart-empty">
                  <ShoppingCart size={52} className="mkt2-cart-empty-icon" />
                  <div style={{ fontWeight: 600, fontSize: 15 }}>Your cart is empty</div>
                  <p>Browse the catalogue and add parts to get started</p>
                </div>
              ) : (
                <>
                  <div className="mkt2-cart-items">
                    {cart.map((item) => (
                      <div key={item.id} className="mkt2-cart-item">
                        <div className="mkt2-ci-img">
                          {item.thumbnail
                            ? <img src={item.thumbnail} alt={item.name} onError={(e) => { (e.target as HTMLImageElement).style.display = "none" }} />
                            : <ShoppingCart size={18} />}
                        </div>
                        <div className="mkt2-ci-info">
                          <div className="mkt2-ci-name">{item.name}</div>
                          {item.brand && <div className="mkt2-ci-brand">{item.brand}</div>}
                          <div className="mkt2-ci-price">{fmt(item.price)} × {item.qty} = <b>{fmt(item.price * item.qty)}</b></div>
                        </div>
                        <div className="mkt2-ci-actions">
                          <div className="mkt2-qty">
                            <button type="button" title="Decrease quantity" aria-label="Decrease qty" onClick={() => updateQty(item.id, item.qty - 1)}><Minus size={11} /></button>
                            <span>{item.qty}</span>
                            <button type="button" title="Increase quantity" aria-label="Increase qty" onClick={() => updateQty(item.id, item.qty + 1)}><Plus size={11} /></button>
                          </div>
                          <button type="button" className="mkt2-ci-del" aria-label="Remove item" onClick={() => remove(item.id)}><Trash2 size={13} /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mkt2-cart-foot">
                    <div className="mkt2-cart-total-row"><span>Total</span><strong>{fmt(total)}</strong></div>
                    <button type="button" className="g-btn g-btn-primary mkt2-checkout-btn" onClick={() => setStep("checkout")}>
                      Continue to Checkout →
                    </button>
                  </div>
                </>
              )
            )}

            {step === "checkout" && (
              <div className="mkt2-checkout">
                <div className="mkt2-co-summary">
                  <div className="mkt2-co-total">
                    <span>{count} item{count !== 1 ? "s" : ""}</span>
                    <strong>{fmt(total)}</strong>
                  </div>
                </div>
                <div className="mkt2-co-form">
                  <div className="mkt2-co-section-title"><User size={13} /> Delivery Information</div>
                  <div className="g-form-group">
                    <label className="g-label" htmlFor="co-name">Full Name *</label>
                    <input id="co-name" className="g-input" value={form.name}
                      onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Your name" />
                  </div>
                  <div className="g-form-group">
                    <label className="g-label" htmlFor="co-phone">Phone Number *</label>
                    <input id="co-phone" className="g-input" value={form.phone}
                      onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="+255 7XX XXX XXX" />
                  </div>
                  <div className="g-form-group">
                    <label className="g-label" htmlFor="co-address"><MapPin size={11} style={{ display: "inline", verticalAlign: "middle" }} /> Delivery Address</label>
                    <input id="co-address" className="g-input" value={form.address}
                      onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} placeholder="Street, area, city" />
                  </div>
                  <div className="g-form-group">
                    <label className="g-label" htmlFor="co-notes">Notes (optional)</label>
                    <textarea id="co-notes" className="g-textarea" rows={2} value={form.notes}
                      onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Landmark, special instructions…" />
                  </div>

                  <div className="mkt2-co-section-title" style={{ marginTop: 10 }}>Payment Method</div>
                  <div className="mkt2-pay-grid">
                    {PAY_METHODS.map((pm) => (
                      <button key={pm.id} type="button"
                        className={`mkt2-pay-card ${payMethod === pm.id ? "active" : ""}`}
                        style={{ "--pay-color": pm.color } as React.CSSProperties}
                        onClick={() => setPayMethod(pm.id)}>
                        <span className="mkt2-pay-icon" style={{ color: pm.color }}>{pm.icon}</span>
                        <span className="mkt2-pay-name">{pm.name}</span>
                        <span className="mkt2-pay-desc">{pm.desc}</span>
                        {payMethod === pm.id && <span className="mkt2-pay-tick"><CheckCircle size={12} /></span>}
                      </button>
                    ))}
                  </div>
                  {error && <div className="mkt2-error"><AlertCircle size={13} /> {error}</div>}
                </div>
                <div className="mkt2-co-btns">
                  <button type="button" className="g-btn g-btn-primary" style={{ flex: 1, justifyContent: "center" }}
                    disabled={!form.name.trim() || !form.phone.trim() || busy}
                    onClick={() => { if (selectedPay.needsRef) setStep("pay"); else placeOrder() }}>
                    {busy ? "Placing…" : selectedPay.needsRef ? "Continue to Payment →" : "Place Order"}
                  </button>
                </div>
              </div>
            )}

            {step === "pay" && (
              <div className="mkt2-checkout">
                <div className="mkt2-payment-box" style={{ "--pay-color": selectedPay.color } as React.CSSProperties}>
                  <div className="mkt2-payment-header">
                    <span className="mkt2-payment-icon" style={{ color: selectedPay.color }}>{selectedPay.icon}</span>
                    <div>
                      <div className="mkt2-payment-title">{selectedPay.name}</div>
                      <div className="mkt2-payment-amount">Amount: <strong>{fmt(total)}</strong></div>
                    </div>
                  </div>
                  {activeDest ? (
                    <div style={{ fontSize: 13, lineHeight: 1.55, marginTop: 8 }}>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 700, color: "#9a5800", marginBottom: 6 }}>
                        <ShieldCheck size={14} /> Verified Workspace Destination
                      </div>
                      <div><strong>Provider:</strong> {activeDest.provider_name}</div>
                      <div><strong>Account Name:</strong> {activeDest.account_name}</div>
                      <div><strong>Account / Number:</strong> <code>{activeDest.account_number}</code></div>
                      {activeDest.branch_or_instructions && <div><strong>Instructions:</strong> {activeDest.branch_or_instructions}</div>}
                    </div>
                  ) : (
                    <div className="mkt2-co-notice" style={{ marginTop: 8 }}>
                      <AlertCircle size={14} />
                      {pendingUnverifiedDest
                        ? `A ${selectedPay.name} destination (${pendingUnverifiedDest.provider_name}) exists but is pending Finance/Owner verification. Checkout requires a verified destination or Cash on Delivery.`
                        : `No verified ${selectedPay.name} destination is configured for this workspace yet. Configure verified payment destinations in Workspace Settings, or select Cash on Delivery.`}
                    </div>
                  )}
                </div>
                <div className="mkt2-co-form">
                  <div className="g-form-group">
                    <label className="g-label" htmlFor="co-payref">Submitted Payment Reference *</label>
                    <input id="co-payref" className="g-input" value={payRef}
                      onChange={(e) => setPayRef(e.target.value)} placeholder="e.g. QK75ABCD123" autoFocus />
                    <div className="g-hint">Recorded separately from verified payment until finance reconciles receipt in FinOps.</div>
                  </div>
                  {error && <div className="mkt2-error"><AlertCircle size={13} /> {error}</div>}
                </div>
                <div className="mkt2-co-btns">
                  <button type="button" className="g-btn g-btn-primary" style={{ flex: 1, justifyContent: "center" }}
                    disabled={!activeDest || !payRef.trim() || busy} onClick={placeOrder}>
                    {busy ? "Submitting…" : "Submit Order & Reference →"}
                  </button>
                </div>
              </div>
            )}

            {step === "done" && receipt && (
              <div className="mkt2-done">
                <div className="mkt2-done-checkmark"><CheckCircle size={52} /></div>
                <div className="mkt2-done-title">
                  {receipt.verificationStatus === "unverified" ? "Order Received (Pending Verification)" : "Order Recorded"}
                </div>
                <div className="mkt2-done-num">{receipt.orderNumber}</div>
                <p className="mkt2-done-sub">
                  {receipt.verificationStatus === "unverified"
                    ? "Your submitted payment reference has been recorded separately. Payment remains unverified until reconciled against FinOps."
                    : "Your order has been recorded and an invoice has been issued."}
                </p>
                <div className="mkt2-done-meta">
                  {receipt.invoiceNumber && <div className="mkt2-done-meta-row"><span>Invoice</span><strong>{receipt.invoiceNumber}</strong></div>}
                  <div className="mkt2-done-meta-row"><span>Total ({receipt.itemCount} item{receipt.itemCount !== 1 ? "s" : ""})</span><strong>{fmt(receipt.total)}</strong></div>
                  <div className="mkt2-done-meta-row"><span>Payment via</span><strong>{receipt.payMethodName}</strong></div>
                  {receipt.submittedRef && <div className="mkt2-done-meta-row"><span>Submitted Reference</span><strong>{receipt.submittedRef}</strong></div>}
                  <div className="mkt2-done-meta-row"><span>Verification</span><strong>{receipt.verificationStatus}</strong></div>
                  <div className="mkt2-done-meta-row"><span>Delivery Phone</span><strong>{receipt.phone}</strong></div>
                </div>
                <button type="button" className="g-btn g-btn-primary mkt2-done-btn" onClick={closeDrawer}>Done</button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}
