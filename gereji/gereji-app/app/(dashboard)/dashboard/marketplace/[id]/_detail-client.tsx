"use client"

import { useState } from "react"
import Link from "next/link"
import {
  ShoppingCart, Minus, Plus, ChevronLeft, Shield,
  Tag, Package, CheckCircle, Star, Truck, Lock, RefreshCw,
  Smartphone, Building2, Car,
} from "lucide-react"
import { useCart } from "@/lib/cart-context"
import { CartDrawer } from "../_cart-drawer"

type Meta = {
  warranty?: string
  warrantyType?: string
  condition?: string
  returnDays?: number
  specifications?: Record<string, string>
}

export type DetailProduct = {
  id: string
  name: string
  description: string | null
  shortDesc: string | null
  sku: string | null
  brand: string | null
  category: string | null
  price: number
  comparePrice: number | null
  cost: number | null
  stock: number | null
  minStock: number
  unit: string
  weight: number | null
  thumbnail: string | null
  images: string[]
  tags: string[]
  meta: Meta
  supplierName: string | null
  isFeatured: boolean
  productType: string
}

export type RelatedProduct = {
  id: string; name: string; price: number; thumbnail: string | null; brand: string | null
}

function Stars({ n = 4.5 }: { n?: number }) {
  return (
    <div className="mkt2-stars">
      {[1, 2, 3, 4, 5].map(i => (
        <Star key={i} size={14}
          className={i <= Math.floor(n) ? "mkt2-star-full" : i - 0.5 <= n ? "mkt2-star-half" : "mkt2-star-empty"}
          fill={i <= Math.floor(n) ? "currentColor" : "none"}
        />
      ))}
      <span className="mkt2-star-label">4.5 · 28 reviews</span>
    </div>
  )
}

const PAYMENT_ICONS = [
  { icon: <Smartphone size={13} />, label: "M-Pesa" },
  { icon: <Smartphone size={13} />, label: "Tigo" },
  { icon: <Smartphone size={13} />, label: "Airtel" },
  { icon: <Building2 size={13} />,  label: "Bank" },
  { icon: <Car size={13} />,        label: "COD" },
]

export function DetailClient({
  product: p,
  related,
  currency,
  buyerName,
}: {
  product: DetailProduct
  related: RelatedProduct[]
  currency: string
  buyerName: string
}) {
  const { add, cart } = useCart()
  const [qty, setQty]         = useState(1)
  const [mainImg, setMainImg] = useState(p.thumbnail ?? (p.images[0] ?? null))
  const [tab, setTab]         = useState<"desc" | "specs" | "warranty">("desc")

  const inCart  = cart.find(c => c.id === p.id)
  const soldOut = p.stock !== null && p.stock === 0
  const isLow   = !soldOut && p.stock !== null && p.stock <= p.minStock
  const discount = p.comparePrice && p.comparePrice > p.price
    ? Math.round(100 - (p.price / p.comparePrice) * 100) : null
  const savings = p.comparePrice && p.comparePrice > p.price ? p.comparePrice - p.price : 0

  const fmt = (n: number) => new Intl.NumberFormat("en-TZ", {
    style: "currency", currency: currency || "TZS", maximumFractionDigits: 0,
  }).format(n)

  function addToCart() {
    if (soldOut) return
    for (let i = 0; i < qty; i++) {
      add({
        id: p.id, name: p.name, brand: p.brand, sku: p.sku, price: p.price,
        thumbnail: p.thumbnail, unit: p.unit, stock: p.stock,
        supplierName: p.supplierName, category: p.category,
      })
    }
  }

  const allImages = [p.thumbnail, ...p.images]
    .filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i) as string[]

  const hasSpecs = p.meta.specifications && Object.keys(p.meta.specifications).length > 0

  return (
    <div className="mkt2-detail-root">

      {/* ── Breadcrumb ─────────────────────────────────────── */}
      <nav className="mkt2-breadcrumb" aria-label="Breadcrumb">
        <Link href="/dashboard/marketplace" className="mkt2-bc-link">
          <ChevronLeft size={13} /> Marketplace
        </Link>
        {p.category && <><span className="mkt2-bc-sep">/</span><span className="mkt2-bc-cat">{p.category}</span></>}
        <span className="mkt2-bc-sep">/</span>
        <span className="mkt2-bc-cur">{p.name.length > 48 ? p.name.slice(0, 48) + "…" : p.name}</span>
      </nav>

      {/* ── Main product grid ─────────────────────────────── */}
      <div className="mkt2-detail-grid">

        {/* Left: images */}
        <div className="mkt2-detail-imgs">
          <div className="mkt2-detail-main-img">
            {mainImg
              ? <img src={mainImg} alt={p.name} className="mkt2-main-photo"
                  onError={e => { (e.target as HTMLImageElement).src = "" }} />
              : <div className="mkt2-main-placeholder"><Package size={80} /></div>
            }
            {discount && <span className="mkt2-detail-discount-badge">−{discount}%</span>}
            {soldOut && (
              <div className="mkt2-detail-soldout-overlay">Out of Stock</div>
            )}
          </div>

          {allImages.length > 1 && (
            <div className="mkt2-detail-thumbs">
              {allImages.map((img, i) => (
                <button key={i} type="button"
                  className={`mkt2-thumb-btn ${mainImg === img ? "active" : ""}`}
                  onClick={() => setMainImg(img)}
                  title={`View image ${i + 1}`}
                  aria-label={`View image ${i + 1}`}>
                  <img src={img} alt="" onError={e => { (e.target as HTMLImageElement).style.display = "none" }} />
                </button>
              ))}
            </div>
          )}

          {/* Trust badges */}
          <div className="mkt2-trust-badges">
            <div className="mkt2-trust-item"><Shield size={15} className="mkt2-trust-icon" /><span>Genuine<br />Products</span></div>
            <div className="mkt2-trust-item"><Truck  size={15} className="mkt2-trust-icon" /><span>Fast<br />Delivery</span></div>
            <div className="mkt2-trust-item"><Lock   size={15} className="mkt2-trust-icon" /><span>Secure<br />Checkout</span></div>
            <div className="mkt2-trust-item"><RefreshCw size={15} className="mkt2-trust-icon" /><span>Easy<br />Returns</span></div>
          </div>
        </div>

        {/* Right: info (sticky) */}
        <div className="mkt2-detail-info">

          {/* Category / brand / featured chips */}
          <div className="mkt2-detail-meta-row">
            {p.category && <span className="mkt2-detail-cat">{p.category}</span>}
            {p.brand    && <span className="mkt2-detail-brand">{p.brand}</span>}
            {p.isFeatured && <span className="mkt2-detail-featured"><Star size={10} fill="currentColor" /> Featured</span>}
          </div>

          {/* Product name */}
          <h1 className="mkt2-detail-name">{p.name}</h1>

          {/* Rating */}
          <Stars n={4.5} />

          {/* SKU */}
          {p.sku && (
            <div className="mkt2-detail-sku">
              <Tag size={11} /> SKU: <strong>{p.sku}</strong>
            </div>
          )}

          {/* Price block */}
          <div className="mkt2-detail-price-wrap">
            <div className="mkt2-detail-price-block">
              <span className="mkt2-detail-price">{fmt(p.price)}</span>
              {p.comparePrice && p.comparePrice > p.price && (
                <span className="mkt2-detail-old-price">{fmt(p.comparePrice)}</span>
              )}
              {discount && <span className="mkt2-detail-discount-pill">Save {discount}%</span>}
            </div>
            {savings > 0 && (
              <div className="mkt2-detail-savings">
                You save {fmt(savings)} on this item
              </div>
            )}
          </div>

          {/* Short description */}
          {p.shortDesc && <p className="mkt2-detail-short-desc">{p.shortDesc}</p>}

          {/* Stock status */}
          <div className="mkt2-detail-stock">
            {soldOut
              ? <span className="mkt2-detail-stock-out">Out of Stock</span>
              : isLow
              ? <span className="mkt2-detail-stock-low">Only {p.stock} {p.unit}s left — order soon</span>
              : <span className="mkt2-detail-stock-ok"><CheckCircle size={13} /> In Stock{p.stock !== null ? ` · ${p.stock} ${p.unit}s available` : ""}</span>
            }
          </div>

          {/* Unit / weight / condition row */}
          <div className="mkt2-detail-unit-row">
            <span>Unit: <strong>{p.unit}</strong></span>
            {p.weight && <span>Weight: <strong>{p.weight} kg</strong></span>}
            {p.meta.condition && <span>Condition: <strong className="mkt2-condition">{p.meta.condition}</strong></span>}
          </div>

          {/* Tags */}
          {p.tags.length > 0 && (
            <div className="mkt2-detail-tags">
              {p.tags.map(t => <span key={t} className="mkt2-detail-tag">{t}</span>)}
            </div>
          )}

          {/* Warranty highlight */}
          {p.meta.warranty && p.meta.warranty !== "N/A" && (
            <div className="mkt2-warranty-banner">
              <Shield size={18} className="mkt2-warranty-icon" />
              <div>
                <div className="mkt2-warranty-title">{p.meta.warranty} Warranty</div>
                {p.meta.warrantyType && <div className="mkt2-warranty-sub">{p.meta.warrantyType}</div>}
              </div>
            </div>
          )}

          {/* Qty + Add to Cart */}
          {!soldOut && (
            <div className="mkt2-detail-actions">
              <div className="mkt2-detail-qty">
                <button type="button" title="Decrease quantity" aria-label="Decrease quantity"
                  onClick={() => setQty(q => Math.max(1, q - 1))}><Minus size={14} /></button>
                <span className="mkt2-detail-qty-num">{qty}</span>
                <button type="button" title="Increase quantity" aria-label="Increase quantity"
                  onClick={() => setQty(q => q + 1)}><Plus size={14} /></button>
              </div>
              <button type="button"
                className={`mkt2-detail-add-btn ${inCart ? "mkt2-detail-add-btn-added" : ""}`}
                onClick={addToCart}>
                <ShoppingCart size={16} />
                {inCart
                  ? `In Cart (${inCart.qty}) — Add More`
                  : `Add ${qty > 1 ? qty + " × " : ""}to Cart`}
              </button>
            </div>
          )}

          {/* Accepted payments row */}
          <div className="mkt2-accepted-pay">
            <span className="mkt2-accepted-label">
              <Lock size={10} /> Accepted payments:
            </span>
            <div className="mkt2-pay-icons">
              {PAYMENT_ICONS.map(pi => (
                <span key={pi.label} className="mkt2-pay-icon-chip" title={pi.label}>
                  {pi.icon} {pi.label}
                </span>
              ))}
            </div>
          </div>

          {/* Supplier card */}
          {p.supplierName && (
            <div className="mkt2-supplier-card">
              <Package size={14} className="mkt2-supplier-icon" />
              <div>
                <div className="mkt2-supplier-label">Sold by</div>
                <div className="mkt2-supplier-name">{p.supplierName}</div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Tabs ─────────────────────────────────────────────── */}
      <div className="mkt2-tabs">
        <div className="mkt2-tab-bar">
          <button type="button" className={`mkt2-tab-btn ${tab === "desc" ? "active" : ""}`}
            onClick={() => setTab("desc")}>Description</button>
          {hasSpecs && (
            <button type="button" className={`mkt2-tab-btn ${tab === "specs" ? "active" : ""}`}
              onClick={() => setTab("specs")}>Specifications</button>
          )}
          {p.meta.warranty && (
            <button type="button" className={`mkt2-tab-btn ${tab === "warranty" ? "active" : ""}`}
              onClick={() => setTab("warranty")}>Warranty & Returns</button>
          )}
        </div>

        <div className="mkt2-tab-body">
          {tab === "desc" && (
            <div className="mkt2-tab-content mkt2-desc-content">
              {p.description
                ? <p>{p.description}</p>
                : p.shortDesc
                ? <p>{p.shortDesc}</p>
                : <p className="mkt2-no-content">No description available for this product.</p>
              }
            </div>
          )}
          {tab === "specs" && hasSpecs && (
            <div className="mkt2-tab-content">
              <table className="mkt2-specs-table">
                <tbody>
                  {Object.entries(p.meta.specifications!).map(([k, v]) => (
                    <tr key={k}>
                      <td className="mkt2-spec-key">{k.replace(/([A-Z])/g, " $1").replace(/^./, s => s.toUpperCase())}</td>
                      <td className="mkt2-spec-val">{String(v)}</td>
                    </tr>
                  ))}
                  {p.weight && <tr><td className="mkt2-spec-key">Weight</td><td className="mkt2-spec-val">{p.weight} kg</td></tr>}
                  {p.sku    && <tr><td className="mkt2-spec-key">SKU</td><td className="mkt2-spec-val">{p.sku}</td></tr>}
                  {p.brand  && <tr><td className="mkt2-spec-key">Brand</td><td className="mkt2-spec-val">{p.brand}</td></tr>}
                  <tr><td className="mkt2-spec-key">Unit</td><td className="mkt2-spec-val">{p.unit}</td></tr>
                </tbody>
              </table>
            </div>
          )}
          {tab === "warranty" && p.meta.warranty && (
            <div className="mkt2-tab-content">
              <div className="mkt2-warranty-block">
                <div className="mkt2-wb-row">
                  <Shield size={16} />
                  <div><strong>Warranty Period</strong><p>{p.meta.warranty}</p></div>
                </div>
                {p.meta.warrantyType && (
                  <div className="mkt2-wb-row">
                    <CheckCircle size={16} />
                    <div><strong>Warranty Type</strong><p>{p.meta.warrantyType}</p></div>
                  </div>
                )}
                {p.meta.condition && (
                  <div className="mkt2-wb-row">
                    <Package size={16} />
                    <div><strong>Condition</strong><p className="mkt2-condition">{p.meta.condition}</p></div>
                  </div>
                )}
                {p.meta.returnDays && (
                  <div className="mkt2-wb-row">
                    <Truck size={16} />
                    <div>
                      <strong>Returns</strong>
                      <p>{p.meta.returnDays}-day return window. Item must be in original packaging and unused.</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Related products ─────────────────────────────────── */}
      {related.length > 0 && (
        <div className="mkt2-related">
          <h2 className="mkt2-related-title">Related Parts</h2>
          <div className="mkt2-related-grid">
            {related.map(r => (
              <Link key={r.id} href={`/dashboard/marketplace/${r.id}`} className="mkt2-related-card">
                <div className="mkt2-related-img">
                  {r.thumbnail
                    ? <img src={r.thumbnail} alt={r.name}
                        onError={e => { (e.target as HTMLImageElement).style.display = "none" }} />
                    : <Package size={28} />
                  }
                </div>
                <div className="mkt2-related-info">
                  {r.brand && <div className="mkt2-related-brand">{r.brand}</div>}
                  <div className="mkt2-related-name">{r.name}</div>
                  <div className="mkt2-related-price">{fmt(r.price)}</div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Floating cart */}
      <CartDrawer currency={currency} buyerName={buyerName} />
    </div>
  )
}
