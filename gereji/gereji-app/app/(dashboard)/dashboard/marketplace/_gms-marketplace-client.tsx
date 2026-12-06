"use client"

import { useState, useMemo, useCallback } from "react"
import {
  Search, X, Tag, ShoppingCart, Package, Layers,
  Plus, Minus, Trash2, CheckCircle, AlertCircle,
} from "lucide-react"
import { CAR_LOGO_MAP } from "@/lib/car-images"
import { Glyph, CATEGORY_GLYPH } from "@/components/ui/glyph"

export type GmsProduct = {
  id: string
  name: string
  description: string | null
  shortDesc: string | null
  sku: string | null
  brand: string | null
  category: string | null
  price: number
  comparePrice: number | null
  stock: number | null
  unit: string
  thumbnail: string | null
  status: string
  supplierName: string | null
  supplierId: string
}

type CartItem = GmsProduct & { qty: number }

const CAT_SLUG_MAP: [string, string][] = [
  ["engine", "engine"], ["transmission", "engine"], ["brake", "brakes"],
  ["suspen", "suspension"], ["electr", "electrical"], ["filter", "filters"],
  ["oil", "oils"], ["fluid", "oils"], ["tyre", "tyres"], ["tire", "tyres"],
  ["wheel", "wheels"], ["body", "body"], ["light", "lighting"],
  ["exhaust", "exhaust"], ["cool", "cooling"], ["belt", "belts"], ["hose", "belts"],
  ["access", "accessories"],
]
const CAT_ICONS = CATEGORY_GLYPH
function catSlug(cat: string | null) {
  if (!cat) return "default"
  const c = cat.toLowerCase()
  return CAT_SLUG_MAP.find(([k]) => c.includes(k))?.[1] ?? "default"
}

export function GmsMarketplaceClient({
  products,
  currency,
  buyerName,
}: {
  products: GmsProduct[]
  currency: string
  buyerName: string
}) {
  const [query, setQuery]       = useState("")
  const [cat, setCat]           = useState<string | null>(null)
  const [view, setView]         = useState<"grid" | "list">("grid")
  const [cart, setCart]         = useState<CartItem[]>([])
  const [cartOpen, setCartOpen] = useState(false)
  const [step, setStep]         = useState<"cart" | "checkout" | "done">("cart")
  const [submitting, setSubmitting] = useState(false)
  const [orderNum, setOrderNum] = useState("")
  const [form, setForm]         = useState({ name: buyerName, phone: "", notes: "" })

  const categories = useMemo(() => {
    const s = new Set<string>()
    products.forEach(p => { if (p.category) s.add(p.category) })
    return Array.from(s).sort()
  }, [products])

  const filtered = useMemo(() => {
    const q = query.toLowerCase()
    return products.filter(p => {
      const mQ = !q || p.name.toLowerCase().includes(q) || (p.sku ?? "").toLowerCase().includes(q) || (p.brand ?? "").toLowerCase().includes(q) || (p.category ?? "").toLowerCase().includes(q) || (p.supplierName ?? "").toLowerCase().includes(q)
      const mC = !cat || p.category === cat
      return mQ && mC
    })
  }, [products, query, cat])

  const addToCart = useCallback((p: GmsProduct) => {
    setCart(prev => {
      const ex = prev.find(c => c.id === p.id)
      if (ex) return prev.map(c => c.id === p.id ? { ...c, qty: c.qty + 1 } : c)
      return [...prev, { ...p, qty: 1 }]
    })
    setCartOpen(true)
  }, [])

  const removeFromCart = useCallback((id: string) => {
    setCart(prev => prev.filter(c => c.id !== id))
  }, [])

  const updateQty = useCallback((id: string, delta: number) => {
    setCart(prev => prev.map(c => c.id === id ? { ...c, qty: Math.max(1, c.qty + delta) } : c).filter(c => c.qty > 0))
  }, [])

  const cartTotal = cart.reduce((s, c) => s + c.price * c.qty, 0)
  const cartCount = cart.reduce((s, c) => s + c.qty, 0)

  const fmt = (n: number) => new Intl.NumberFormat("en-KE", {
    style: "currency", currency: currency || "KES", maximumFractionDigits: 0,
  }).format(n)

  async function handleCheckout() {
    setSubmitting(true)
    const res = await fetch("/api/ec/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerName: form.name || buyerName,
        customerPhone: form.phone || null,
        notes: form.notes || null,
        source: "gms_marketplace",
        items: cart.map(c => ({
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
      setOrderNum(order.orderNumber)
      setStep("done")
      setCart([])
    }
    setSubmitting(false)
  }

  return (
    <div className="gmm-root">
      {/* Toolbar */}
      <div className="mkt-toolbar">
        <div className="mkt-search-wrap">
          <Search size={15} className="mkt-search-icon" />
          <input className="mkt-search" placeholder="Search parts, brands, SKU…" value={query} onChange={e => setQuery(e.target.value)} />
          {query && <button type="button" className="mkt-search-clear" onClick={() => setQuery("")} aria-label="Clear search"><X size={13} /></button>}
        </div>
        <div className="mkt-view-toggle">
          <button type="button" className={`mkt-vt${view === "grid" ? " active" : ""}`} onClick={() => setView("grid")} title="Grid view"><Layers size={15} /></button>
          <button type="button" className={`mkt-vt${view === "list" ? " active" : ""}`} onClick={() => setView("list")} title="List view"><Package size={15} /></button>
        </div>
        <button type="button" className="gmm-cart-btn" onClick={() => { setCartOpen(true); setStep("cart") }}>
          <ShoppingCart size={16} />
          {cartCount > 0 && <span className="gmm-cart-count">{cartCount}</span>}
          {cartCount > 0 && <span className="gmm-cart-total">{fmt(cartTotal)}</span>}
        </button>
      </div>

      {/* Category pills */}
      {categories.length > 0 && (
        <div className="mkt-cats">
          <button type="button" className={`mkt-cat${!cat ? " active" : ""}`} onClick={() => setCat(null)}>
            <Tag size={11} /> All
          </button>
          {categories.map(c => (
            <button key={c} type="button" className={`mkt-cat${cat === c ? " active" : ""}`} onClick={() => setCat(cat === c ? null : c)}>{c}</button>
          ))}
        </div>
      )}

      <div className="mkt-results-meta">
        {filtered.length} {filtered.length === 1 ? "product" : "products"}
        {(query || cat) && <button type="button" className="mkt-clear-filters" onClick={() => { setQuery(""); setCat(null) }}>Clear filters</button>}
      </div>

      {/* Grid */}
      {view === "grid" && (
        filtered.length === 0
          ? <div className="mkt-empty"><Package size={48} className="mkt-empty-icon" /><div className="mkt-empty-title">No products found</div></div>
          : <div className="mkt-grid">
            {filtered.map(p => {
              const slug  = catSlug(p.category)
              const icon  = CAT_ICONS[slug] ?? CAT_ICONS.default
              const inCart = cart.find(c => c.id === p.id)
              const soldOut = p.stock !== null && p.stock === 0
              const brandLogo = p.brand ? (CAR_LOGO_MAP[p.brand] ?? null) : null
              return (
                <div key={p.id} className={`mkt-card${soldOut ? " mkt-card-soldout" : ""}`}>
                  <div className={`mkt-card-img mkt-img-${slug}`}>
                    {p.thumbnail
                      ? <img src={p.thumbnail} alt={p.name} className="mkt-card-photo" onError={e => { (e.target as HTMLImageElement).style.display = "none" }} />
                      : <div className="mkt-card-placeholder">
                          <span className="mkt-card-emoji" role="img" aria-label={p.category ?? "part"}><Glyph name={icon} size={26} /></span>
                          {p.category && <span className={`mkt-card-cat-label mkt-lbl-${slug}`}>{p.category}</span>}
                        </div>
                    }
                    {p.brand && <span className="mkt-card-brand-badge">{p.brand}</span>}
                    {soldOut && <span className="gmm-soldout-badge">Sold Out</span>}
                  </div>
                  <div className="mkt-card-body">
                    <div className="mkt-card-name">{p.name}</div>
                    {(p.shortDesc || p.description) && (
                      <div className="mkt-card-desc">{(p.shortDesc || p.description || "").slice(0, 72)}{(p.shortDesc || p.description || "").length > 72 ? "…" : ""}</div>
                    )}
                    <div className="mkt-card-meta">
                      {p.sku && <span className="mkt-sku">SKU {p.sku}</span>}
                      {p.stock !== null && (
                        p.stock === 0
                          ? <span className="mkt-stock mkt-stock-out">Out of stock</span>
                          : p.stock <= 5
                          ? <span className="mkt-stock mkt-stock-low">{p.stock} left</span>
                          : <span className="mkt-stock mkt-stock-ok">{p.stock} {p.unit}</span>
                      )}
                    </div>
                    {p.supplierName && (
                      <div className="mkt-card-supplier">
                        {brandLogo
                          ? <img src={brandLogo} alt={p.supplierName} className="gmm-supplier-logo" onError={e => { (e.target as HTMLImageElement).style.display = "none" }} />
                          : null
                        }
                        {p.supplierName}
                      </div>
                    )}
                    <div className="mkt-card-footer">
                      <div className="mkt-price-group">
                        <span className="mkt-price">{fmt(p.price)}</span>
                        {p.comparePrice && p.comparePrice > p.price && (
                          <span className="gmm-compare-price">{fmt(p.comparePrice)}</span>
                        )}
                      </div>
                      {!soldOut && (
                        inCart
                          ? <div className="gmm-qty-control">
                              <button type="button" onClick={() => updateQty(p.id, -1)}><Minus size={12} /></button>
                              <span>{inCart.qty}</span>
                              <button type="button" onClick={() => updateQty(p.id, 1)}><Plus size={12} /></button>
                            </div>
                          : <button type="button" className="mkt-card-cta gmm-add-btn" onClick={() => addToCart(p)}>
                              <ShoppingCart size={12} /> Add
                            </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
      )}

      {/* List */}
      {view === "list" && (
        filtered.length === 0
          ? <div className="mkt-empty"><Package size={48} className="mkt-empty-icon" /><div className="mkt-empty-title">No products found</div></div>
          : <div className="g-card mkt-list-card">
            <div className="g-table-wrap">
              <table className="g-table mkt-list-table">
                <thead><tr><th>Product</th><th>Brand</th><th>Category</th><th>SKU</th><th>Stock</th><th>Price</th><th><span className="g-sr-only">Add</span></th></tr></thead>
                <tbody>
                  {filtered.map(p => {
                    const slug = catSlug(p.category)
                    const icon = CAT_ICONS[slug] ?? CAT_ICONS.default
                    const inCart = cart.find(c => c.id === p.id)
                    const soldOut = p.stock !== null && p.stock === 0
                    return (
                      <tr key={p.id}>
                        <td>
                          <div className="mkt-list-name-cell">
                            <div className={`mkt-list-thumb mkt-img-${slug}`}>
                              {p.thumbnail
                                ? <img src={p.thumbnail} alt="" className="mkt-list-thumb-img" onError={e => { (e.target as HTMLImageElement).style.display = "none" }} />
                                : <span role="img" aria-label={p.category ?? "part"}><Glyph name={icon} size={26} /></span>}
                            </div>
                            <div>
                              <span className="mkt-list-name">{p.name}</span>
                              {p.supplierName && <span className="gmm-list-supplier">{p.supplierName}</span>}
                            </div>
                          </div>
                        </td>
                        <td>{p.brand ?? <span className="mkt-muted">—</span>}</td>
                        <td>{p.category ? <span className={`mkt-cat-pill mkt-cpill-${slug}`}>{p.category}</span> : <span className="mkt-muted">—</span>}</td>
                        <td><span className="mkt-sku">{p.sku ?? "—"}</span></td>
                        <td>{p.stock === null ? <span className="mkt-stock mkt-stock-ok">Unlimited</span> : p.stock === 0 ? <span className="mkt-stock mkt-stock-out">Out</span> : <span className="mkt-stock mkt-stock-ok">{p.stock}</span>}</td>
                        <td className="mkt-list-price">{fmt(p.price)}</td>
                        <td>
                          {!soldOut && (inCart
                            ? <div className="gmm-qty-control"><button type="button" onClick={() => updateQty(p.id, -1)}><Minus size={12} /></button><span>{inCart.qty}</span><button type="button" onClick={() => updateQty(p.id, 1)}><Plus size={12} /></button></div>
                            : <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => addToCart(p)}><ShoppingCart size={12} /> Add</button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
      )}

      {/* Cart overlay */}
      {cartOpen && (
        <div className="gmm-overlay" onClick={e => { if (e.target === e.currentTarget) setCartOpen(false) }}>
          <div className="gmm-drawer">
            <div className="gmm-drawer-head">
              <span className="gmm-drawer-title">
                {step === "cart" ? <><ShoppingCart size={16} /> Cart ({cartCount})</> : step === "checkout" ? "Checkout" : "Order Placed"}
              </span>
              <button type="button" className="gmm-drawer-close" onClick={() => setCartOpen(false)} aria-label="Close cart"><X size={18} /></button>
            </div>

            {step === "done" && (
              <div className="gmm-done">
                <CheckCircle size={56} className="gmm-done-icon" />
                <div className="gmm-done-title">Order Placed!</div>
                <div className="gmm-done-num">{orderNum}</div>
                <div className="gmm-done-sub">The supplier will confirm availability and contact you to proceed with payment.</div>
                <button type="button" className="g-btn g-btn-primary gmm-done-btn" onClick={() => { setCartOpen(false); setStep("cart") }}>Done</button>
              </div>
            )}

            {step === "cart" && (
              <>
                {cart.length === 0 ? (
                  <div className="gmm-cart-empty">
                    <ShoppingCart size={40} className="gmm-cart-empty-icon" />
                    <div>Your cart is empty</div>
                  </div>
                ) : (
                  <>
                    <div className="gmm-cart-items">
                      {cart.map(c => (
                        <div key={c.id} className="gmm-cart-item">
                          <div className={`gmm-cart-img mkt-img-${catSlug(c.category)}`}>
                            {c.thumbnail
                              ? <img src={c.thumbnail} alt={c.name} className="gmm-cart-thumb" onError={e => { (e.target as HTMLImageElement).style.display = "none" }} />
                              : <span role="img" aria-label={c.name}><Glyph name={CAT_ICONS[catSlug(c.category)] ?? CAT_ICONS.default} size={16} /></span>
                            }
                          </div>
                          <div className="gmm-cart-info">
                            <div className="gmm-cart-name">{c.name}</div>
                            {c.brand && <div className="gmm-cart-brand">{c.brand}</div>}
                            <div className="gmm-cart-price">{fmt(c.price)} × {c.qty} = <strong>{fmt(c.price * c.qty)}</strong></div>
                          </div>
                          <div className="gmm-cart-actions">
                            <div className="gmm-qty-control">
                              <button type="button" onClick={() => updateQty(c.id, -1)}><Minus size={11} /></button>
                              <span>{c.qty}</span>
                              <button type="button" onClick={() => updateQty(c.id, 1)}><Plus size={11} /></button>
                            </div>
                            <button type="button" className="gmm-remove-btn" onClick={() => removeFromCart(c.id)} aria-label="Remove"><Trash2 size={13} /></button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="gmm-cart-foot">
                      <div className="gmm-cart-total-row">
                        <span>Total</span>
                        <strong>{fmt(cartTotal)}</strong>
                      </div>
                      <button type="button" className="g-btn g-btn-primary gmm-checkout-btn" onClick={() => setStep("checkout")}>
                        Proceed to Checkout
                      </button>
                    </div>
                  </>
                )}
              </>
            )}

            {step === "checkout" && (
              <div className="gmm-checkout">
                <div className="gmm-checkout-summary">
                  {cart.map(c => (
                    <div key={c.id} className="gmm-co-item">
                      <span>{c.name} × {c.qty}</span>
                      <span>{fmt(c.price * c.qty)}</span>
                    </div>
                  ))}
                  <div className="gmm-co-total">
                    <span>Total</span>
                    <strong>{fmt(cartTotal)}</strong>
                  </div>
                </div>
                <div className="gmm-co-form">
                  <div className="g-form-group">
                    <label className="g-label">Your Name *</label>
                    <input className="g-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
                  </div>
                  <div className="g-form-group">
                    <label className="g-label">Phone (for delivery coordination)</label>
                    <input className="g-input" placeholder="+254 7XX XXX XXX" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} />
                  </div>
                  <div className="g-form-group">
                    <label className="g-label">Notes (delivery address, special requests)</label>
                    <textarea className="g-textarea" rows={3} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
                  </div>
                  <div className="gmm-co-notice">
                    <AlertCircle size={14} />
                    The supplier will confirm stock and contact you before payment is processed.
                  </div>
                </div>
                <div className="gmm-co-btns">
                  <button type="button" className="g-btn g-btn-outline" onClick={() => setStep("cart")}>Back</button>
                  <button type="button" className="g-btn g-btn-primary" onClick={handleCheckout} disabled={submitting || !form.name.trim()}>
                    {submitting ? "Placing order…" : "Place Order"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
