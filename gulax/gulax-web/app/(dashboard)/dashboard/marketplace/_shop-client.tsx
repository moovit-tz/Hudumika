"use client"

import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import {
  Check, ChevronLeft, ChevronRight, ExternalLink, Minus,
  Package, Plus, Search, ShieldCheck, ShoppingCart, SlidersHorizontal, Star, Tag, X,
} from "lucide-react"

function GridViewIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="7" height="7" x="3" y="3" rx="1" /><rect width="7" height="7" x="14" y="3" rx="1" /><rect width="7" height="7" x="14" y="14" rx="1" /><rect width="7" height="7" x="3" y="14" rx="1" />
    </svg>
  )
}
function RowsViewIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 6h13" /><path d="M8 12h13" /><path d="M8 18h13" /><path d="M3 6h.01" /><path d="M3 12h.01" /><path d="M3 18h.01" />
    </svg>
  )
}
import { useCart } from "@/lib/use-cart"
import { NumberInput } from "@/components/ui/number-input"
import "./marketplace.css"

export type ShopProduct = {
  id: string
  name: string
  shortDesc: string | null
  description?: string | null
  sku: string | null
  brand: string | null
  category: string | null
  categoryId: string | null
  price: number
  comparePrice: number | null
  stock: number | null
  unit: string
  thumbnail: string | null
  images: string
  tags: string
  meta: string
  supplierName: string | null
  isFeatured: boolean
}

export type ShopCategory = { id: string; name: string; count: number }

const DEFAULT_GRID_SIZE = 8
const ROW_HEIGHT_PX = 60
const ROW_HEAD_PX = 38

function parseTags(raw: string): string[] {
  try { return JSON.parse(raw) as string[] } catch { return [] }
}

function parseMeta(raw: string) {
  try { return JSON.parse(raw) as Record<string, unknown> } catch { return {} }
}

function pct(price: number, compare: number) {
  return Math.round(100 - (price / compare) * 100)
}

function openCartDrawer() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("gulax:open-cart"))
  }
}

function ProductCard({ p, fmt, onOpen }: {
  p: ShopProduct
  fmt: (n: number) => string
  onOpen: (p: ShopProduct) => void
}) {
  const { add, cart } = useCart()
  const [imgErr, setImgErr] = useState(false)
  const inCart = cart.find(c => c.id === p.id)
  const soldOut = p.stock !== null && p.stock === 0
  const discount = p.comparePrice && p.comparePrice > p.price ? pct(p.price, p.comparePrice) : null
  const meta = parseMeta(p.meta)
  const hasPhoto = Boolean(p.thumbnail && !imgErr)

  function addToCart(e: React.MouseEvent) {
    e.stopPropagation()
    if (soldOut) return
    add({
      id: p.id, name: p.name, brand: p.brand, sku: p.sku, price: p.price,
      thumbnail: p.thumbnail, unit: p.unit, stock: p.stock, supplierName: p.supplierName, category: p.category,
    })
  }

  return (
    <article className="mktv-card">
      <button type="button" className="mktv-card-open" onClick={() => onOpen(p)} aria-label={`Inspect ${p.name}`}>
        <div className={`mktv-card-top ${hasPhoto ? "has-img" : "no-img"}`}>
          {hasPhoto ? (
            <div className="mktv-card-photo-box">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.thumbnail!} alt={p.name} className="mktv-card-img" onError={() => setImgErr(true)} />
              <div className="mktv-top-badges">
                {discount && <span className="mktv-badge is-disc">−{discount}%</span>}
                {p.isFeatured && <span className="mktv-badge is-feat"><Star size={9} aria-hidden="true" /> Featured</span>}
                {soldOut && <span className="mktv-badge is-sold">Sold out</span>}
              </div>
            </div>
          ) : (
            <>
              <div className="mktv-card-brand-row">
                <span className="mktv-card-ic" aria-hidden="true"><Package size={14} /></span>
                <span className="mktv-brand-txt">{p.brand || p.category || "Auto Part"}</span>
              </div>
              <div className="mktv-top-badges">
                {discount && <span className="mktv-badge is-disc">−{discount}%</span>}
                {p.isFeatured && <span className="mktv-badge is-feat"><Star size={9} aria-hidden="true" /> Featured</span>}
                {soldOut && <span className="mktv-badge is-sold">Sold out</span>}
              </div>
            </>
          )}
        </div>

        <div className="mktv-card-body">
          {hasPhoto && (p.brand || p.category) && (
            <div className="mktv-card-cat">{[p.brand, p.category].filter(Boolean).join(" · ")}</div>
          )}
          {!hasPhoto && p.category && p.brand && (
            <div className="mktv-card-cat">{p.category}</div>
          )}
          <div className="mktv-card-name">{p.name}</div>
          {(p.shortDesc || p.description) && (
            <div className="mktv-card-desc">{p.shortDesc ?? p.description}</div>
          )}
          <div className="mktv-card-tags">
            {p.sku && <span className="mktv-tag"><Tag size={9} aria-hidden="true" /> {p.sku}</span>}
            {p.stock !== null && p.stock > 0 && p.stock <= 5 && (
              <span className="mktv-tag is-low">Only {p.stock} left</span>
            )}
            {typeof meta.warranty === "string" && (
              <span className="mktv-tag is-warr"><ShieldCheck size={10} aria-hidden="true" /> {meta.warranty}</span>
            )}
          </div>
        </div>
      </button>

      <div className="mktv-card-foot">
        <div className="mktv-price-col">
          <span className="mktv-price">{fmt(p.price)}</span>
          {p.comparePrice && p.comparePrice > p.price && (
            <span className="mktv-old-price">{fmt(p.comparePrice)}</span>
          )}
        </div>
        <button
          type="button"
          className={`g-btn g-btn-sm mktv-add-btn ${inCart ? "g-btn-outline" : "g-btn-primary"}`}
          onClick={addToCart}
          disabled={soldOut}
          aria-label={soldOut ? `${p.name} out of stock` : `Add ${p.name} to cart`}
        >
          {inCart ? <Check size={13} /> : <ShoppingCart size={13} />}
          {soldOut ? "Sold out" : inCart ? `In cart (${inCart.qty})` : "Add"}
        </button>
      </div>
    </article>
  )
}

function ProductRow({ p, fmt, onOpen }: {
  p: ShopProduct
  fmt: (n: number) => string
  onOpen: (p: ShopProduct) => void
}) {
  const { add, cart } = useCart()
  const [imgErr, setImgErr] = useState(false)
  const inCart = cart.find(c => c.id === p.id)
  const soldOut = p.stock !== null && p.stock === 0
  const discount = p.comparePrice && p.comparePrice > p.price ? pct(p.price, p.comparePrice) : null
  const hasPhoto = Boolean(p.thumbnail && !imgErr)

  function addToCart(e: React.MouseEvent) {
    e.stopPropagation()
    if (soldOut) return
    add({
      id: p.id, name: p.name, brand: p.brand, sku: p.sku, price: p.price,
      thumbnail: p.thumbnail, unit: p.unit, stock: p.stock, supplierName: p.supplierName, category: p.category,
    })
  }

  return (
    <div
      className="mktv-row"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(p)}
      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(p) } }}
      aria-label={`Inspect ${p.name}`}
    >
      <div className="mktv-row-part">
        <div className={`mktv-row-thumb${hasPhoto ? " has-img" : ""}`}>
          {hasPhoto ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.thumbnail!} alt="" onError={() => setImgErr(true)} />
          ) : (
            <Package size={16} aria-hidden="true" />
          )}
        </div>
        <div className="mktv-row-txt">
          <div className="mktv-row-title-line">
            {p.brand && <span className="mktv-row-brand">{p.brand}</span>}
            <strong className="mktv-row-name">{p.name}</strong>
            {p.isFeatured && <span className="mktv-badge is-feat"><Star size={9} aria-hidden="true" /></span>}
            {discount && <span className="mktv-badge is-disc">−{discount}%</span>}
          </div>
          {(p.shortDesc || p.description) && (
            <div className="mktv-row-sub">{p.shortDesc ?? p.description}</div>
          )}
        </div>
      </div>

      <div className="mktv-row-sku">{p.sku || "—"}</div>
      <div className="mktv-row-cat">{p.category || "Uncategorised"}</div>

      <div className="mktv-row-stock">
        {soldOut ? (
          <span className="mktv-tag">Out of stock</span>
        ) : p.stock === null ? (
          <span className="mktv-tag">{p.unit}</span>
        ) : p.stock <= 5 ? (
          <span className="mktv-tag is-low">Only {p.stock} left</span>
        ) : (
          <span className="mktv-tag is-warr">{p.stock} {p.unit}</span>
        )}
      </div>

      <div className="mktv-row-price">
        <strong>{fmt(p.price)}</strong>
        {p.comparePrice && p.comparePrice > p.price && (
          <small>{fmt(p.comparePrice)}</small>
        )}
      </div>

      <div className="mktv-row-act">
        <button
          type="button"
          className={`g-btn g-btn-sm mktv-add-btn ${inCart ? "g-btn-outline" : "g-btn-primary"}`}
          onClick={addToCart}
          disabled={soldOut}
          aria-label={soldOut ? `${p.name} out of stock` : `Add ${p.name} to cart`}
        >
          {inCart ? <Check size={13} /> : <ShoppingCart size={13} />}
          {soldOut ? "Sold out" : inCart ? `In cart (${inCart.qty})` : "Add"}
        </button>
      </div>
    </div>
  )
}

function visiblePages(current: number, total: number): Array<number | "..."> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i)
  const pages: Array<number | "..."> = [0]
  if (current > 2) pages.push("...")
  const start = Math.max(1, current - 1)
  const end = Math.min(total - 2, current + 1)
  for (let i = start; i <= end; i++) pages.push(i)
  if (current < total - 3) pages.push("...")
  pages.push(total - 1)
  return pages
}

export function ShopClient({
  products,
  categories,
  currency,
}: {
  products: ShopProduct[]
  categories: ShopCategory[]
  currency: string
}) {
  const fmt = useMemo(
    () => (n: number) => new Intl.NumberFormat("en-KE", {
      style: "currency", currency: currency || "TZS", maximumFractionDigits: 0,
    }).format(n),
    [currency],
  )

  const maxPrice = Math.max(...products.map(p => p.price), 100000)
  const allBrands = useMemo(() => {
    const m = new Map<string, number>()
    products.forEach(p => { if (p.brand) m.set(p.brand, (m.get(p.brand) ?? 0) + 1) })
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, 16)
  }, [products])

  const [query, setQuery] = useState("")
  const [selCats, setSelCats] = useState<string[]>([])
  const [selBrands, setSelBrands] = useState<string[]>([])
  const [priceRange, setPriceRange] = useState<[number, number]>([0, maxPrice])
  const [inStockOnly, setInStockOnly] = useState(false)
  const [sort, setSort] = useState<"featured" | "price-asc" | "price-desc" | "name">("featured")
  const [viewMode, setViewMode] = useState<"grid" | "rows">("grid")
  const [page, setPage] = useState(0)

  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null)
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

  const [filtersOpen, setFiltersOpen] = useState(false)
  const [selected, setSelected] = useState<ShopProduct | null>(null)
  const [modalQty, setModalQty] = useState(1)

  const { add, cart, count, total } = useCart()

  useEffect(() => {
    if (!stageEl) return
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (!rect) return
      setStageSize({ w: rect.width, h: rect.height })
    })
    ro.observe(stageEl)
    return () => ro.disconnect()
  }, [stageEl])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFiltersOpen(false)
        setSelected(null)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    let list = products.filter(p => {
      const matchQ = !q ||
        p.name.toLowerCase().includes(q) ||
        (p.sku ?? "").toLowerCase().includes(q) ||
        (p.brand ?? "").toLowerCase().includes(q) ||
        parseTags(p.tags).some(t => t.toLowerCase().includes(q))
      const matchC = selCats.length === 0 || (p.categoryId !== null && selCats.includes(p.categoryId))
      const matchB = selBrands.length === 0 || (p.brand !== null && selBrands.includes(p.brand))
      const matchP = p.price >= priceRange[0] && p.price <= priceRange[1]
      const matchS = !inStockOnly || (p.stock === null || p.stock > 0)
      return matchQ && matchC && matchB && matchP && matchS
    })
    if (sort === "price-asc") list = [...list].sort((a, b) => a.price - b.price)
    if (sort === "price-desc") list = [...list].sort((a, b) => b.price - a.price)
    if (sort === "name") list = [...list].sort((a, b) => a.name.localeCompare(b.name))
    if (sort === "featured") list = [...list].sort((a, b) => (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0))
    return list
  }, [products, query, selCats, selBrands, priceRange, inStockOnly, sort])

  const gridCols = stageSize.w > 0
    ? stageSize.w >= 1020 ? 4 : stageSize.w >= 720 ? 3 : stageSize.w >= 460 ? 2 : 1
    : 4
  const gridRows = stageSize.h > 0
    ? Math.max(1, Math.min(2, Math.floor((stageSize.h - 12) / 215)))
    : 2
  const rowsPerPage = stageSize.h > 0
    ? Math.max(3, Math.floor((stageSize.h - ROW_HEAD_PX - 26) / ROW_HEIGHT_PX))
    : 8
  const pageSize = viewMode === "rows" ? rowsPerPage : Math.max(DEFAULT_GRID_SIZE > 0 ? gridCols * gridRows : 4, 2)

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, pageCount - 1)
  const pageItems = filtered.slice(safePage * pageSize, (safePage + 1) * pageSize)

  const filterBadgeCount =
    selCats.length + selBrands.length + (inStockOnly ? 1 : 0) + (priceRange[0] > 0 || priceRange[1] < maxPrice ? 1 : 0)
  const hasFilters = filterBadgeCount > 0 || Boolean(query.trim())

  function clearAll() {
    setQuery("")
    setSelCats([])
    setSelBrands([])
    setPriceRange([0, maxPrice])
    setInStockOnly(false)
    setPage(0)
  }

  function toggleCat(id: string) {
    setSelCats(prev => (prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]))
    setPage(0)
  }

  function toggleBrand(b: string) {
    setSelBrands(prev => (prev.includes(b) ? prev.filter(x => x !== b) : [...prev, b]))
    setPage(0)
  }

  function openProduct(p: ShopProduct) {
    setModalQty(1)
    setSelected(p)
  }

  const singleCatValue = selCats.length === 1 ? selCats[0] : selCats.length === 0 ? "" : "__multi__"

  const modalPortal = typeof document !== "undefined" && (filtersOpen || selected)
    ? createPortal(
      <>
        {filtersOpen && (
          <div className="g-modal-backdrop" style={{ zIndex: 1100 }} onMouseDown={e => { if (e.target === e.currentTarget) setFiltersOpen(false) }}>
            <div className="g-modal mktv-modal" role="dialog" aria-modal="true" aria-label="Marketplace filters">
              <div className="g-modal-header">
                <div className="g-modal-title"><SlidersHorizontal size={16} /> Filter Parts Catalogue</div>
                <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setFiltersOpen(false)} aria-label="Close filters">
                  <X size={15} />
                </button>
              </div>
              <div className="mktv-modal-body">
                <div>
                  <div className="mktv-fsec-title">Categories</div>
                  <div className="mktv-fgrid">
                    {categories.map(c => {
                      const on = selCats.includes(c.id)
                      return (
                        <button key={c.id} type="button" className={`mktv-fchip${on ? " is-on" : ""}`} onClick={() => toggleCat(c.id)}>
                          <span>{c.name}</span>
                          <small>{c.count}</small>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {allBrands.length > 0 && (
                  <div>
                    <div className="mktv-fsec-title">Brands</div>
                    <div className="mktv-fgrid">
                      {allBrands.map(([brand, cnt]) => {
                        const on = selBrands.includes(brand)
                        return (
                          <button key={brand} type="button" className={`mktv-fchip${on ? " is-on" : ""}`} onClick={() => toggleBrand(brand)}>
                            <span>{brand}</span>
                            <small>{cnt}</small>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <div className="mktv-fsec-title">Price range ({currency})</div>
                  <div className="mktv-price-row">
                    <NumberInput
                      className="g-input"
                      aria-label="Minimum price"
                      min={0}
                      max={priceRange[1]}
                      value={priceRange[0]}
                      onChange={e => { setPriceRange([Math.max(0, Number(e.target.value)), priceRange[1]]); setPage(0) }}
                    />
                    <span style={{ color: "var(--g-text-muted)" }}>—</span>
                    <NumberInput
                      className="g-input"
                      aria-label="Maximum price"
                      min={priceRange[0]}
                      max={maxPrice}
                      value={priceRange[1]}
                      onChange={e => { setPriceRange([priceRange[0], Math.min(maxPrice, Number(e.target.value) || maxPrice)]); setPage(0) }}
                    />
                  </div>
                </div>

                <label className="mktv-stock-toggle" htmlFor="mktv-instock">
                  <span>Show in-stock parts only</span>
                  <input
                    id="mktv-instock"
                    type="checkbox"
                    checked={inStockOnly}
                    onChange={e => { setInStockOnly(e.target.checked); setPage(0) }}
                  />
                </label>
              </div>
              <div className="mktv-modal-foot">
                <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={clearAll}>Clear all</button>
                <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setFiltersOpen(false)}>
                  Show {filtered.length} product{filtered.length === 1 ? "" : "s"}
                </button>
              </div>
            </div>
          </div>
        )}

        {selected && (() => {
          const soldOut = selected.stock !== null && selected.stock === 0
          const inCart = cart.find(c => c.id === selected.id)
          const meta = parseMeta(selected.meta)
          const specs = meta.specifications && typeof meta.specifications === "object"
            ? Object.entries(meta.specifications as Record<string, string>)
            : []
          return (
            <div className="g-modal-backdrop" style={{ zIndex: 1100 }} onMouseDown={e => { if (e.target === e.currentTarget) setSelected(null) }}>
              <div className="g-modal mktv-modal is-detail" role="dialog" aria-modal="true" aria-label={selected.name}>
                <div className="g-modal-header">
                  <div className="g-modal-title"><Package size={16} /> {[selected.brand, selected.category].filter(Boolean).join(" · ") || "Part Details"}</div>
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setSelected(null)} aria-label="Close part details">
                    <X size={15} />
                  </button>
                </div>

                <div className="mktv-modal-body">
                  <div className="mktv-detail-head">
                    <div className={`mktv-detail-media${selected.thumbnail ? " has-img" : ""}`}>
                      {selected.thumbnail ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={selected.thumbnail} alt={selected.name} />
                      ) : (
                        <Package size={36} />
                      )}
                    </div>
                    <div>
                      <div className="mktv-card-tags" style={{ paddingTop: 0, marginBottom: 4 }}>
                        {selected.sku && <span className="mktv-tag"><Tag size={10} /> {selected.sku}</span>}
                        {selected.stock !== null && (
                          <span className={`mktv-tag${soldOut ? "" : selected.stock <= 5 ? " is-low" : " is-warr"}`}>
                            {soldOut ? "Out of stock" : `${selected.stock} ${selected.unit} available`}
                          </span>
                        )}
                        {typeof meta.warranty === "string" && (
                          <span className="mktv-tag is-warr"><ShieldCheck size={10} /> {meta.warranty}</span>
                        )}
                      </div>
                      <h2 className="mktv-detail-title">{selected.name}</h2>
                      <p className="mktv-detail-desc">
                        {selected.description || selected.shortDesc || "OEM / workshop-grade spare part ready for dispatch."}
                      </p>
                      {selected.supplierName && (
                        <div style={{ marginTop: 8, fontSize: 12, color: "var(--g-text-muted)" }}>
                          Supplied by <strong>{selected.supplierName}</strong>
                        </div>
                      )}
                    </div>
                  </div>

                  {specs.length > 0 && (
                    <div>
                      <div className="mktv-fsec-title">Specifications</div>
                      <div className="mktv-fgrid">
                        {specs.map(([k, v]) => (
                          <span key={k} className="mktv-chip"><strong>{k}:</strong> {v}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="mktv-modal-foot">
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span className="mktv-price" style={{ fontSize: 18 }}>{fmt(selected.price)}</span>
                    <div className="mktv-qty-box">
                      <button type="button" onClick={() => setModalQty(q => Math.max(1, q - 1))} disabled={soldOut || modalQty <= 1} aria-label="Decrease quantity">
                        <Minus size={13} />
                      </button>
                      <span>{modalQty}</span>
                      <button
                        type="button"
                        onClick={() => setModalQty(q => selected.stock !== null ? Math.min(selected.stock, q + 1) : q + 1)}
                        disabled={soldOut || (selected.stock !== null && modalQty >= selected.stock)}
                        aria-label="Increase quantity"
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <Link href={`/dashboard/marketplace/${selected.id}`} className="g-btn g-btn-outline g-btn-sm">
                      <ExternalLink size={13} /> Full page
                    </Link>
                    <button
                      type="button"
                      className="g-btn g-btn-primary g-btn-sm"
                      disabled={soldOut}
                      onClick={() => {
                        for (let i = 0; i < modalQty; i++) {
                          add({
                            id: selected.id, name: selected.name, brand: selected.brand, sku: selected.sku,
                            price: selected.price, thumbnail: selected.thumbnail, unit: selected.unit,
                            stock: selected.stock, supplierName: selected.supplierName, category: selected.category,
                          })
                        }
                        setSelected(null)
                      }}
                    >
                      <ShoppingCart size={13} /> {soldOut ? "Sold out" : inCart ? `Add ${modalQty} more` : "Add to cart"}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )
        })()}
      </>,
      document.body,
    )
    : null

  return (
    <section className="g-card mktv" aria-label="Parts Marketplace">
      {/* Unified Toolbar */}
      <div className="mktv-bar">
        <div className="mktv-search-box">
          <Search size={14} className="mktv-search-ic" aria-hidden="true" />
          <input
            className="g-input"
            placeholder="Search parts, brand, SKU…"
            aria-label="Search parts, brand, or SKU"
            value={query}
            onChange={e => { setQuery(e.target.value); setPage(0) }}
          />
          {query && (
            <button type="button" className="mktv-search-clr" onClick={() => { setQuery(""); setPage(0) }} aria-label="Clear search">
              <X size={13} />
            </button>
          )}
        </div>

        <div className="mktv-bar-controls">
          <select
            className="g-select mktv-cat-select"
            aria-label="Filter by category"
            value={singleCatValue}
            onChange={e => {
              const v = e.target.value
              if (v === "__multi__") return
              setSelCats(v ? [v] : [])
              setPage(0)
            }}
          >
            <option value="">All Categories</option>
            {selCats.length > 1 && <option value="__multi__">{selCats.length} categories selected</option>}
            {categories.map(c => (
              <option key={c.id} value={c.id}>{c.name} ({c.count})</option>
            ))}
          </select>

          <button type="button" className="g-btn g-btn-outline" onClick={() => setFiltersOpen(true)}>
            <SlidersHorizontal size={14} />
            Filters
            {filterBadgeCount > 0 && <span className="mktv-filter-badge">{filterBadgeCount}</span>}
          </button>

          <select
            className="g-select mktv-sort-select"
            aria-label="Sort products"
            value={sort}
            onChange={e => { setSort(e.target.value as typeof sort); setPage(0) }}
          >
            <option value="featured">Featured First</option>
            <option value="price-asc">Price: Low to High</option>
            <option value="price-desc">Price: High to Low</option>
            <option value="name">Name A–Z</option>
          </select>

          <div className="mktv-view-seg" role="group" aria-label="Layout view">
            <button
              type="button"
              className={viewMode === "grid" ? "is-on" : ""}
              aria-pressed={viewMode === "grid"}
              onClick={() => { setViewMode("grid"); setPage(0) }}
              title="Grid view"
            >
              <GridViewIcon size={14} /> <span>Grid</span>
            </button>
            <button
              type="button"
              className={viewMode === "rows" ? "is-on" : ""}
              aria-pressed={viewMode === "rows"}
              onClick={() => { setViewMode("rows"); setPage(0) }}
              title="Rows view"
            >
              <RowsViewIcon size={14} /> <span>Rows</span>
            </button>
          </div>

          <button type="button" className="g-btn g-btn-primary mktv-cart-btn" onClick={openCartDrawer}>
            <ShoppingCart size={14} />
            Cart {count > 0 ? `(${count})` : ""}
            {count > 0 && <span className="mktv-cart-pill">{fmt(total)}</span>}
          </button>
        </div>
      </div>

      {/* Optional Active Filter Chips */}
      {hasFilters && (
        <div className="mktv-chips">
          {selCats.map(id => {
            const cat = categories.find(c => c.id === id)
            return cat ? (
              <span key={id} className="mktv-chip">
                {cat.name}
                <button type="button" onClick={() => toggleCat(id)} aria-label={`Remove ${cat.name}`}><X size={11} /></button>
              </span>
            ) : null
          })}
          {selBrands.map(b => (
            <span key={b} className="mktv-chip">
              {b}
              <button type="button" onClick={() => toggleBrand(b)} aria-label={`Remove ${b}`}><X size={11} /></button>
            </span>
          ))}
          {inStockOnly && (
            <span className="mktv-chip">
              In stock only
              <button type="button" onClick={() => { setInStockOnly(false); setPage(0) }} aria-label="Remove stock filter"><X size={11} /></button>
            </span>
          )}
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" style={{ height: 24, padding: "0 8px", fontSize: 11.5 }} onClick={clearAll}>
            Clear all
          </button>
        </div>
      )}

      {/* Paginated Grid or Rows Stage (zero scrolling) */}
      <div className="mktv-stage" ref={setStageEl}>
        {pageItems.length === 0 ? (
          <div className="mkt2-empty" style={{ flex: 1 }}>
            <Package size={48} className="mkt2-empty-icon" />
            <div className="mkt2-empty-title">No parts found</div>
            <p className="mkt2-empty-sub">Adjust your search or clear active filters.</p>
            {hasFilters && <button type="button" className="g-btn g-btn-outline" onClick={clearAll}>Clear Filters</button>}
          </div>
        ) : viewMode === "grid" ? (
          <div
            className="mktv-grid"
            style={{
              gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${gridRows}, minmax(0, 1fr))`,
            }}
          >
            {pageItems.map(p => <ProductCard key={p.id} p={p} fmt={fmt} onOpen={openProduct} />)}
          </div>
        ) : (
          <div className="mktv-rows" role="list" aria-label="Parts list">
            <div className="mktv-rows-head" aria-hidden="true">
              <span>Part</span>
              <span>SKU</span>
              <span>Category</span>
              <span>Stock</span>
              <span>Price</span>
              <span />
            </div>
            <div className="mktv-rows-body">
              {pageItems.map(p => <ProductRow key={p.id} p={p} fmt={fmt} onOpen={openProduct} />)}
            </div>
          </div>
        )}
      </div>

      {/* Pagination Footer */}
      <footer className="mktv-foot">
        <span>
          {filtered.length === 0
            ? "0 parts"
            : `Showing ${safePage * pageSize + 1}–${Math.min(filtered.length, (safePage + 1) * pageSize)} of ${filtered.length} parts`}
        </span>
        {pageCount > 1 && (
          <div className="mktv-pager">
            <button
              type="button"
              className="mktv-pg-btn"
              disabled={safePage === 0}
              onClick={() => setPage(p => Math.max(0, p - 1))}
              aria-label="Previous page"
            >
              <ChevronLeft size={14} /> Prev
            </button>
            {visiblePages(safePage, pageCount).map((entry, idx) =>
              entry === "..." ? (
                <span key={`e-${idx}`} className="mktv-pg-ellipsis">…</span>
              ) : (
                <button
                  key={entry}
                  type="button"
                  className={`mktv-pg-btn${entry === safePage ? " is-on" : ""}`}
                  onClick={() => setPage(entry)}
                  aria-label={`Page ${entry + 1}`}
                  aria-current={entry === safePage ? "page" : undefined}
                >
                  {entry + 1}
                </button>
              ),
            )}
            <button
              type="button"
              className="mktv-pg-btn"
              disabled={safePage >= pageCount - 1}
              onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))}
              aria-label="Next page"
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        )}
      </footer>

      {modalPortal}
    </section>
  )
}
