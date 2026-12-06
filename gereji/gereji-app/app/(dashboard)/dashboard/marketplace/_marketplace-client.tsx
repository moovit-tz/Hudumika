"use client"

import { useState, useMemo } from "react"
import { Search, Package, Layers, Tag, X, AlertTriangle, ShoppingCart } from "lucide-react"
import { Glyph, CATEGORY_GLYPH } from "@/components/ui/glyph"

export type MarketplaceItem = {
  id: string
  source: "internal" | "supplier"
  name: string
  description: string | null
  sku: string | null
  brand: string | null
  category: string | null
  buyPrice: number | null
  sellPrice: number
  stock: number
  minStock: number | null
  unit: string | null
  firstImage: string | null
  supplierName: string | null
  lowStock: boolean
}

const CAT_ICONS = CATEGORY_GLYPH

function catSlug(cat: string | null): string {
  if (!cat) return "default"
  const c = cat.toLowerCase()
  if (c.includes("engine") || c.includes("transmission")) return "engine"
  if (c.includes("brake"))  return "brakes"
  if (c.includes("suspen")) return "suspension"
  if (c.includes("electr")) return "electrical"
  if (c.includes("filter")) return "filters"
  if (c.includes("oil") || c.includes("fluid")) return "oils"
  if (c.includes("tyre") || c.includes("tire"))  return "tyres"
  if (c.includes("wheel"))  return "wheels"
  if (c.includes("body"))   return "body"
  if (c.includes("light"))  return "lighting"
  if (c.includes("exhaust")) return "exhaust"
  if (c.includes("cool"))   return "cooling"
  if (c.includes("belt") || c.includes("hose")) return "belts"
  if (c.includes("access")) return "accessories"
  return "default"
}

function StockBadge({ n, min }: { n: number; min: number | null }) {
  if (n === 0)              return <span className="mkt-stock mkt-stock-out">Out of stock</span>
  if (min !== null && n <= min) return <span className="mkt-stock mkt-stock-low">{n} left · Low</span>
  return                         <span className="mkt-stock mkt-stock-ok">{n} in stock</span>
}

export function MarketplaceClient({
  items,
  currency,
}: {
  items: MarketplaceItem[]
  currency: string
}) {
  const [query, setQuery] = useState("")
  const [cat, setCat]     = useState<string | null>(null)
  const [view, setView]   = useState<"grid" | "list">("grid")

  const categories = useMemo(() => {
    const set = new Set<string>()
    items.forEach(i => { if (i.category) set.add(i.category) })
    return Array.from(set).sort()
  }, [items])

  const filtered = useMemo(() => {
    const q = query.toLowerCase()
    return items.filter(i => {
      const matchQ = !q ||
        i.name.toLowerCase().includes(q) ||
        (i.brand ?? "").toLowerCase().includes(q) ||
        (i.sku ?? "").toLowerCase().includes(q) ||
        (i.supplierName ?? "").toLowerCase().includes(q) ||
        (i.category ?? "").toLowerCase().includes(q)
      const matchC = !cat || i.category === cat
      return matchQ && matchC
    })
  }, [items, query, cat])

  const lowStockCount = items.filter(i => i.lowStock).length

  const fmt = (n: number) => new Intl.NumberFormat("en-KE", {
    style: "currency", currency: currency || "KES", maximumFractionDigits: 0,
  }).format(n)

  return (
    <div className="mkt-root">
      {lowStockCount > 0 && (
        <div className="g-low-stock-banner">
          <AlertTriangle size={16} className="g-low-stock-icon" />
          <strong>{lowStockCount} item{lowStockCount > 1 ? "s" : ""}</strong> are running low on stock.
        </div>
      )}

      {/* Toolbar */}
      <div className="mkt-toolbar">
        <div className="mkt-search-wrap">
          <Search size={15} className="mkt-search-icon" />
          <input
            className="mkt-search"
            placeholder="Search parts, brands, SKU, category…"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="mkt-search-clear" onClick={() => setQuery("")} aria-label="Clear search">
              <X size={13} />
            </button>
          )}
        </div>
        <div className="mkt-view-toggle">
          <button type="button" className={`mkt-vt${view === "grid" ? " active" : ""}`} onClick={() => setView("grid")} title="Grid view">
            <Layers size={15} />
          </button>
          <button type="button" className={`mkt-vt${view === "list" ? " active" : ""}`} onClick={() => setView("list")} title="List view">
            <Package size={15} />
          </button>
        </div>
      </div>

      {/* Category pills */}
      {categories.length > 0 && (
        <div className="mkt-cats">
          <button type="button" className={`mkt-cat${!cat ? " active" : ""}`} onClick={() => setCat(null)}>
            <Tag size={11} /> All
          </button>
          {categories.map(c => (
            <button key={c} type="button" className={`mkt-cat${cat === c ? " active" : ""}`} onClick={() => setCat(cat === c ? null : c)}>
              {c}
            </button>
          ))}
        </div>
      )}

      {/* Count */}
      <div className="mkt-results-meta">
        {filtered.length} {filtered.length === 1 ? "product" : "products"}
        {(query || cat) && (
          <button type="button" className="mkt-clear-filters" onClick={() => { setQuery(""); setCat(null) }}>
            Clear filters
          </button>
        )}
      </div>

      {/* Grid view */}
      {view === "grid" && (
        filtered.length === 0 ? (
          <div className="mkt-empty">
            <Package size={48} className="mkt-empty-icon" />
            <div className="mkt-empty-title">No products found</div>
            <div className="mkt-empty-sub">Try adjusting your search or filters</div>
          </div>
        ) : (
          <div className="mkt-grid">
            {filtered.map(item => {
              const slug  = catSlug(item.category)
              const icon  = CAT_ICONS[slug] ?? CAT_ICONS.default
              return (
                <a key={`${item.source}-${item.id}`} href={`/dashboard/parts/${item.id}`} className="mkt-card">
                  <div className={`mkt-card-img mkt-img-${slug}`}>
                    {item.firstImage ? (
                      <img
                        src={item.firstImage}
                        alt={item.name}
                        className="mkt-card-photo"
                        onError={e => { (e.target as HTMLImageElement).style.display = "none" }}
                      />
                    ) : (
                      <div className="mkt-card-placeholder">
                        <span className="mkt-card-emoji" role="img" aria-label={item.category ?? "part"}><Glyph name={icon} size={26} /></span>
                        {item.category && (
                          <span className={`mkt-card-cat-label mkt-lbl-${slug}`}>{item.category}</span>
                        )}
                      </div>
                    )}
                    {item.brand && <span className="mkt-card-brand-badge">{item.brand}</span>}
                    {item.lowStock && <span className="mkt-card-low-badge">Low Stock</span>}
                  </div>

                  <div className="mkt-card-body">
                    <div className="mkt-card-name">{item.name}</div>
                    {item.description && (
                      <div className="mkt-card-desc">{item.description.slice(0, 72)}{item.description.length > 72 ? "…" : ""}</div>
                    )}
                    <div className="mkt-card-meta">
                      {item.sku && <span className="mkt-sku">SKU {item.sku}</span>}
                      <StockBadge n={item.stock} min={item.minStock} />
                    </div>
                    {item.unit && item.stock > 0 && (
                      <div className="mkt-card-unit">{item.stock} {item.unit}{item.stock !== 1 ? "s" : ""} available</div>
                    )}
                    {item.supplierName && (
                      <div className="mkt-card-supplier"><ShoppingCart size={11} /> {item.supplierName}</div>
                    )}
                    <div className="mkt-card-footer">
                      <div className="mkt-price-group">
                        <span className="mkt-price">{fmt(item.sellPrice)}</span>
                        {item.buyPrice !== null && item.buyPrice > 0 && (
                          <span className="mkt-buy-price">Cost {fmt(item.buyPrice)}</span>
                        )}
                      </div>
                      <span className="mkt-card-cta">View</span>
                    </div>
                  </div>
                </a>
              )
            })}
          </div>
        )
      )}

      {/* List view */}
      {view === "list" && (
        filtered.length === 0 ? (
          <div className="mkt-empty">
            <Package size={48} className="mkt-empty-icon" />
            <div className="mkt-empty-title">No products found</div>
          </div>
        ) : (
          <div className="g-card mkt-list-card">
            <div className="g-table-wrap">
              <table className="g-table mkt-list-table">
                <thead>
                  <tr>
                    <th>Part</th>
                    <th>Brand</th>
                    <th>Category</th>
                    <th>SKU</th>
                    <th>Stock</th>
                    <th>Buy Price</th>
                    <th>Sell Price</th>
                    <th><span className="g-sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(item => {
                    const slug = catSlug(item.category)
                    const icon = CAT_ICONS[slug] ?? CAT_ICONS.default
                    return (
                      <tr key={`${item.source}-${item.id}`}>
                        <td>
                          <div className="mkt-list-name-cell">
                            <div className={`mkt-list-thumb mkt-img-${slug}`}>
                              {item.firstImage
                                ? <img src={item.firstImage} alt="" className="mkt-list-thumb-img" onError={e => { (e.target as HTMLImageElement).style.display = "none" }} />
                                : <span role="img" aria-label={item.category ?? "part"}><Glyph name={icon} size={26} /></span>
                              }
                            </div>
                            <div>
                              <span className="mkt-list-name">{item.name}</span>
                              {item.lowStock && <span className="mkt-stock mkt-stock-low mkt-low-inline">Low</span>}
                            </div>
                          </div>
                        </td>
                        <td>{item.brand ?? <span className="mkt-muted">—</span>}</td>
                        <td>
                          {item.category
                            ? <span className={`mkt-cat-pill mkt-cpill-${slug}`}>{item.category}</span>
                            : <span className="mkt-muted">—</span>}
                        </td>
                        <td><span className="mkt-sku">{item.sku ?? "—"}</span></td>
                        <td><StockBadge n={item.stock} min={item.minStock} /></td>
                        <td className="mkt-muted">{item.buyPrice ? fmt(item.buyPrice) : "—"}</td>
                        <td className="mkt-list-price">{fmt(item.sellPrice)}</td>
                        <td>
                          <a href={`/dashboard/parts/${item.id}`} className="g-btn g-btn-primary g-btn-sm">View</a>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}
    </div>
  )
}
