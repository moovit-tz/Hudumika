"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
  X, ShoppingCart, Minus, Plus, Trash2, CheckCircle, AlertCircle,
  ChevronRight, ArrowLeft, User, MapPin, Smartphone, Building2, Car, ShieldCheck,
} from "lucide-react"
import { useCart } from "@/lib/cart-context"
import type {
  StorePaymentOptions,
  OrderPaymentLinkResult,
  OrderPaymentStatusResult,
} from "@/lib/data/store"
import "./cart-drawer.css"

function LinkIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 17H7A5 5 0 0 1 7 7h2" /><path d="M15 7h2a5 5 0 1 1 0 10h-2" /><line x1="8" y1="12" x2="16" y2="12" />
    </svg>
  )
}
function ExternalIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  )
}
function CopyIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </svg>
  )
}
function CheckIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}
function RefreshIcon({ size = 13, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" />
    </svg>
  )
}
function CardIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="20" height="14" x="2" y="5" rx="2" /><line x1="2" y1="10" x2="22" y2="10" />
    </svg>
  )
}
function WalletIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" /><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
    </svg>
  )
}

type Step = "cart" | "checkout" | "pay" | "done"
type ManualPayMethod = "mpesa" | "tigopesa" | "airtel" | "bank"
type PayMethod = "hudupay" | "payment_link" | `gateway:${string}` | ManualPayMethod | "cash"

interface VerifiedDestination {
  id: string
  method: ManualPayMethod
  provider_name: string
  account_name: string
  account_number: string
  branch_or_instructions?: string | null
  is_verified: boolean
}

interface PayOptionCard {
  id: PayMethod
  name: string
  icon: React.ReactNode
  desc: string
  kind: "hudupay" | "gateway" | "invoice_link" | "manual" | "cod"
  gatewayId?: string
  hostedCheckout?: boolean
  sandbox?: boolean
}

interface ReceiptSnapshot {
  orderId: string
  orderNumber: string
  invoiceId: string | null
  invoiceNumber: string | null
  total: number
  payMethodName: string
  submittedRef: string | null
  verificationStatus: string
  phone: string
  itemCount: number
  replayed: boolean
  isOnlineLink: boolean
  paymentLink: string | null
  invoicePaymentLink: string | null
  checkoutUrl: string | null
  hudupayRequest: OrderPaymentLinkResult["hudupay_request"] | null
  hudupayMode: "live" | "simulated" | "off" | null
  linkWarning: string | null
  paid: boolean
}

const STATIC_METHODS: PayOptionCard[] = [
  { id: "mpesa",    name: "M-Pesa",           icon: <Smartphone size={16} />, desc: "Verified shop till",  kind: "manual" },
  { id: "tigopesa", name: "Tigo Pesa",        icon: <Smartphone size={16} />, desc: "Verified shop lipa",  kind: "manual" },
  { id: "airtel",   name: "Airtel Money",     icon: <Smartphone size={16} />, desc: "Verified shop code",  kind: "manual" },
  { id: "bank",     name: "Bank Transfer",    icon: <Building2  size={16} />, desc: "Direct bank wire",    kind: "manual" },
  { id: "cash",     name: "Cash on Delivery", icon: <Car        size={16} />, desc: "Pay on arrival",      kind: "cod"    },
]

function isLinkMethod(pm: PayMethod): boolean {
  return pm === "hudupay" || pm === "payment_link" || pm.startsWith("gateway:")
}

export function CartDrawer({ currency, buyerName, hideFab = false }: { currency: string; buyerName: string; hideFab?: boolean }) {
  const { cart, remove, updateQty, clear, count, total } = useCart()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<Step>("cart")
  const [payMethod, setPayMethod] = useState<PayMethod>("hudupay")
  const [payRef, setPayRef] = useState("")
  const [hpPhone, setHpPhone] = useState("")
  const [payerEmail, setPayerEmail] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [form, setForm] = useState({ name: buyerName, phone: "", address: "", notes: "" })
  const [destinations, setDestinations] = useState<VerifiedDestination[]>([])
  const [paymentOptions, setPaymentOptions] = useState<StorePaymentOptions | null>(null)
  const [destLoaded, setDestLoaded] = useState(false)
  const [receipt, setReceipt] = useState<ReceiptSnapshot | null>(null)
  const [copiedLink, setCopiedLink] = useState(false)
  const [checkingStatus, setCheckingStatus] = useState(false)
  const userPickedMethodRef = useRef(false)

  // One idempotency requestKey per logical checkout so retries after a lost response never duplicate orders
  const checkoutKeyRef = useRef<string | null>(null)

  useEffect(() => {
    if (!open || destLoaded) return
    Promise.all([
      fetch("/api/gulax-v2/industries/payment-destinations")
        .then((r) => (r.ok ? r.json() : { destinations: [] }))
        .catch(() => ({ destinations: [] })),
      fetch("/api/ec/payment-options")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ])
      .then(([destData, optsData]) => {
        setDestinations(Array.isArray(destData?.destinations) ? destData.destinations : [])
        if (optsData && typeof optsData === "object") {
          const opts = optsData as StorePaymentOptions
          setPaymentOptions(opts)
          if (!userPickedMethodRef.current) {
            if (opts.hudupay?.available) setPayMethod("hudupay")
            else if (opts.gateways?.length) setPayMethod(`gateway:${opts.gateways[0].id}`)
            else setPayMethod("payment_link")
          }
        }
      })
      .finally(() => setDestLoaded(true))
  }, [open, destLoaded])

  const methodOptions = useMemo<PayOptionCard[]>(() => {
    const dynamic: PayOptionCard[] = []
    if (!paymentOptions || paymentOptions.hudupay?.available) {
      dynamic.push({
        id: "hudupay",
        name: "HuduPay (Petti)",
        icon: <WalletIcon size={16} />,
        desc: paymentOptions?.hudupay?.mode === "live" ? "Instant prompt & link" : "Prompt & pay link",
        kind: "hudupay",
      })
    }
    const gws = paymentOptions?.gateways ?? []
    for (const gw of gws) {
      dynamic.push({
        id: `gateway:${gw.id}`,
        name: gw.name,
        icon: gw.category === "mobile" ? <Smartphone size={16} /> : gw.category === "bank" ? <Building2 size={16} /> : <CardIcon size={16} />,
        desc: gw.hosted_checkout ? "Online payment link" : "Hudumika pay link",
        kind: "gateway",
        gatewayId: gw.id,
        hostedCheckout: gw.hosted_checkout,
        sandbox: gw.sandbox,
      })
    }
    if (gws.length === 0) {
      dynamic.push({
        id: "payment_link",
        name: "Payment Link",
        icon: <LinkIcon size={16} />,
        desc: "Hudumika online link",
        kind: "invoice_link",
      })
    }
    return [...dynamic, ...STATIC_METHODS]
  }, [paymentOptions])

  const selectedPay = methodOptions.find((p) => p.id === payMethod) ?? methodOptions[0]
  const activeDest = selectedPay.kind === "manual"
    ? destinations.find((d) => d.method === selectedPay.id && d.is_verified) ?? null
    : null
  const pendingUnverifiedDest = selectedPay.kind === "manual" && !activeDest
    ? destinations.find((d) => d.method === selectedPay.id && !d.is_verified) ?? null
    : null

  const fmt = (n: number) =>
    new Intl.NumberFormat("en-TZ", { style: "currency", currency: currency || "TZS", maximumFractionDigits: 0 }).format(n)

  function openCart() {
    setOpen(true)
    setStep("cart")
    setError("")
    if (!checkoutKeyRef.current) checkoutKeyRef.current = crypto.randomUUID()
  }

  useEffect(() => {
    const handler = () => {
      setOpen(true)
      setStep("cart")
      setError("")
      if (!checkoutKeyRef.current) checkoutKeyRef.current = crypto.randomUUID()
    }
    window.addEventListener("gulax:open-cart", handler)
    return () => window.removeEventListener("gulax:open-cart", handler)
  }, [])

  function closeDrawer() {
    setOpen(false)
    setStep("cart")
    setError("")
    setCopiedLink(false)
  }

  const refreshPaymentStatus = useCallback(async (orderId: string) => {
    setCheckingStatus(true)
    try {
      const r = await fetch(`/api/ec/orders/${encodeURIComponent(orderId)}/payment-status`)
      if (!r.ok) return null
      const data = (await r.json()) as OrderPaymentStatusResult
      setReceipt((prev) => {
        if (!prev || prev.orderId !== orderId) return prev
        const latestHp = data.hudupay?.requests?.[0] ?? prev.hudupayRequest
        const paidNow = Boolean(data.paid) || latestHp?.status === "SUCCESS"
        return {
          ...prev,
          verificationStatus: data.payment_verification_status || prev.verificationStatus,
          hudupayRequest: latestHp ?? null,
          hudupayMode: data.hudupay?.mode ?? prev.hudupayMode,
          paid: paidNow,
          paymentLink: prev.paymentLink || data.payment_link,
        }
      })
      return data
    } catch {
      return null
    } finally {
      setCheckingStatus(false)
    }
  }, [])

  useEffect(() => {
    if (step !== "done" || !receipt || receipt.paid) return
    if (receipt.hudupayRequest?.status !== "PENDING") return
    let live = true
    const started = Date.now()
    let timer: ReturnType<typeof setTimeout> | null = null
    const tick = async () => {
      if (!live) return
      const res = await refreshPaymentStatus(receipt.orderId)
      if (!live) return
      const nextStatus = res?.hudupay?.requests?.[0]?.status
      if (res?.paid || (nextStatus && nextStatus !== "PENDING")) return
      if (Date.now() - started < 180_000) timer = setTimeout(tick, 3000)
    }
    timer = setTimeout(tick, 3000)
    return () => {
      live = false
      if (timer) clearTimeout(timer)
    }
  }, [step, receipt, refreshPaymentStatus])

  async function placeOrder() {
    if (!checkoutKeyRef.current) checkoutKeyRef.current = crypto.randomUUID()
    setBusy(true)
    setError("")
    const effectivePhone = (selectedPay.kind === "hudupay" && hpPhone.trim() ? hpPhone : form.phone).trim()
    try {
      const res = await fetch("/api/ec/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestKey: checkoutKeyRef.current,
          customerName: form.name.trim() || buyerName,
          customerPhone: effectivePhone || null,
          customerEmail: payerEmail.trim() || null,
          shippingAddress: form.address.trim() ? { address: form.address.trim() } : null,
          notes: form.notes.trim() || null,
          paymentMethod: selectedPay.id,
          submittedPaymentRef: selectedPay.kind === "manual" ? (payRef.trim() || null) : null,
          paymentDestinationId: selectedPay.kind === "manual" ? (activeDest?.id ?? null) : null,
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
        const orderId = String(order.id)
        const orderNumber = order.orderNumber ?? order.order_number ?? orderId
        const invoiceNumber = order.invoiceNumber ?? order.invoice_number ?? null
        let linkRes: OrderPaymentLinkResult | null = null
        let linkWarning: string | null = null

        if (isLinkMethod(selectedPay.id) && orderId) {
          try {
            const channel = selectedPay.kind === "hudupay"
              ? "hudupay"
              : selectedPay.kind === "gateway"
                ? "gateway"
                : "invoice_link"
            const lr = await fetch(`/api/ec/orders/${encodeURIComponent(orderId)}/payment-link`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                channel,
                gatewayId: selectedPay.gatewayId,
                phone: effectivePhone || undefined,
                customerEmail: payerEmail.trim() || undefined,
                customerName: form.name.trim() || buyerName,
              }),
            })
            const ld = await lr.json().catch(() => ({}))
            if (lr.ok) {
              linkRes = ld as OrderPaymentLinkResult
              linkWarning = linkRes.warning ?? null
            } else {
              linkWarning = ld.error || ld.message || "Could not create gateway link; use the invoice payment link below."
            }
          } catch (err) {
            linkWarning = err instanceof Error ? err.message : "Could not create payment link; use the invoice payment link below."
          }
        }

        const fallbackLink = order.payment_link ?? null
        setReceipt({
          orderId,
          orderNumber,
          invoiceId: order.invoice_id ?? null,
          invoiceNumber,
          total: Number(order.total ?? total),
          payMethodName: linkRes?.gateway_name ? `${linkRes.gateway_name} (Payment Link)` : selectedPay.name,
          submittedRef: selectedPay.kind === "manual" ? (payRef.trim() || order.submittedPaymentRef || order.submitted_payment_ref || null) : null,
          verificationStatus: order.paymentVerificationStatus ?? order.payment_verification_status ?? (selectedPay.kind === "cod" ? "not_required" : "unverified"),
          phone: effectivePhone || "—",
          itemCount: count,
          replayed: Boolean(order.replayed),
          isOnlineLink: isLinkMethod(selectedPay.id),
          paymentLink: linkRes?.payment_link ?? fallbackLink,
          invoicePaymentLink: linkRes?.invoice_payment_link ?? fallbackLink,
          checkoutUrl: linkRes?.checkout_url ?? null,
          hudupayRequest: linkRes?.hudupay_request ?? null,
          hudupayMode: linkRes?.mode ?? paymentOptions?.hudupay?.mode ?? null,
          linkWarning,
          paid: linkRes?.hudupay_request?.status === "SUCCESS",
        })
        setStep("done")
        clear()
        setPayRef("")
        checkoutKeyRef.current = null
      } else {
        const data = await res.json().catch(() => ({}))
        setError(data.error ?? data.message ?? "Failed to place order. You can safely retry without duplicating the order.")
      }
    } catch {
      setError("Network error. Retry safely — your checkout key prevents duplicate orders.")
    } finally {
      setBusy(false)
    }
  }

  async function copyPaymentLink() {
    if (!receipt?.paymentLink || typeof navigator === "undefined" || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(receipt.paymentLink)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 2000)
    } catch {
      // Ignore clipboard error
    }
  }

  const submitDisabled =
    busy ||
    (selectedPay.kind === "manual" && (!activeDest || !payRef.trim()))

  const stepIdx = { cart: 0, checkout: 1, pay: 2, done: 3 }

  return (
    <>
      {!hideFab && (
        <button type="button" className="mkt2-cart-fab" onClick={openCart} aria-label="Open cart">
          <ShoppingCart size={20} />
          {count > 0 && <span className="mkt2-cart-fab-count">{count}</span>}
          {count > 0 && <span className="mkt2-cart-fab-total">{fmt(total)}</span>}
          <ChevronRight size={15} />
        </button>
      )}

      {open && typeof document !== "undefined" && createPortal(
        <div className="mkt2-overlay" style={{ zIndex: 1200 }} onClick={(e) => { if (e.target === e.currentTarget) closeDrawer() }}>
          <div className="mkt2-drawer mcd" style={{ background: "var(--sk-surface, var(--g-card-bg, var(--g-white)))" }}>
            <div className="mkt2-drawer-head mcd-head">
              {(step === "checkout" || step === "pay") ? (
                <button type="button" className="mcd-icon-btn"
                  onClick={() => { setError(""); setStep(step === "pay" ? "checkout" : "cart") }} aria-label="Go back">
                  <ArrowLeft size={16} />
                </button>
              ) : <span className="mcd-icon-spacer" aria-hidden="true" />}
              <span className="mkt2-drawer-title mcd-title">
                {step === "cart"     && <><ShoppingCart size={15} /> Cart {count > 0 ? `(${count})` : ""}</>}
                {step === "checkout" && "Delivery details"}
                {step === "pay"      && "Payment"}
                {step === "done"     && (receipt?.paid ? "Order paid" : receipt?.isOnlineLink ? "Payment link ready" : receipt?.verificationStatus === "unverified" ? "Order received" : "Order recorded")}
              </span>
              <button type="button" className="mcd-icon-btn" onClick={closeDrawer} aria-label="Close drawer">
                <X size={16} />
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
              <div className="mkt2-checkout mcd-step">
                <div className="mcd-summary">
                  <span>{count} item{count !== 1 ? "s" : ""}</span>
                  <strong>{fmt(total)}</strong>
                </div>
                <div className="mcd-form">
                  <div className="mcd-sec"><User size={13} /> Who it&apos;s for</div>
                  <div className="mcd-row">
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="co-name">Full name</label>
                      <input id="co-name" className="g-input" value={form.name} autoComplete="name"
                        onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Your name" />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label" htmlFor="co-phone">Phone</label>
                      <input id="co-phone" className="g-input" value={form.phone} type="tel" autoComplete="tel"
                        onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="+255 7XX XXX XXX" />
                    </div>
                  </div>
                  <div className="mcd-sec"><MapPin size={13} /> Where to deliver</div>
                  <div className="g-form-group">
                    <label className="g-label" htmlFor="co-address">Delivery address</label>
                    <input id="co-address" className="g-input" value={form.address} autoComplete="street-address"
                      onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} placeholder="Street, area, city (leave blank to collect)" />
                  </div>
                  <div className="g-form-group">
                    <label className="g-label" htmlFor="co-notes">Notes (optional)</label>
                    <input id="co-notes" className="g-input" value={form.notes}
                      onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Landmark, gate, best time to call" />
                  </div>
                  {error && <div className="mkt2-error"><AlertCircle size={13} /> {error}</div>}
                </div>
                <div className="mkt2-co-btns mcd-foot">
                  <button type="button" className="g-btn g-btn-primary mcd-go"
                    disabled={!form.name.trim() || !form.phone.trim()}
                    onClick={() => {
                      setError("")
                      if (!hpPhone.trim() && form.phone.trim()) setHpPhone(form.phone.trim())
                      setStep("pay")
                    }}>
                    Continue to payment <ChevronRight size={15} />
                  </button>
                  {(!form.name.trim() || !form.phone.trim()) && <span className="mcd-hint">Add a name and phone to continue.</span>}
                </div>
              </div>
            )}

            {step === "pay" && (
              <div className="mkt2-checkout mcd-step">
                <div className="mcd-summary">
                  <span>Pay {fmt(total)}</span>
                  <strong>{form.name.trim() || buyerName}</strong>
                </div>
                <div className="mcd-form mcd-pay-form">
                  <div className="mcd-sec">How you&apos;ll pay</div>
                  <div className="mcd-methods" role="radiogroup" aria-label="Payment method">
                    {methodOptions.map((pm) => (
                      <button key={pm.id} type="button" role="radio" aria-checked={selectedPay.id === pm.id}
                        className={`mcd-method${selectedPay.id === pm.id ? " is-on" : ""}`}
                        onClick={() => { userPickedMethodRef.current = true; setPayMethod(pm.id); setError("") }}>
                        <span className="mcd-method-ic">{pm.icon}</span>
                        <span className="mcd-method-txt"><strong>{pm.name}</strong><small>{pm.desc}</small></span>
                        <span className="mcd-method-tick" aria-hidden="true"><CheckCircle size={14} /></span>
                      </button>
                    ))}
                  </div>

                  {selectedPay.kind === "hudupay" && (
                    <div className="mcd-dest">
                      <div className="mcd-dest-head"><WalletIcon size={14} /> HuduPay · Petti Mobile Prompt &amp; Link</div>
                      <p className="mcd-dest-copy">
                        Creates a shareable Hudumika payment link and pushes an instant prompt to the mobile number below.
                        {paymentOptions?.hudupay?.mode === "simulated" ? " (Simulated mode active — auto-confirms in seconds.)" : ""}
                      </p>
                      <div className="g-form-group" style={{ marginTop: 8 }}>
                        <label className="g-label" htmlFor="co-hp-phone">Mobile number for prompt</label>
                        <input id="co-hp-phone" className="g-input" type="tel" value={hpPhone}
                          onChange={(e) => setHpPhone(e.target.value)} placeholder="0712 345 678" />
                      </div>
                    </div>
                  )}

                  {(selectedPay.kind === "gateway" || selectedPay.kind === "invoice_link") && (
                    <div className="mcd-dest">
                      <div className="mcd-dest-head">
                        <LinkIcon size={14} />
                        {selectedPay.kind === "gateway"
                          ? `Pay via ${selectedPay.name}${selectedPay.sandbox ? " (Sandbox)" : ""}`
                          : "Hudumika Invoice Payment Link"}
                      </div>
                      <p className="mcd-dest-copy">
                        {selectedPay.hostedCheckout
                          ? `Generates a hosted ${selectedPay.name} checkout link right after order creation — no manual reference needed.`
                          : "Generates a shareable Hudumika invoice payment link to complete payment via any configured gateway or HuduPay."}
                      </p>
                      <div className="g-form-group" style={{ marginTop: 8 }}>
                        <label className="g-label" htmlFor="co-payer-email">Receipt email (optional)</label>
                        <input id="co-payer-email" className="g-input" type="email" value={payerEmail}
                          onChange={(e) => setPayerEmail(e.target.value)} placeholder="customer@company.com" />
                      </div>
                    </div>
                  )}

                  {selectedPay.kind === "manual" && (
                    <>
                      {activeDest ? (
                        <div className="mcd-dest">
                          <div className="mcd-dest-head"><ShieldCheck size={14} /> Pay to this verified account</div>
                          <dl>
                            <div><dt>Provider</dt><dd>{activeDest.provider_name}</dd></div>
                            <div><dt>Account name</dt><dd>{activeDest.account_name}</dd></div>
                            <div><dt>Number</dt><dd className="g-mono">{activeDest.account_number}</dd></div>
                            {activeDest.branch_or_instructions && <div className="is-full"><dt>Instructions</dt><dd>{activeDest.branch_or_instructions}</dd></div>}
                          </dl>
                        </div>
                      ) : (
                        <div className="mkt2-co-notice mcd-notice">
                          <AlertCircle size={14} />
                          <span>{pendingUnverifiedDest
                            ? `${selectedPay.name} (${pendingUnverifiedDest.provider_name}) is waiting for verification. Try HuduPay, Payment Link, or Cash on Delivery.`
                            : `${selectedPay.name} isn't configured as a shop destination yet. Use HuduPay, Payment Link, or Cash on Delivery.`}</span>
                        </div>
                      )}
                      {activeDest && (
                        <div className="g-form-group">
                          <label className="g-label" htmlFor="co-payref">Payment reference</label>
                          <input id="co-payref" className="g-input" value={payRef}
                            onChange={(e) => setPayRef(e.target.value)} placeholder="e.g. QK75ABCD123" />
                          <div className="g-hint">The code on your payment confirmation. Finance checks it before the order is released.</div>
                        </div>
                      )}
                    </>
                  )}

                  {selectedPay.kind === "cod" && (
                    <div className="mcd-dest is-plain"><Car size={14} /> Pay {fmt(total)} when it arrives. No reference needed.</div>
                  )}
                  {error && <div className="mkt2-error"><AlertCircle size={13} /> {error}</div>}
                </div>
                <div className="mkt2-co-btns mcd-foot">
                  <button type="button" className="g-btn g-btn-primary mcd-go" disabled={submitDisabled} onClick={placeOrder}>
                    {busy
                      ? "Placing order…"
                      : selectedPay.kind === "hudupay"
                        ? "Place order & pay with HuduPay"
                        : isLinkMethod(selectedPay.id)
                          ? "Place order & generate payment link"
                          : selectedPay.kind === "manual"
                            ? "Submit order and reference"
                            : "Place order"}
                  </button>
                </div>
              </div>
            )}

            {step === "done" && receipt && (
              <div className="mkt2-done mcd-done">
                <div className={`mkt2-done-checkmark${receipt.paid ? " is-paid" : ""}`}>
                  <CheckCircle size={44} />
                </div>
                <div className="mkt2-done-title">
                  {receipt.paid
                    ? "Payment Confirmed"
                    : receipt.isOnlineLink
                      ? "Order Placed — Payment Link Ready"
                      : receipt.verificationStatus === "unverified"
                        ? "Order Received (Pending Verification)"
                        : "Order Recorded"}
                </div>
                <div className="mkt2-done-num">{receipt.orderNumber}</div>

                {receipt.isOnlineLink && receipt.paymentLink && (
                  <div className="mcd-paylink-card">
                    <div className="mcd-paylink-head">
                      <span><LinkIcon size={13} /> {receipt.checkoutUrl ? "Hosted Checkout Link" : "Hudumika Payment Link"}</span>
                      <span className={`mcd-paylink-pill ${receipt.paid ? "is-paid" : "is-wait"}`}>
                        {receipt.paid ? "Paid ✓" : receipt.hudupayRequest?.status === "PENDING" ? "Prompt Sent" : "Awaiting Payment"}
                      </span>
                    </div>
                    <div className="mcd-paylink-url">
                      <span title={receipt.paymentLink}>{receipt.paymentLink}</span>
                      <button type="button" className="mcd-copy-btn" onClick={copyPaymentLink}>
                        {copiedLink ? <><CheckIcon size={12} /> Copied</> : <><CopyIcon size={12} /> Copy</>}
                      </button>
                    </div>
                    {receipt.hudupayRequest && (
                      <p className="mcd-paylink-note">
                        {receipt.hudupayRequest.status === "PENDING" && `Mobile prompt sent to ${receipt.hudupayRequest.msisdn} (${receipt.hudupayRequest.reference}).`}
                        {receipt.hudupayRequest.status === "SUCCESS" && (receipt.hudupayRequest.failure_message || `${fmt(receipt.hudupayRequest.amount)} confirmed on ${receipt.hudupayRequest.msisdn}.`)}
                        {receipt.hudupayRequest.status === "FAILED" && (receipt.hudupayRequest.failure_message || "Mobile prompt did not finish — open the link above.")}
                      </p>
                    )}
                    {receipt.linkWarning && !receipt.hudupayRequest && (
                      <p className="mcd-paylink-note">{receipt.linkWarning}</p>
                    )}
                    {!receipt.paid && (
                      <div className="mcd-paylink-actions">
                        <a
                          className="g-btn g-btn-primary mcd-link-open"
                          href={receipt.paymentLink}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Pay Now <ExternalIcon size={14} />
                        </a>
                        <button
                          type="button"
                          className="g-btn g-btn-outline"
                          disabled={checkingStatus}
                          onClick={() => void refreshPaymentStatus(receipt.orderId)}
                        >
                          <RefreshIcon size={13} className={checkingStatus ? "mcd-spin" : ""} />
                          {checkingStatus ? "Checking…" : "Check Status"}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="mkt2-done-meta">
                  {receipt.invoiceNumber && <div className="mkt2-done-meta-row"><span>Invoice</span><strong>{receipt.invoiceNumber}</strong></div>}
                  <div className="mkt2-done-meta-row"><span>Total ({receipt.itemCount} item{receipt.itemCount !== 1 ? "s" : ""})</span><strong>{fmt(receipt.total)}</strong></div>
                  <div className="mkt2-done-meta-row"><span>Payment via</span><strong>{receipt.payMethodName}</strong></div>
                  {receipt.submittedRef && <div className="mkt2-done-meta-row"><span>Submitted Reference</span><strong>{receipt.submittedRef}</strong></div>}
                  <div className="mkt2-done-meta-row"><span>Status</span><strong>{receipt.paid ? "paid · verified" : receipt.verificationStatus}</strong></div>
                </div>
                <button type="button" className="g-btn g-btn-primary mkt2-done-btn" onClick={closeDrawer}>Done</button>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
