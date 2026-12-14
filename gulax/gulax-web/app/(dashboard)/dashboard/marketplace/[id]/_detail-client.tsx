"use client"

import { useState } from "react"
import Link from "next/link"
import {
  ShoppingCart, Minus, Plus, Shield, Tag, Package, CheckCircle, Star,
  Truck, Lock, Smartphone, Building2, Car, ChevronLeft, ChevronRight,
} from "lucide-react"
import { useCart } from "@/lib/cart-context"
import { CartDrawer } from "../_cart-drawer"
import "./detail.css"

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

const PAYMENT_ICONS = [
  { icon: <Smartphone size={12} aria-hidden="true" />, label: "M-Pesa" },
  { icon: <Smartphone size={12} aria-hidden="true" />, label: "Tigo" },
  { icon: <Smartphone size={12} aria-hidden="true" />, label: "Airtel" },
  { icon: <Building2 size={12} aria-hidden="true" />,  label: "Bank" },
  { icon: <Car size={12} aria-hidden="true" />,        label: "COD" },
]

const PRODUCT_KIND: Record<string, string> = {
  part: "Spare part",
  service: "Service",
  rental_equipment: "Equipment hire",
  equipment: "Equipment",
}

const RELATED_PER_PAGE = 5

function openCartDrawer() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("gulax:open-cart"))
  }
}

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
  const { add, cart, count, total } = useCart()
  const [qty, setQty] = useState(1)
  const [mainImg, setMainImg] = useState(p.thumbnail ?? (p.images[0] ?? null))
  const [imgFailed, setImgFailed] = useState(false)
  const [tab, setTab] = useState<"desc" | "specs" | "warranty">("desc")
  const [relPage, setRelPage] = useState(0)

  const inCart = cart.find(c => c.id === p.id)
  const soldOut = p.stock !== null && p.stock === 0
  const isLow = !soldOut && p.stock !== null && p.stock <= p.minStock
  const discount = p.comparePrice && p.comparePrice > p.price
    ? Math.round(100 - (p.price / p.comparePrice) * 100)
    : null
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

  const hasSpecs = Boolean(p.meta.specifications && Object.keys(p.meta.specifications).length > 0) || Boolean(p.weight)
  const hasWarranty = Boolean(p.meta.warranty || p.meta.warrantyType || p.meta.returnDays)
  const typeLabel = PRODUCT_KIND[p.productType] ?? "Marketplace item"

  const relPages = Math.max(1, Math.ceil(related.length / RELATED_PER_PAGE))
  const safeRelPage = Math.min(relPage, relPages - 1)
  const visibleRelated = related.slice(safeRelPage * RELATED_PER_PAGE, (safeRelPage + 1) * RELATED_PER_PAGE)

  return (
    <section className="g-card mktd" aria-label={p.name}>
      {/* Left: Compact Hero (Image + Identity + Buy Box) + Details Tabs */}
      <div className="mktd-left">
        <div className="mktd-hero">
          <div className="mktd-media-col">
            <div className={`mktd-media-frame${mainImg && !imgFailed ? " has-img" : ""}`}>
              {mainImg && !imgFailed ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={mainImg} alt={p.name} onError={() => setImgFailed(true)} />
              ) : (
                <div className="mktd-placeholder">
                  <Package size={40} aria-hidden="true" />
                  <span>{typeLabel}</span>
                </div>
              )}
              {discount && <span className="mktd-disc-badge">−{discount}%</span>}
              {soldOut && <div className="mktd-sold-overlay">Out of Stock</div>}
            </div>

            {allImages.length > 1 && (
              <div className="mktd-thumbs">
                {allImages.slice(0, 4).map((img, i) => (
                  <button
                    key={i}
                    type="button"
                    className={`mktd-thumb-btn${mainImg === img ? " is-on" : ""}`}
                    onClick={() => { setMainImg(img); setImgFailed(false) }}
                    aria-label={`View image ${i + 1}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={img} alt="" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="mktd-buy">
            <div className="mktd-chips">
              {p.brand && <span className="mktd-chip is-brand">{p.brand}</span>}
              {p.category && <span className="mktd-chip">{p.category}</span>}
              {p.isFeatured && <span className="mktd-chip is-feat"><Star size={10} fill="currentColor" aria-hidden="true" /> Featured</span>}
              {soldOut ? (
                <span className="mktd-chip is-out">Out of Stock</span>
              ) : isLow ? (
                <span className="mktd-chip is-low">Only {p.stock} {p.unit} left</span>
              ) : (
                <span className="mktd-chip is-ok">
                  <CheckCircle size={11} aria-hidden="true" />
                  In Stock{p.stock !== null ? ` · ${p.stock} ${p.unit}` : ""}
                </span>
              )}
            </div>

            <h2 className="mktd-title">{p.name}</h2>

            <div className="mktd-meta-line">
              {p.sku && <span><Tag size={11} aria-hidden="true" /> SKU: <strong>{p.sku}</strong></span>}
              <span>Unit: <strong>{p.unit}</strong></span>
              {p.supplierName && <span>Sold by <strong>{p.supplierName}</strong></span>}
              {p.meta.condition && <span>Condition: <strong style={{ textTransform: "capitalize" }}>{p.meta.condition}</strong></span>}
            </div>

            <div className="mktd-price-box">
              <span className="mktd-price">{fmt(p.price)}</span>
              {p.comparePrice && p.comparePrice > p.price && (
                <span className="mktd-old-price">{fmt(p.comparePrice)}</span>
              )}
              {savings > 0 && (
                <span className="mktd-savings">Save {fmt(savings)}</span>
              )}
            </div>

            <div className="mktd-actions">
              {!soldOut && (
                <div className="mktd-qty">
                  <button type="button" aria-label="Decrease quantity" onClick={() => setQty(q => Math.max(1, q - 1))} disabled={qty <= 1}>
                    <Minus size={14} />
                  </button>
                  <span>{qty}</span>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    onClick={() => setQty(q => (p.stock !== null ? Math.min(p.stock, q + 1) : q + 1))}
                    disabled={p.stock !== null && qty >= p.stock}
                  >
                    <Plus size={14} />
                  </button>
                </div>
              )}

              <button type="button" className="g-btn g-btn-primary mktd-add-btn" onClick={addToCart} disabled={soldOut}>
                <ShoppingCart size={15} />
                {soldOut ? "Out of Stock" : inCart ? `In Cart (${inCart.qty}) — Add More` : `Add ${qty > 1 ? `${qty} × ` : ""}to Cart`}
              </button>

              <button type="button" className="g-btn g-btn-outline" style={{ height: 40, minHeight: 40 }} onClick={openCartDrawer}>
                <ShoppingCart size={14} />
                Cart{count > 0 ? ` (${count} · ${fmt(total)})` : ""}
              </button>
            </div>

            <div className="mktd-pay-row">
              <span><Lock size={11} aria-hidden="true" /> Accepted:</span>
              {PAYMENT_ICONS.map(pi => (
                <span key={pi.label} className="mktd-pay-pill">{pi.icon} {pi.label}</span>
              ))}
            </div>
          </div>
        </div>

        {/* Description / Specs / Warranty Panel in Visible Viewport */}
        <div className="mktd-details-panel">
          <div className="mktd-tabbar" role="tablist" aria-label="Product details">
            <button type="button" role="tab" aria-selected={tab === "desc"} className={tab === "desc" ? "is-on" : ""} onClick={() => setTab("desc")}>
              Description
            </button>
            {hasSpecs && (
              <button type="button" role="tab" aria-selected={tab === "specs"} className={tab === "specs" ? "is-on" : ""} onClick={() => setTab("specs")}>
                Specifications
              </button>
            )}
            {hasWarranty && (
              <button type="button" role="tab" aria-selected={tab === "warranty"} className={tab === "warranty" ? "is-on" : ""} onClick={() => setTab("warranty")}>
                Warranty &amp; Returns
              </button>
            )}
          </div>

          <div className="mktd-tab-body" role="tabpanel">
            {tab === "desc" && (
              <>
                <p>{p.description || p.shortDesc || "No additional description recorded for this item."}</p>
                {p.tags.length > 0 && (
                  <div className="mktd-chips" style={{ marginTop: 10 }}>
                    {p.tags.map(t => <span key={t} className="mktd-chip">#{t}</span>)}
                  </div>
                )}
              </>
            )}

            {tab === "specs" && hasSpecs && (
              <dl className="mktd-specs-grid" style={{ margin: 0 }}>
                {Object.entries(p.meta.specifications ?? {}).map(([k, v]) => (
                  <div key={k} className="mktd-spec-cell">
                    <dt>{k.replace(/([A-Z])/g, " $1").trim()}</dt>
                    <dd>{String(v)}</dd>
                  </div>
                ))}
                {p.weight && <div className="mktd-spec-cell"><dt>Weight</dt><dd>{p.weight} kg</dd></div>}
                {p.sku && <div className="mktd-spec-cell"><dt>SKU</dt><dd>{p.sku}</dd></div>}
                {p.brand && <div className="mktd-spec-cell"><dt>Brand</dt><dd>{p.brand}</dd></div>}
                <div className="mktd-spec-cell"><dt>Unit</dt><dd>{p.unit}</dd></div>
              </dl>
            )}

            {tab === "warranty" && hasWarranty && (
              <div className="mktd-warr-grid">
                {p.meta.warranty && (
                  <div className="mktd-warr-item">
                    <Shield size={16} aria-hidden="true" />
                    <div><strong>Warranty</strong><div>{p.meta.warranty}{p.meta.warrantyType ? ` · ${p.meta.warrantyType}` : ""}</div></div>
                  </div>
                )}
                {p.meta.returnDays && (
                  <div className="mktd-warr-item">
                    <Truck size={16} aria-hidden="true" />
                    <div><strong>Returns</strong><div>{p.meta.returnDays}-day return window in original packaging</div></div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right Column: Related Parts Always Visible Above the Fold */}
      <aside className="mktd-right" aria-label="Related parts">
        <div className="mktd-rel-head">
          <h2>Related Parts</h2>
          <span className="mktd-chip">{related.length}</span>
        </div>

        {related.length === 0 ? (
          <div className="mktd-rel-empty">
            <Package size={26} aria-hidden="true" />
            <span>No other parts in this category yet.</span>
            <Link href="/dashboard/marketplace" className="g-btn g-btn-outline g-btn-sm">Browse all parts</Link>
          </div>
        ) : (
          <div className="mktd-rel-list">
            {visibleRelated.map(r => (
              <Link key={r.id} href={`/dashboard/marketplace/${r.id}`} className="mktd-rel-card">
                <div className={`mktd-rel-thumb${r.thumbnail ? " has-img" : ""}`}>
                  {r.thumbnail ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.thumbnail} alt={r.name} />
                  ) : (
                    <Package size={18} aria-hidden="true" />
                  )}
                </div>
                <div className="mktd-rel-info">
                  {r.brand && <div className="mktd-rel-brand">{r.brand}</div>}
                  <div className="mktd-rel-name">{r.name}</div>
                </div>
                <span className="mktd-rel-price">{fmt(r.price)}</span>
              </Link>
            ))}
          </div>
        )}

        <div className="mktd-rel-foot">
          <Link href="/dashboard/marketplace" className="g-btn g-btn-ghost g-btn-sm" style={{ paddingInline: 8 }}>
            All Marketplace
          </Link>
          {relPages > 1 && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <button
                type="button"
                className="g-btn g-btn-outline g-btn-sm"
                aria-label="Previous related parts"
                disabled={safeRelPage === 0}
                onClick={() => setRelPage(x => Math.max(0, x - 1))}
              >
                <ChevronLeft size={14} />
              </button>
              <span style={{ fontWeight: 700 }}>{safeRelPage + 1}/{relPages}</span>
              <button
                type="button"
                className="g-btn g-btn-outline g-btn-sm"
                aria-label="Next related parts"
                disabled={safeRelPage >= relPages - 1}
                onClick={() => setRelPage(x => Math.min(relPages - 1, x + 1))}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>
      </aside>

      <CartDrawer currency={currency} buyerName={buyerName} hideFab />
    </section>
  )
}
