"use client"

import { useState, useMemo, useCallback } from "react"
import Link from "next/link"
import {
  Search, X, SlidersHorizontal, Star, ShoppingCart, Package,
  Tag, ChevronDown, ChevronUp, CheckSquare, Square, TrendingDown,
} from "lucide-react"
import { useCart } from "@/lib/use-cart"
import { Glyph } from "@/components/ui/glyph"
import { NumberInput } from "@/components/ui/number-input"

export type ShopProduct = {
  id: string
  name: string
  shortDesc: string | null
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

function parseTags(raw: string): string[] {
  try { return JSON.parse(raw) as string[] } catch { return [] }
}
function parseMeta(raw: string) {
  try { return JSON.parse(raw) as Record<string, unknown> } catch { return {} }
}

function pct(price: number, compare: number) {
  return Math.round(100 - (price / compare) * 100)
}

function ProductCard({ p, fmt }: { p: ShopProduct; fmt: (n: number) => string }) {
  const { add, cart } = useCart()
  const [imgErr, setImgErr] = useState(false)
  const inCart = cart.find(c => c.id === p.id)
  const soldOut = p.stock !== null && p.stock === 0
  const discount = p.comparePrice && p.comparePrice > p.price ? pct(p.price, p.comparePrice) : null
  const meta = parseMeta(p.meta)

  function addToCart(e: React.MouseEvent) {
    e.preventDefault(); e.stopPropagation()
    if (soldOut) return
    add({ id: p.id, name: p.name, brand: p.brand, sku: p.sku, price: p.price, thumbnail: p.thumbnail, unit: p.unit, stock: p.stock, supplierName: p.supplierName, category: p.category })
  }

  return (
    <Link href={`/dashboard/marketplace/${p.id}`} className="mkt2-card">
      <div className="mkt2-card-img-wrap">
        {p.thumbnail && !imgErr
          ? <img src={p.thumbnail} alt={p.name} className="mkt2-card-img" onError={() => setImgErr(true)} />
          : <div className="mkt2-card-img-placeholder"><Package size={40} /></div>
        }
        {discount && <span className="mkt2-discount-badge">−{discount}%</span>}
        {p.isFeatured && <span className="mkt2-featured-badge"><Star size={9} /> Featured</span>}
        {soldOut && <div className="mkt2-soldout-overlay">Out of Stock</div>}
        {inCart && <span className="mkt2-in-cart-badge">In Cart ✓</span>}
      </div>

      <div className="mkt2-card-body">
        {p.brand && <div className="mkt2-card-brand">{p.brand}</div>}
        <div className="mkt2-card-name">{p.name}</div>
        {p.shortDesc && <div className="mkt2-card-desc">{p.shortDesc.slice(0, 72)}{p.shortDesc.length > 72 ? "…" : ""}</div>}

        <div className="mkt2-card-specs">
          {p.sku && <span className="mkt2-spec-tag"><Tag size={9} /> {p.sku}</span>}
          {p.stock !== null && p.stock > 0 && p.stock <= 5 && <span className="mkt2-low-stock-tag">Only {p.stock} left</span>}
          {typeof meta.warranty === "string" && <span className="mkt2-warranty-tag"><Glyph name="ShieldCheck" size={13} /> {meta.warranty}</span>}
        </div>

        <div className="mkt2-card-price-row">
          <div>
            <span className="mkt2-price">{fmt(p.price)}</span>
            {p.comparePrice && <span className="mkt2-old-price">{fmt(p.comparePrice)}</span>}
          </div>
          <button
            type="button"
            className={`mkt2-add-btn ${soldOut ? "mkt2-add-btn-disabled" : inCart ? "mkt2-add-btn-active" : ""}`}
            onClick={addToCart}
            disabled={soldOut}
            aria-label={soldOut ? "Out of stock" : "Add to cart"}
          >
            <ShoppingCart size={13} />
            {soldOut ? "Sold Out" : inCart ? "Added" : "Add"}
          </button>
        </div>
      </div>
    </Link>
  )
}

function PriceSlider({ min, max, value, onChange }: { min: number; max: number; value: [number, number]; onChange: (v: [number, number]) => void }) {
  const fmt = (n: number) => n.toLocaleString()
  return (
    <div className="mkt2-price-range">
      <div className="mkt2-price-inputs">
        <NumberInput className="mkt2-price-input" value={value[0]} min={min} max={value[1] - 1}
          onChange={e => onChange([Math.max(min, Number(e.target.value)), value[1]])} />
        <span>—</span>
        <NumberInput className="mkt2-price-input" value={value[1]} min={value[0] + 1} max={max}
          onChange={e => onChange([value[0], Math.min(max, Number(e.target.value))])} />
      </div>
      <div className="mkt2-price-display">{fmt(value[0])} — {fmt(value[1])}</div>
    </div>
  )
}

function SidebarSection({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="mkt2-sb-section">
      <button type="button" className="mkt2-sb-heading" onClick={() => setOpen(!open)}>
        {title}
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && <div className="mkt2-sb-body">{children}</div>}
    </div>
  )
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
  const fmt = useCallback((n: number) => new Intl.NumberFormat("en-KE", {
    style: "currency", currency: currency || "TZS", maximumFractionDigits: 0,
  }).format(n), [currency])

  const maxPrice = Math.max(...products.map(p => p.price), 100000)
  const allBrands = useMemo(() => {
    const m = new Map<string, number>()
    products.forEach(p => { if (p.brand) m.set(p.brand, (m.get(p.brand) ?? 0) + 1) })
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, 16)
  }, [products])

  const [query, setQuery]           = useState("")
  const [selCats, setSelCats]       = useState<string[]>([])
  const [selBrands, setSelBrands]   = useState<string[]>([])
  const [priceRange, setPriceRange] = useState<[number, number]>([0, maxPrice])
  const [inStockOnly, setInStockOnly] = useState(false)
  const [sort, setSort]             = useState<"featured" | "price-asc" | "price-desc" | "name">("featured")
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const { count } = useCart()

  const filtered = useMemo(() => {
    const q = query.toLowerCase()
    let list = products.filter(p => {
      const matchQ = !q || p.name.toLowerCase().includes(q) || (p.sku ?? "").toLowerCase().includes(q) || (p.brand ?? "").toLowerCase().includes(q) || parseTags(p.tags).some(t => t.toLowerCase().includes(q))
      const matchC = selCats.length === 0 || (p.categoryId !== null && selCats.includes(p.categoryId))
      const matchB = selBrands.length === 0 || (p.brand !== null && selBrands.includes(p.brand))
      const matchP = p.price >= priceRange[0] && p.price <= priceRange[1]
      const matchS = !inStockOnly || (p.stock === null || p.stock > 0)
      return matchQ && matchC && matchB && matchP && matchS
    })
    if (sort === "price-asc")  list = [...list].sort((a, b) => a.price - b.price)
    if (sort === "price-desc") list = [...list].sort((a, b) => b.price - a.price)
    if (sort === "name")       list = [...list].sort((a, b) => a.name.localeCompare(b.name))
    if (sort === "featured")   list = [...list].sort((a, b) => (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0))
    return list
  }, [products, query, selCats, selBrands, priceRange, inStockOnly, sort])

  const hasFilters = selCats.length > 0 || selBrands.length > 0 || priceRange[0] > 0 || priceRange[1] < maxPrice || inStockOnly || query

  function clearAll() {
    setQuery(""); setSelCats([]); setSelBrands([]); setPriceRange([0, maxPrice]); setInStockOnly(false)
  }

  function toggleCat(id: string) {
    setSelCats(prev => prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id])
  }
  function toggleBrand(b: string) {
    setSelBrands(prev => prev.includes(b) ? prev.filter(x => x !== b) : [...prev, b])
  }

  const sidebar = (
    <aside className="mkt2-sidebar">
      {/* Search */}
      <div className="mkt2-sb-section mkt2-sb-search">
        <div className="mkt2-search-wrap">
          <Search size={14} className="mkt2-search-icon" />
          <input className="mkt2-search" placeholder="Search parts, brand, SKU…" value={query} onChange={e => setQuery(e.target.value)} />
          {query && <button type="button" className="mkt2-search-clear" onClick={() => setQuery("")} aria-label="Clear"><X size={12} /></button>}
        </div>
      </div>

      {hasFilters && (
        <div className="mkt2-sb-section">
          <button type="button" className="mkt2-clear-filters" onClick={clearAll}>
            <X size={12} /> Clear all filters
          </button>
        </div>
      )}

      {/* Categories */}
      <SidebarSection title="Category">
        {categories.map(c => {
          const active = selCats.includes(c.id)
          return (
            <button key={c.id} type="button" className={`mkt2-sb-check ${active ? "active" : ""}`} onClick={() => toggleCat(c.id)}>
              {active ? <CheckSquare size={14} className="mkt2-check-icon active" /> : <Square size={14} className="mkt2-check-icon" />}
              <span className="mkt2-sb-check-label">{c.name}</span>
              <span className="mkt2-sb-count">{c.count}</span>
            </button>
          )
        })}
      </SidebarSection>

      {/* Brands */}
      {allBrands.length > 0 && (
        <SidebarSection title="Brand">
          {allBrands.map(([brand, cnt]) => {
            const active = selBrands.includes(brand)
            return (
              <button key={brand} type="button" className={`mkt2-sb-check ${active ? "active" : ""}`} onClick={() => toggleBrand(brand)}>
                {active ? <CheckSquare size={14} className="mkt2-check-icon active" /> : <Square size={14} className="mkt2-check-icon" />}
                <span className="mkt2-sb-check-label">{brand}</span>
                <span className="mkt2-sb-count">{cnt}</span>
              </button>
            )
          })}
        </SidebarSection>
      )}

      {/* Price */}
      <SidebarSection title="Price Range">
        <PriceSlider min={0} max={maxPrice} value={priceRange} onChange={setPriceRange} />
      </SidebarSection>

      {/* Availability */}
      <SidebarSection title="Availability">
        <button type="button" className={`mkt2-sb-check ${inStockOnly ? "active" : ""}`} onClick={() => setInStockOnly(!inStockOnly)}>
          {inStockOnly ? <CheckSquare size={14} className="mkt2-check-icon active" /> : <Square size={14} className="mkt2-check-icon" />}
          <span className="mkt2-sb-check-label">In Stock Only</span>
        </button>
      </SidebarSection>
    </aside>
  )

  return (
    <div className="mkt2-root">
      {/* Mobile filter toggle */}
      <div className="mkt2-mobile-bar">
        <button type="button" className="mkt2-mobile-filter-btn" onClick={() => setMobileFiltersOpen(!mobileFiltersOpen)}>
          <SlidersHorizontal size={15} /> Filters {hasFilters ? `(${selCats.length + selBrands.length + (inStockOnly ? 1 : 0)})` : ""}
        </button>
        <div className="mkt2-sort-wrap">
          <TrendingDown size={13} />
          <select className="mkt2-sort-select" value={sort} onChange={e => setSort(e.target.value as typeof sort)} title="Sort by">
            <option value="featured">Featured First</option>
            <option value="price-asc">Price: Low to High</option>
            <option value="price-desc">Price: High to Low</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>
        <span className="mkt2-count-badge">{filtered.length} products</span>
      </div>

      {mobileFiltersOpen && (
        <div className="mkt2-mobile-filters">
          {sidebar}
          <button type="button" className="g-btn g-btn-primary mkt2-apply-btn" onClick={() => setMobileFiltersOpen(false)}>
            Show {filtered.length} Results
          </button>
        </div>
      )}

      <div className="mkt2-layout">
        {/* Desktop sidebar */}
        <div className="mkt2-sidebar-wrap">{sidebar}</div>

        {/* Main content */}
        <div className="mkt2-content">
          {/* Desktop toolbar */}
          <div className="mkt2-desktop-bar">
            <span className="mkt2-count-badge">{filtered.length} product{filtered.length !== 1 ? "s" : ""}</span>
            {hasFilters && (
              <div className="mkt2-active-filters">
                {selCats.map(id => {
                  const cat = categories.find(c => c.id === id)
                  return cat ? <span key={id} className="mkt2-filter-chip">{cat.name} <button type="button" onClick={() => toggleCat(id)} aria-label={`Remove ${cat.name}`}><X size={10} /></button></span> : null
                })}
                {selBrands.map(b => (
                  <span key={b} className="mkt2-filter-chip">{b} <button type="button" onClick={() => toggleBrand(b)} aria-label={`Remove ${b}`}><X size={10} /></button></span>
                ))}
                {inStockOnly && <span className="mkt2-filter-chip">In Stock <button type="button" onClick={() => setInStockOnly(false)} aria-label="Remove"><X size={10} /></button></span>}
              </div>
            )}
            <div className="mkt2-sort-wrap">
              <TrendingDown size={13} />
              <select className="mkt2-sort-select" value={sort} onChange={e => setSort(e.target.value as typeof sort)} title="Sort products">
                <option value="featured">Featured First</option>
                <option value="price-asc">Price: Low to High</option>
                <option value="price-desc">Price: High to Low</option>
                <option value="name">Name A–Z</option>
              </select>
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="mkt2-empty">
              <Package size={56} className="mkt2-empty-icon" />
              <div className="mkt2-empty-title">No parts found</div>
              <p className="mkt2-empty-sub">Try adjusting your search or filters</p>
              {hasFilters && <button type="button" className="g-btn g-btn-outline" onClick={clearAll}>Clear Filters</button>}
            </div>
          ) : (
            <div className="mkt2-grid">
              {filtered.map(p => <ProductCard key={p.id} p={p} fmt={fmt} />)}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
