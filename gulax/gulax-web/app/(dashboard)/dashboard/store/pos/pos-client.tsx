"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Search, Plus, Minus, Trash2, Package, Printer, ShoppingCart, Receipt, CheckCircle2, ScanBarcode, Wrench, ChevronLeft, ChevronRight, X } from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import "./pos.css"

type Product = { id: string; name: string; sku: string | null; brand: string | null; price: number; stock: number | null; unit: string; category: string | null; thumbnail: string | null; currency: string }
type CatalogService = { id: string; name: string; code: string; category: string; industryKey: string; price: number; unit: string; currency: string }
type Customer = { id: string; name: string; phone: string | null }
type OpenInvoice = { id: string; number: string; customer: string | null; plate: string | null; balance: number; currency: string }
type CartItem = { key: string; kind: "product" | "service"; id: string; name: string; price: number; unit: string; stock: number | null; qty: number }
type Sale = { orderId: string; orderNumber: string; invoiceId: string; invoiceNumber: string | null; total: number; paid: boolean; tendered: number | null; method: string; ref: string; lines: CartItem[]; customer: string; at: Date }

const METHODS = [
  { value: "cash", label: "Cash" }, { value: "card", label: "Card" }, { value: "mpesa", label: "M-Pesa" },
  { value: "tigopesa", label: "Mixx by Yas" }, { value: "airtel", label: "Airtel Money" }, { value: "bank", label: "Bank transfer" },
]
const NEEDS_REF = new Set(["mpesa", "tigopesa", "airtel", "bank", "card"])
const methodLabel = (m: string) => METHODS.find(x => x.value === m)?.label ?? m
/** Same rounding as the FinOps invoice: each line's gross to the cent, then summed. */
const lineGross = (qty: number, price: number, rate: number) => Math.round(qty * price * (1 + rate / 100) * 100) / 100

async function call(url: string, init: RequestInit) {
  const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error ?? d.message ?? `Request failed (${r.status})`)
  return d
}

/** How many fixed-size items fit in an element (cols × rows), so lists page instead of scrolling. */
function useFit(minW: number, itemH: number, gap: number) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setBox({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  const cols = Math.max(1, Math.floor((box.w + gap) / (minW + gap)))
  const rows = Math.max(1, Math.floor((box.h + gap) / (itemH + gap)))
  return { ref, cols, rows, per: cols * rows, ready: box.w > 0 }
}

function Pager({ page, pages, onPage, label }: { page: number; pages: number; onPage: (p: number) => void; label: string }) {
  return (
    <div className="pox-pager">
      <span>{label}</span>
      {pages > 1 && (
        <span className="pox-pager-ctl">
          <button type="button" onClick={() => onPage(page - 1)} disabled={page === 0} aria-label="Previous page"><ChevronLeft size={15} /></button>
          <b>{page + 1} / {pages}</b>
          <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages - 1} aria-label="Next page"><ChevronRight size={15} /></button>
        </span>
      )}
    </div>
  )
}

export function PosClient({ products, services = [], categories, tax, customers, openInvoices }: {
  products: Product[]; services?: CatalogService[]; categories: string[]; tax: { name: string; rate: number } | null; customers: Customer[]; openInvoices: OpenInvoice[]
}) {
  const router = useRouter()
  const sp = useSearchParams()
  const currency = products[0]?.currency ?? services[0]?.currency ?? openInvoices[0]?.currency ?? "TZS"
  const money = (n: number) => formatCurrency(n, currency)
  const rate = tax?.rate ?? 0

  const initialSvc = (() => {
    const targetId = sp.get("serviceId")
    return targetId ? services.find(s => s.id === targetId) ?? null : null
  })()

  const [mode, setMode] = useState<"sell" | "invoice">("sell")
  const [catalogKind, setCatalogKind] = useState<"products" | "services">(() => (initialSvc ? "services" : "products"))
  const [q, setQ] = useState("")
  const [cat, setCat] = useState("")
  const [cart, setCart] = useState<CartItem[]>(() =>
    initialSvc
      ? [{ key: `service:${initialSvc.id}`, kind: "service", id: initialSvc.id, name: initialSvc.name, price: initialSvc.price, unit: initialSvc.unit, stock: null, qty: 1 }]
      : [],
  )
  const [customerId, setCustomerId] = useState("")
  const [method, setMethod] = useState("cash")
  const [ref, setRef] = useState("")
  const [tendered, setTendered] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [sale, setSale] = useState<Sale | null>(null)
  const saleKey = useRef(crypto.randomUUID())
  const searchRef = useRef<HTMLInputElement>(null)
  const tileFit = useFit(230, 76, 10)
  const lineFit = useFit(200, 62, 0)
  const invFit = useFit(400, 52, 0)
  const [tilePage, setTilePage] = useState(0)
  const [linePage, setLinePage] = useState(0)
  const [invPage, setInvPage] = useState(0)
  useEffect(() => setTilePage(0), [q, cat, catalogKind])
  // Errors and notices float over the screen; a notice clears itself.
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(""), 4000); return () => clearTimeout(t) }, [notice])

  const serviceCategories = useMemo(() => [...new Set(services.map(s => s.category))].sort(), [services])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return products.filter(p => (!cat || p.category === cat) && (!s || p.name.toLowerCase().includes(s) || (p.sku ?? "").toLowerCase().includes(s) || (p.brand ?? "").toLowerCase().includes(s)))
  }, [products, q, cat])

  const shownServices = useMemo(() => {
    const s = q.trim().toLowerCase()
    return services.filter(sv => (!cat || sv.category === cat) && (!s || sv.name.toLowerCase().includes(s) || sv.code.toLowerCase().includes(s) || sv.category.toLowerCase().includes(s) || sv.industryKey.toLowerCase().includes(s)))
  }, [services, q, cat])

  const inCart = (key: string) => cart.find(l => l.key === key)?.qty ?? 0
  const net = Math.round(cart.reduce((s, l) => s + l.qty * l.price, 0) * 100) / 100
  const total = Math.round(cart.reduce((s, l) => s + lineGross(l.qty, l.price, rate), 0) * 100) / 100
  const taxAmount = Math.round((total - net) * 100) / 100
  const tenderedNum = Number(tendered) || 0
  const change = method === "cash" && tenderedNum >= total ? Math.round((tenderedNum - total) * 100) / 100 : 0

  function add(p: Product, n = 1) {
    setError(""); setNotice("")
    const key = `product:${p.id}`
    if (p.stock !== null && inCart(key) + n > p.stock) { setError(`Only ${p.stock} ${p.unit} of ${p.name} in stock`); return }
    setCart(c => c.some(l => l.key === key) ? c.map(l => l.key === key ? { ...l, qty: l.qty + n } : l) : [...c, { key, kind: "product", id: p.id, name: p.name, price: p.price, unit: p.unit, stock: p.stock, qty: n }])
  }
  function addService(svc: CatalogService, n = 1) {
    setError(""); setNotice("")
    const key = `service:${svc.id}`
    setCart(c => c.some(l => l.key === key) ? c.map(l => l.key === key ? { ...l, qty: l.qty + n } : l) : [...c, { key, kind: "service", id: svc.id, name: svc.name, price: svc.price, unit: svc.unit, stock: null, qty: n }])
  }
  function setQty(key: string, qty: number) {
    const item = cart.find(x => x.key === key)
    if (!item) return
    if (qty <= 0) { setCart(c => c.filter(l => l.key !== key)); return }
    if (item.stock !== null && qty > item.stock) { setError(`Only ${item.stock} ${item.unit} of ${item.name} in stock`); return }
    setError(""); setCart(c => c.map(l => l.key === key ? { ...l, qty } : l))
  }
  /** Enter in the search box: an exact part/service code goes straight into the cart. */
  function scan() {
    const s = q.trim().toLowerCase()
    if (!s) return
    if (catalogKind === "services") {
      const hit = services.find(sv => sv.code.toLowerCase() === s) ?? (shownServices.length === 1 ? shownServices[0] : null)
      if (hit) { addService(hit); setQ("") }
      return
    }
    const hit = products.find(p => (p.sku ?? "").toLowerCase() === s) ?? (shown.length === 1 ? shown[0] : null)
    if (hit) { add(hit); setQ("") }
  }
  function reset() {
    setCart([]); setCustomerId(""); setMethod("cash"); setRef(""); setTendered(""); setError(""); setNotice(""); setSale(null)
    saleKey.current = crypto.randomUUID()
    searchRef.current?.focus()
  }

  async function pay(s: Sale) {
    // The cashier has seen the money (cash in hand, card slip, the mobile-money confirmation), so it is recorded now.
    await call(`/api/invoices/${s.invoiceId}/payments`, { method: "POST", body: JSON.stringify({
      amount: s.total, method: s.method, requestKey: `${saleKey.current}-pay`, note: s.ref ? `${methodLabel(s.method)} ref ${s.ref}` : `POS ${methodLabel(s.method)}`,
    }) })
    await call(`/api/ec/orders/${s.orderId}`, { method: "PATCH", body: JSON.stringify({ status: "delivered", paymentMethod: s.method }) }).catch(() => undefined)
    return { ...s, paid: true }
  }

  async function charge() {
    setError(""); setNotice("")
    if (!cart.length) return
    if (NEEDS_REF.has(method) && !ref.trim()) { setError(method === "card" ? "Enter the card slip or approval number" : "Enter the transaction reference from the confirmation"); return }
    if (method === "cash" && tenderedNum < total) { setError(`Cash given is less than ${money(total)}`); return }
    setBusy(true)
    let s: Sale | null = sale
    try {
      if (!s) {
        const cust = customers.find(c => c.id === customerId)
        const d = await call("/api/ec/orders", { method: "POST", body: JSON.stringify({
          requestKey: saleKey.current, source: "pos", customerId: customerId || undefined, customerName: cust?.name,
          customerPhone: cust?.phone ?? undefined, items: cart.map(l => l.kind === "service" ? { serviceId: l.id, quantity: l.qty } : { productId: l.id, quantity: l.qty }),
        }) })
        const o = d.order
        s = { orderId: o.id, orderNumber: o.order_number, invoiceId: o.invoice_id, invoiceNumber: o.invoice_number ?? null, total: Number(o.total ?? total), paid: false,
          tendered: method === "cash" ? tenderedNum : null, method, ref: ref.trim(), lines: cart, customer: cust?.name ?? "Walk-in customer", at: new Date() }
        setSale(s)
        if (method === "cash" && tenderedNum < s.total) { setBusy(false); setError(`The invoice total is ${money(s.total)}. Take the difference, then charge again.`); return }
      } else {
        s = { ...s, method, ref: ref.trim(), tendered: method === "cash" ? tenderedNum : null }
      }
      setSale(await pay(s))
      // The receipt keeps its own copy of the lines; the shelf counts now come from the server.
      setCart([])
      router.refresh()
    } catch (e) {
      setError(s ? `${s.orderNumber} is recorded but the payment wasn't: ${(e as Error).message}. Charge again to retry; it won't be taken twice.` : (e as Error).message)
    } finally { setBusy(false) }
  }

  // ── Paying an existing invoice (a job card, an earlier sale) ───────────────
  const [invQ, setInvQ] = useState("")
  const [inv, setInv] = useState<OpenInvoice | null>(null)
  const [invAmount, setInvAmount] = useState("")
  const invKey = useRef(crypto.randomUUID())
  const invShown = useMemo(() => {
    const s = invQ.trim().toLowerCase()
    return openInvoices.filter(i => !s || i.number.toLowerCase().includes(s) || (i.customer ?? "").toLowerCase().includes(s) || (i.plate ?? "").toLowerCase().includes(s))
  }, [openInvoices, invQ])
  async function payInvoice() {
    if (!inv) return
    setError(""); setNotice("")
    const amount = Number(invAmount)
    if (!(amount > 0)) { setError("Enter the amount received"); return }
    if (amount > inv.balance) { setError(`That's more than the ${money(inv.balance)} owed`); return }
    if (NEEDS_REF.has(method) && !ref.trim()) { setError("Enter the transaction reference"); return }
    setBusy(true)
    try {
      await call(`/api/invoices/${inv.id}/payments`, { method: "POST", body: JSON.stringify({
        amount, method, requestKey: invKey.current, note: ref.trim() ? `${methodLabel(method)} ref ${ref.trim()}` : `POS ${methodLabel(method)}`,
      }) })
      setNotice(`${money(amount)} received on ${inv.number}${amount < inv.balance ? `; ${money(inv.balance - amount)} still owed` : ". Paid in full"}.`)
      setInv(null); setInvAmount(""); setRef(""); invKey.current = crypto.randomUUID()
      router.refresh()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const methodPicker = (
    <div className="pox-pay">
      <span className="pox-k">Paid by</span>
      <div className="pox-methods" role="radiogroup" aria-label="Payment method">
        {METHODS.map(m => (
          <button key={m.value} type="button" role="radio" aria-checked={method === m.value} className={method === m.value ? "is-on" : ""}
            onClick={() => { setMethod(m.value); setError("") }}>{m.label}</button>
        ))}
      </div>
      {NEEDS_REF.has(method) && (
        <input className="g-input" value={ref} onChange={e => setRef(e.target.value)}
          placeholder={method === "card" ? "Slip / approval number" : "Transaction reference"} aria-label="Payment reference" />
      )}
    </div>
  )

  // ── Paging ──
  const list = catalogKind === "services" ? shownServices : shown
  const tilePages = Math.max(1, Math.ceil(list.length / tileFit.per))
  const tp = Math.min(tilePage, tilePages - 1)
  const lines = cart
  // Cart lines are one per row.
  const linePages = Math.max(1, Math.ceil(lines.length / lineFit.rows))
  const lp = Math.min(linePage, linePages - 1)
  const invPages = Math.max(1, Math.ceil(invShown.length / invFit.per))
  const ip = Math.min(invPage, invPages - 1)
  const range = (pg: number, per: number, n: number) => (n === 0 ? "0" : `${pg * per + 1}–${Math.min(n, pg * per + per)} of ${n}`)

  return (
    <div className="pox">
      <style>{`@media print { body * { visibility: hidden; } .pos-receipt, .pos-receipt * { visibility: visible; } .pos-receipt { position: absolute; inset: 0 auto auto 0; width: 80mm; box-shadow: none; border: 0; } .pos-noprint { display: none !important; } }`}</style>

      <div className="pox-cols">
        {/* ── Left: catalogue or invoices ─────────────────────────────── */}
        <section className="g-card pox-left" aria-label={mode === "sell" ? "Catalogue" : "Invoices with money owed"}>
          <div className="pox-bar">
            <div className="pox-seg" role="tablist" aria-label="Till mode">
              <button type="button" role="tab" aria-selected={mode === "sell"} className={mode === "sell" ? "is-on" : ""} onClick={() => { setMode("sell"); setError(""); setNotice("") }}><ShoppingCart size={14} /> Sell</button>
              <button type="button" role="tab" aria-selected={mode === "invoice"} className={mode === "invoice" ? "is-on" : ""} onClick={() => { setMode("invoice"); setError(""); setNotice("") }}><Receipt size={14} /> Pay an invoice{openInvoices.length ? <span className="pox-count">{openInvoices.length}</span> : null}</button>
            </div>
            {mode === "sell" && (
              <div className="pox-seg is-sm" role="radiogroup" aria-label="Catalogue">
                <button type="button" role="radio" aria-checked={catalogKind === "products"} className={catalogKind === "products" ? "is-on" : ""} onClick={() => { setCatalogKind("products"); setCat("") }}><Package size={13} /> Parts <span className="pox-count">{products.length}</span></button>
                <button type="button" role="radio" aria-checked={catalogKind === "services"} className={catalogKind === "services" ? "is-on" : ""} onClick={() => { setCatalogKind("services"); setCat("") }}><Wrench size={13} /> Services <span className="pox-count">{services.length}</span></button>
              </div>
            )}
            <Link href="/dashboard/store/orders" className="g-btn g-btn-ghost g-btn-sm pox-sales">Sales</Link>
          </div>

          {mode === "sell" ? (
            <>
              <div className="pox-tools">
                <label className="pox-search">
                  <ScanBarcode size={16} aria-hidden="true" />
                  <input ref={searchRef} autoFocus value={q} onChange={e => setQ(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); scan() } }}
                    placeholder={catalogKind === "services" ? "Search services or code" : "Scan or type a part number, name or brand"}
                    aria-label={catalogKind === "services" ? "Find a service" : "Find a product"} />
                  {q && <button type="button" onClick={() => setQ("")} aria-label="Clear search"><X size={13} /></button>}
                </label>
                {(catalogKind === "services" ? serviceCategories : categories).length > 0 && (
                  <select className="g-select pox-cat" value={cat} onChange={e => setCat(e.target.value)} aria-label="Category">
                    <option value="">All categories</option>
                    {(catalogKind === "services" ? serviceCategories : categories).map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                )}
              </div>

              <div ref={tileFit.ref} className="pox-area">
                {catalogKind === "services" && services.length === 0 ? (
                  <div className="pox-empty"><strong>No services configured</strong><span>Set priced services in <Link className="g-link" href="/dashboard/services">Services &amp; Pricing</Link>.</span></div>
                ) : catalogKind === "products" && products.length === 0 ? (
                  <div className="pox-empty"><strong>No products on sale</strong><span>Add products and make them Live in <Link className="g-link" href="/dashboard/store/products">Products</Link>.</span></div>
                ) : list.length === 0 ? (
                  <div className="pox-empty"><Search size={20} aria-hidden="true" /><strong>Nothing matches &quot;{q}&quot;</strong></div>
                ) : tileFit.ready && (
                  <div className="pox-tiles" style={{ gridTemplateColumns: `repeat(${tileFit.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${tileFit.rows}, 76px)` }}>
                    {catalogKind === "services"
                      ? shownServices.slice(tp * tileFit.per, tp * tileFit.per + tileFit.per).map(sv => {
                          const n = inCart(`service:${sv.id}`)
                          return (
                            <button key={sv.id} type="button" className={`pox-tile${n ? " is-in" : ""}`} onClick={() => addService(sv)} aria-label={`Add ${sv.name}, ${money(sv.price)}`}>
                              <span className="pox-thumb"><Wrench size={18} aria-hidden="true" /></span>
                              <span className="pox-tile-main"><strong>{sv.name}</strong><small>{sv.code} · {sv.category}</small></span>
                              <span className="pox-tile-side"><b>{money(sv.price)}</b><small>/ {sv.unit}</small></span>
                              {n > 0 && <span className="pox-incart">{n}</span>}
                            </button>
                          )
                        })
                      : shown.slice(tp * tileFit.per, tp * tileFit.per + tileFit.per).map(p => {
                          const n = inCart(`product:${p.id}`)
                          const left = p.stock === null ? null : p.stock - n
                          return (
                            <button key={p.id} type="button" className={`pox-tile${n ? " is-in" : ""}`} disabled={left !== null && left <= 0} onClick={() => add(p)} aria-label={`Add ${p.name}, ${money(p.price)}`}>
                              <span className="pox-thumb">{p.thumbnail ? <img src={p.thumbnail} alt="" /> : <Package size={18} aria-hidden="true" />}</span>
                              <span className="pox-tile-main"><strong>{p.name}</strong><small>{[p.sku, p.brand].filter(Boolean).join(" · ") || "—"}</small></span>
                              <span className="pox-tile-side"><b>{money(p.price)}</b>{left !== null && <small className={left <= 0 ? "is-bad" : left <= 3 ? "is-warn" : ""}>{left <= 0 ? "Out" : `${left} left`}</small>}</span>
                              {n > 0 && <span className="pox-incart">{n}</span>}
                            </button>
                          )
                        })}
                  </div>
                )}
              </div>
              <Pager page={tp} pages={tilePages} onPage={setTilePage} label={`${range(tp, tileFit.per, list.length)} ${catalogKind === "services" ? "services" : "parts"}`} />
            </>
          ) : (
            <>
              <div className="pox-tools">
                <label className="pox-search">
                  <Search size={15} aria-hidden="true" />
                  <input value={invQ} onChange={e => { setInvQ(e.target.value); setInvPage(0) }} placeholder="Find by invoice number, customer or plate" aria-label="Find an invoice" />
                </label>
              </div>
              <div ref={invFit.ref} className="pox-area">
                {invShown.length === 0 ? (
                  <div className="pox-empty"><strong>{openInvoices.length ? "No match" : "Nothing owed"}</strong><span>Invoices with a balance appear here, from job cards and earlier sales.</span></div>
                ) : invFit.ready && (
                  <div className="pox-invs">
                    {invShown.slice(ip * invFit.per, ip * invFit.per + invFit.per).map(i => (
                      <button key={i.id} type="button" className={`pox-inv${inv?.id === i.id ? " is-on" : ""}`} onClick={() => { setInv(i); setInvAmount(String(i.balance)); setError(""); setNotice("") }}>
                        <span className="pox-inv-no">{i.number}</span>
                        <span className="pox-inv-who">{i.customer ?? "—"}{i.plate && <small>{i.plate}</small>}</span>
                        <b>{formatCurrency(i.balance, i.currency)}</b>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <Pager page={ip} pages={invPages} onPage={setInvPage} label={`${range(ip, invFit.per, invShown.length)} invoices`} />
            </>
          )}
        </section>

        {/* ── Right: the sale / the payment ──────────────────────────── */}
        <aside className="g-card pox-right" aria-label={mode === "sell" ? "Current sale" : "Take payment"}>
          {mode === "invoice" ? (
            !inv ? <div className="pox-empty"><Receipt size={22} aria-hidden="true" /><span>Choose an invoice to take a payment on it.</span></div> : (
              <div className="pox-sale">
                <div className="pox-head"><div><strong>{inv.number}</strong><small>{inv.customer ?? "No customer"}{inv.plate ? ` · ${inv.plate}` : ""}</small></div><span className="pox-owed">owes {formatCurrency(inv.balance, inv.currency)}</span></div>
                <div className="pox-spacer" />
                <div className="g-form-group" style={{ margin: 0 }}>
                  <label className="g-label" htmlFor="pos-inv-amt">Amount received</label>
                  <input id="pos-inv-amt" className="g-input" inputMode="decimal" value={invAmount} onChange={e => setInvAmount(e.target.value)} />
                </div>
                {methodPicker}
                <button type="button" className="g-btn g-btn-primary pox-go" disabled={busy} onClick={payInvoice}>{busy ? "Working…" : `Record ${formatCurrency(Number(invAmount) || 0, inv.currency)}`}</button>
              </div>
            )
          ) : sale?.paid ? (
            <div className="pox-sale pos-receipt">
              <div className="pox-head"><div><strong><CheckCircle2 size={17} className="pox-ok" aria-hidden="true" /> Paid · {sale.orderNumber}</strong><small>{sale.at.toLocaleString("en-GB")} · {sale.customer}{sale.invoiceNumber ? ` · invoice ${sale.invoiceNumber}` : ""}</small></div></div>
              <div className="pox-receipt-lines">{sale.lines.map(l => (
                <div key={l.key} className="pox-rline"><span>{l.qty} × {l.name}</span><span>{money(lineGross(l.qty, l.price, rate))}</span></div>
              ))}</div>
              <dl className="pox-sum">
                <div className="is-total"><dt>Total</dt><dd>{money(sale.total)}</dd></div>
                <div><dt>{methodLabel(sale.method)}{sale.ref ? ` · ${sale.ref}` : ""}</dt><dd>{money(sale.tendered ?? sale.total)}</dd></div>
                {sale.tendered !== null && sale.tendered > sale.total && <div className="is-change"><dt>Change</dt><dd>{money(Math.round((sale.tendered - sale.total) * 100) / 100)}</dd></div>}
              </dl>
              <div className="pox-actions pos-noprint">
                <button type="button" className="g-btn g-btn-outline" onClick={() => window.print()}><Printer size={15} /> Print receipt</button>
                <Link className="g-btn g-btn-ghost" href={`/dashboard/store/orders/${sale.orderId}`}>Open sale</Link>
                <button type="button" className="g-btn g-btn-primary" onClick={reset} autoFocus>New sale</button>
              </div>
            </div>
          ) : (
            <div className="pox-sale">
              <div className="pox-head">
                <div><strong>Sale</strong><small>{cart.length ? `${cart.reduce((n, l) => n + l.qty, 0)} item${cart.length === 1 && cart[0].qty === 1 ? "" : "s"}` : "Scan a part or tap a product"}</small></div>
                {cart.length > 0 && !sale && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={reset}>Clear</button>}
              </div>

              <div ref={lineFit.ref} className="pox-lines">
                {cart.length === 0 ? <div className="pox-empty is-sm"><ShoppingCart size={20} aria-hidden="true" /><span>Nothing in the sale yet.</span></div>
                  : lineFit.ready && lines.slice(lp * lineFit.rows, lp * lineFit.rows + lineFit.rows).map(l => (
                    <div key={l.key} className="pox-line">
                      <div className="pox-line-main"><strong>{l.name}</strong><small>{money(l.price)} / {l.unit}</small></div>
                      <div className="pox-qty">
                        <button type="button" disabled={!!sale} onClick={() => setQty(l.key, l.qty - 1)} aria-label={`One fewer ${l.name}`}><Minus size={13} /></button>
                        <input inputMode="decimal" disabled={!!sale} value={l.qty} onChange={e => setQty(l.key, Number(e.target.value) || 0)} aria-label={`Quantity of ${l.name}`} />
                        <button type="button" disabled={!!sale} onClick={() => setQty(l.key, l.qty + 1)} aria-label={`One more ${l.name}`}><Plus size={13} /></button>
                      </div>
                      <b className="pox-line-total">{money(lineGross(l.qty, l.price, rate))}</b>
                      <button type="button" className="pox-x" disabled={!!sale} onClick={() => setQty(l.key, 0)} aria-label={`Remove ${l.name}`}><Trash2 size={14} /></button>
                    </div>
                  ))}
              </div>
              {linePages > 1 && <Pager page={lp} pages={linePages} onPage={setLinePage} label={range(lp, lineFit.rows, lines.length) + " lines"} />}

              <dl className="pox-sum">
                <div><dt>Subtotal</dt><dd>{money(net)}</dd></div>
                {tax && <div><dt>{tax.name.includes("%") ? tax.name : `${tax.name} ${tax.rate}%`}</dt><dd>{money(taxAmount)}</dd></div>}
                <div className="is-total"><dt>Total</dt><dd>{money(sale?.total ?? total)}</dd></div>
              </dl>

              <div className="g-form-group" style={{ margin: 0 }}>
                <label className="g-label" htmlFor="pos-cust">Customer</label>
                <select id="pos-cust" className="g-select" value={customerId} disabled={!!sale} onChange={e => setCustomerId(e.target.value)}>
                  <option value="">Walk-in customer</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>)}
                </select>
              </div>
              {methodPicker}
              {method === "cash" && (
                <div className="pox-cash">
                  <label className="pox-k" htmlFor="pos-cash">Cash given</label>
                  <div className="pox-cash-row">
                    <input id="pos-cash" className="g-input" inputMode="decimal" value={tendered} onChange={e => setTendered(e.target.value)} placeholder={String(sale?.total ?? total)} />
                    {cart.length > 0 && [...new Set([sale?.total ?? total, ...[1000, 5000, 10000].map(step => Math.ceil((sale?.total ?? total) / step) * step)])].filter(v => v > 0).slice(0, 3).map(v => (
                      <button key={v} type="button" className="pox-chip" onClick={() => setTendered(String(v))}>{money(v)}</button>
                    ))}
                  </div>
                  {change > 0 && <span className="pox-change">Change: {money(change)}</span>}
                </div>
              )}
              <button type="button" className="g-btn g-btn-primary pox-go" disabled={busy || cart.length === 0} onClick={charge}>
                {busy ? "Working…" : sale ? `Take payment · ${money(sale.total)}` : `Charge ${money(total)}`}
              </button>
              {sale && !sale.paid && <p className="pox-note">{sale.orderNumber} is recorded and its stock has left the shelf. If the customer leaves without paying, a manager can cancel it from <Link className="g-link" href={`/dashboard/store/orders/${sale.orderId}`}>the sale</Link>.</p>}
            </div>
          )}
        </aside>
      </div>

      {(error || notice) && (
        <div className={`pox-toast${error ? " is-err" : ""}`} role={error ? "alert" : "status"}>
          {error || notice}
          <button type="button" onClick={() => { setError(""); setNotice("") }} aria-label="Dismiss"><X size={13} /></button>
        </div>
      )}
    </div>
  )
}
