"use client"

import { useState } from "react"
import {
  X, ShoppingCart, Minus, Plus, Trash2, CheckCircle, AlertCircle,
  ChevronRight, ArrowLeft, User, MapPin, Smartphone, Building2, Car,
} from "lucide-react"
import { useCart } from "@/lib/cart-context"

type Step = "cart" | "checkout" | "pay" | "done"
type PayMethod = "mpesa" | "tigo" | "airtel" | "bank" | "cod"

const PAY_METHODS: Array<{
  id: PayMethod; name: string; icon: React.ReactNode; color: string; desc: string; needsRef: boolean
}> = [
  { id: "mpesa",  name: "M-Pesa",           icon: <Smartphone size={16} />, color: "#4CAF50", desc: "Vodacom M-Pesa",     needsRef: true  },
  { id: "tigo",   name: "Tigo Pesa",        icon: <Smartphone size={16} />, color: "#1565C0", desc: "Tigo Pesa",         needsRef: true  },
  { id: "airtel", name: "Airtel Money",     icon: <Smartphone size={16} />, color: "#E53935", desc: "Airtel Money",      needsRef: true  },
  { id: "bank",   name: "Bank Transfer",    icon: <Building2  size={16} />, color: "#e08a00", desc: "Direct bank wire",  needsRef: true  },
  { id: "cod",    name: "Cash on Delivery", icon: <Car        size={16} />, color: "#f6b727", desc: "Pay on arrival",    needsRef: false },
]

const PAY_DETAILS: Record<PayMethod, { title: string; steps: string[]; refLabel: string }> = {
  mpesa: {
    title: "Pay via M-Pesa",
    steps: [
      "Go to M-Pesa on your Vodacom phone",
      "Select Lipa na M-Pesa → Send Money",
      "Enter number: +255 765 000 000",
      "Enter amount: {TOTAL}",
      "Enter your M-Pesa PIN and confirm",
      "Copy the M-Pesa confirmation code (e.g. QK75ABCD)",
    ],
    refLabel: "M-Pesa Confirmation Code",
  },
  tigo: {
    title: "Pay via Tigo Pesa",
    steps: [
      "Dial *150*01# on your Tigo line",
      "Select Send Money",
      "Enter number: +255 712 000 000",
      "Enter amount: {TOTAL}",
      "Enter PIN and confirm",
      "Copy the Tigo Pesa reference number",
    ],
    refLabel: "Tigo Pesa Reference Number",
  },
  airtel: {
    title: "Pay via Airtel Money",
    steps: [
      "Dial *150*60# on your Airtel line",
      "Select Send Money",
      "Enter number: +255 688 000 000",
      "Enter amount: {TOTAL}",
      "Confirm and enter PIN",
      "Copy the Airtel Money transaction ID",
    ],
    refLabel: "Airtel Money Transaction ID",
  },
  bank: {
    title: "Bank Transfer (NMB)",
    steps: [
      "Log in to your mobile banking or visit any NMB branch",
      "Account Name: Gereji Intelligence Ltd",
      "Account Number: 12345678901",
      "Bank: NMB Tanzania — Branch: DSM Main",
      "Amount: {TOTAL}",
      "Use your name + order number as reference",
    ],
    refLabel: "Bank Transfer Reference / Receipt Number",
  },
  cod: {
    title: "Cash on Delivery",
    steps: [
      "No payment required now",
      "Your order will be prepared and dispatched",
      "Pay {TOTAL} to the delivery person on arrival",
      "Have the exact amount ready if possible",
    ],
    refLabel: "",
  },
}

export function CartDrawer({ currency, buyerName }: { currency: string; buyerName: string }) {
  const { cart, remove, updateQty, clear, count, total } = useCart()
  const [open, setOpen]       = useState(false)
  const [step, setStep]       = useState<Step>("cart")
  const [orderNum, setOrderNum] = useState("")
  const [payMethod, setPayMethod] = useState<PayMethod>("mpesa")
  const [payRef, setPayRef]   = useState("")
  const [busy, setBusy]       = useState(false)
  const [error, setError]     = useState("")
  const [form, setForm]       = useState({ name: buyerName, phone: "", address: "", notes: "" })

  const fmt = (n: number) =>
    new Intl.NumberFormat("en-TZ", { style: "currency", currency: currency || "TZS", maximumFractionDigits: 0 }).format(n)

  function openCart()  { setOpen(true); setStep("cart"); setError("") }
  function closeDrawer() { setOpen(false); setStep("cart") }

  const selectedPay = PAY_METHODS.find(p => p.id === payMethod)!
  const payInfo = PAY_DETAILS[payMethod]

  async function placeOrder() {
    setBusy(true); setError("")
    try {
      const res = await fetch("/api/ec/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: form.name.trim() || buyerName,
          customerPhone: form.phone.trim() || null,
          shippingAddress: form.address.trim() ? { address: form.address.trim() } : null,
          notes: [
            form.notes.trim() || null,
            payRef.trim() ? `Payment ref: ${payRef.trim()}` : null,
          ].filter(Boolean).join(" | ") || null,
          paymentMethod: payMethod,
          source: "gms_marketplace",
          items: cart.map(c => ({
            productId: c.id, productName: c.name,
            productSku: c.sku, price: c.price, quantity: c.qty,
          })),
        }),
      })
      if (res.ok) {
        const { order } = await res.json()
        setOrderNum(order.orderNumber)
        setStep("done")
        clear()
        setPayRef("")
      } else {
        const data = await res.json().catch(() => ({}))
        setError(data.error ?? "Failed to place order. Please try again.")
      }
    } catch {
      setError("Network error. Please check your connection and try again.")
    } finally {
      setBusy(false)
    }
  }

  const stepIdx = { cart: 0, checkout: 1, pay: 2, done: 3 }

  return (
    <>
      {/* Floating cart button */}
      <button type="button" className="mkt2-cart-fab" onClick={openCart} aria-label="Open cart">
        <ShoppingCart size={20} />
        {count > 0 && <span className="mkt2-cart-fab-count">{count}</span>}
        {count > 0 && <span className="mkt2-cart-fab-total">{fmt(total)}</span>}
        <ChevronRight size={15} />
      </button>

      {open && (
        <div className="mkt2-overlay" onClick={e => { if (e.target === e.currentTarget) closeDrawer() }}>
          <div className="mkt2-drawer">

            {/* Header */}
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
                {step === "pay"      && "Complete Payment"}
                {step === "done"     && "Order Confirmed!"}
              </span>
              <button type="button" className="mkt2-drawer-close" onClick={closeDrawer} aria-label="Close drawer">
                <X size={18} />
              </button>
            </div>

            {/* Step indicator */}
            {step !== "done" && (
              <div className="mkt2-steps">
                {[{ key: "cart", label: "Cart" }, { key: "checkout", label: "Details" }, { key: "pay", label: "Payment" }].map((s, i) => (
                  <div key={s.key} className={[
                    "mkt2-step",
                    step === s.key ? "active" : "",
                    stepIdx[step] > i ? "done" : "",
                  ].filter(Boolean).join(" ")}>
                    <div className="mkt2-step-circle">
                      {stepIdx[step] > i ? <CheckCircle size={12} /> : <span>{i + 1}</span>}
                    </div>
                    <span className="mkt2-step-label">{s.label}</span>
                  </div>
                ))}
              </div>
            )}

            {/* ── STEP: Cart ─────────────────────────────────── */}
            {step === "cart" && (
              cart.length === 0 ? (
                <div className="mkt2-cart-empty">
                  <ShoppingCart size={52} className="mkt2-cart-empty-icon" />
                  <div style={{ fontWeight: 600, fontSize: 15 }}>Your cart is empty</div>
                  <p>Browse the marketplace and add parts to get started</p>
                </div>
              ) : (
                <>
                  <div className="mkt2-cart-items">
                    {cart.map(item => (
                      <div key={item.id} className="mkt2-cart-item">
                        <div className="mkt2-ci-img">
                          {item.thumbnail
                            ? <img src={item.thumbnail} alt={item.name} onError={e => { (e.target as HTMLImageElement).style.display = "none" }} />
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

            {/* ── STEP: Checkout (delivery + payment method) ─── */}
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
                      onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="Your name" />
                  </div>
                  <div className="g-form-group">
                    <label className="g-label" htmlFor="co-phone">Phone Number *</label>
                    <input id="co-phone" className="g-input" value={form.phone}
                      onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} placeholder="+255 7XX XXX XXX" />
                  </div>
                  <div className="g-form-group">
                    <label className="g-label" htmlFor="co-address"><MapPin size={11} style={{ display: "inline", verticalAlign: "middle" }} /> Delivery Address</label>
                    <input id="co-address" className="g-input" value={form.address}
                      onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder="Street, area, city" />
                  </div>
                  <div className="g-form-group">
                    <label className="g-label" htmlFor="co-notes">Notes (optional)</label>
                    <textarea id="co-notes" className="g-textarea" rows={2} value={form.notes}
                      onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                      placeholder="Landmark, special instructions…" />
                  </div>

                  <div className="mkt2-co-section-title" style={{ marginTop: 10 }}>Payment Method</div>
                  <div className="mkt2-pay-grid">
                    {PAY_METHODS.map(pm => (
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
                  <button type="button" className="g-btn g-btn-primary"
                    style={{ flex: 1, justifyContent: "center" }}
                    disabled={!form.name.trim() || !form.phone.trim() || busy}
                    onClick={() => {
                      if (selectedPay.needsRef) setStep("pay")
                      else placeOrder()
                    }}>
                    {busy ? "Placing…" : selectedPay.needsRef ? "Continue to Payment →" : "Place Order"}
                  </button>
                </div>
              </div>
            )}

            {/* ── STEP: Payment instructions + reference ──────── */}
            {step === "pay" && (
              <div className="mkt2-checkout">
                <div className="mkt2-payment-box" style={{ "--pay-color": selectedPay.color } as React.CSSProperties}>
                  <div className="mkt2-payment-header">
                    <span className="mkt2-payment-icon" style={{ color: selectedPay.color }}>{selectedPay.icon}</span>
                    <div>
                      <div className="mkt2-payment-title">{payInfo.title}</div>
                      <div className="mkt2-payment-amount">Amount: <strong>{fmt(total)}</strong></div>
                    </div>
                  </div>
                  <ol className="mkt2-payment-steps">
                    {payInfo.steps.map((line, i) => (
                      <li key={i}>{line.replace("{TOTAL}", fmt(total))}</li>
                    ))}
                  </ol>
                </div>
                <div className="mkt2-co-form">
                  {payMethod !== "cod" && (
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="co-payref">{payInfo.refLabel} *</label>
                      <input id="co-payref" className="g-input" value={payRef}
                        onChange={e => setPayRef(e.target.value)}
                        placeholder="e.g. QK75ABCD123" autoFocus />
                      <div className="g-hint">Enter the confirmation code you received after payment</div>
                    </div>
                  )}
                  <div className="mkt2-co-notice">
                    <AlertCircle size={13} />
                    {payMethod === "cod"
                      ? "Your order will be confirmed immediately. Pay on delivery."
                      : "The supplier will verify your payment before processing your order."}
                  </div>
                  {error && <div className="mkt2-error"><AlertCircle size={13} /> {error}</div>}
                </div>
                <div className="mkt2-co-btns">
                  <button type="button" className="g-btn g-btn-primary"
                    style={{ flex: 1, justifyContent: "center" }}
                    disabled={(payMethod !== "cod" && !payRef.trim()) || busy}
                    onClick={placeOrder}>
                    {busy ? "Confirming…" : "Confirm Order →"}
                  </button>
                </div>
              </div>
            )}

            {/* ── STEP: Done ─────────────────────────────────── */}
            {step === "done" && (
              <div className="mkt2-done">
                <div className="mkt2-done-checkmark">
                  <CheckCircle size={52} />
                </div>
                <div className="mkt2-done-title">Order Placed!</div>
                <div className="mkt2-done-num">{orderNum}</div>
                <p className="mkt2-done-sub">
                  {payMethod === "cod"
                    ? "Your order is confirmed. The supplier will contact you to arrange delivery. Pay on arrival."
                    : "Payment reference recorded. The supplier will verify payment and confirm your order shortly."}
                </p>
                <div className="mkt2-done-meta">
                  <div className="mkt2-done-meta-row"><span>Payment via</span><strong>{selectedPay.name}</strong></div>
                  {payRef && <div className="mkt2-done-meta-row"><span>Reference</span><strong>{payRef}</strong></div>}
                  <div className="mkt2-done-meta-row"><span>Delivery to</span><strong>{form.phone || "—"}</strong></div>
                </div>
                <button type="button" className="g-btn g-btn-primary mkt2-done-btn" onClick={closeDrawer}>
                  Done
                </button>
              </div>
            )}

          </div>
        </div>
      )}
    </>
  )
}
