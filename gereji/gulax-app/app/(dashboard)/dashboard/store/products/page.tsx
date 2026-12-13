"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { useCurrency } from "@/lib/currency-context"
import {
  Plus, Search, Package, LayoutGrid, List,
  Edit, Trash2, Copy, Camera, Tag, Weight,
  Star, Eye, EyeOff,
} from "lucide-react"
import { createPortal } from "react-dom"

type Category = { id: string; name: string; color: string }
type Product = {
  id: string
  name: string
  sku: string | null
  brand: string | null
  type: string
  productType: string
  price: number
  comparePrice: number | null
  cost: number | null
  stock: number | null
  minStock: number
  unit: string
  weight: number | null
  status: string
  isFeatured: boolean
  thumbnail: string | null
  categoryId: string | null
  categoryName: string | null
  shortDesc: string | null
  description: string | null
  tags: string
  totalSold: number
  createdAt: string
}

const STATUS_OPTS = ["active", "draft", "archived"]
const TYPE_OPTS   = [{ v: "", l: "All Types" }, { v: "product", l: "Product" }, { v: "service", l: "Service" }]

function parseTags(raw: string): string[] {
  try { return (JSON.parse(raw) as string[]).filter(Boolean) } catch { return [] }
}

function StockBadge({ stock, minStock, unit }: { stock: number | null; minStock: number; unit: string }) {
  if (stock === null) return <span className="ec-stock-svc">Unlimited</span>
  if (stock === 0)    return <span className="ec-stock-out">Out of stock</span>
  if (stock <= minStock) return <span className="ec-stock-low">{stock} {unit} · Low</span>
  return <span className="ec-stock-ok">{stock} {unit}</span>
}

function DeleteModal({ name, onConfirm, onCancel }: { name: string; onConfirm: () => void; onCancel: () => void }) {
  if (typeof document === "undefined") return null
  return createPortal(
    <div className="ec-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onCancel() }}>
      <div className="ec-modal ec-modal-sm">
        <div className="ec-modal-head">
          <span className="ec-modal-title">Delete Product</span>
          <button type="button" className="ec-modal-close" onClick={onCancel}>✕</button>
        </div>
        <div className="ec-modal-body">
          <p className="ec-del-confirm-text">Delete <strong>{name}</strong>?</p>
          <p className="ec-del-confirm-sub">This will permanently remove the product and cannot be undone.</p>
        </div>
        <div className="ec-modal-foot">
          <button type="button" className="g-btn g-btn-outline" onClick={onCancel}>Cancel</button>
          <button type="button" className="g-btn g-btn-danger" onClick={onConfirm}>
            <Trash2 size={14} /> Delete
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export default function ProductsPage() {
  const { format } = useCurrency()
  const router = useRouter()
  const [products, setProducts]         = useState<Product[]>([])
  const [categories, setCategories]     = useState<Category[]>([])
  const [loading, setLoading]           = useState(true)
  const [view, setView]                 = useState<"list" | "grid">("list")
  const [search, setSearch]             = useState("")
  const [filterStatus, setFilterStatus] = useState("")
  const [filterType, setFilterType]     = useState("")
  const [filterCat, setFilterCat]       = useState("")
  const [deleting, setDeleting]         = useState<Product | null>(null)
  const [scanning, setScanning]         = useState(false)
  const [scanResult, setScanResult]     = useState<{ partName: string; category: string; confidence: string; brands: string[]; notes: string } | null>(null)
  const imgInputRef                     = useRef<HTMLInputElement>(null)

  const load = useCallback(() => {
    setLoading(true)
    const p = new URLSearchParams()
    if (filterStatus) p.set("status", filterStatus)
    if (filterType)   p.set("type", filterType)
    if (filterCat)    p.set("categoryId", filterCat)
    fetch("/api/ec/products?" + p.toString())
      .then(r => r.json())
      .then(d => { setProducts(d.products ?? []); setLoading(false) })
      .catch(() => setLoading(false))
  }, [filterStatus, filterType, filterCat])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    fetch("/api/ec/categories").then(r => r.json()).then(d => setCategories(d.categories ?? []))
  }, [])

  const filtered = products.filter(p =>
    !search ||
    p.name.toLowerCase().includes(search.toLowerCase()) ||
    (p.sku ?? "").toLowerCase().includes(search.toLowerCase()) ||
    (p.brand ?? "").toLowerCase().includes(search.toLowerCase()) ||
    (p.shortDesc ?? "").toLowerCase().includes(search.toLowerCase()),
  )

  async function handleImageSearch(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setScanning(true); setScanResult(null)
    const fd = new FormData(); fd.append("image", file)
    try {
      const res  = await fetch("/api/ec/search-by-image", { method: "POST", body: fd })
      const data = await res.json()
      if (data.partName) {
        setSearch(data.partName); setScanResult(data)
        const matched = categories.find(c =>
          c.name.toLowerCase().includes((data.category ?? "").toLowerCase()) ||
          (data.category ?? "").toLowerCase().includes(c.name.toLowerCase()),
        )
        if (matched) setFilterCat(matched.id)
      }
    } catch { /* ignore */ }
    setScanning(false)
    if (imgInputRef.current) imgInputRef.current.value = ""
  }

  async function handleDelete(product: Product) {
    await fetch(`/api/ec/products/${product.id}`, { method: "DELETE" })
    setDeleting(null); load()
  }

  async function handleTogglePublish(e: React.MouseEvent, product: Product) {
    e.stopPropagation(); e.preventDefault()
    const newStatus = product.status === "active" ? "draft" : "active"
    await fetch(`/api/ec/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: newStatus }),
    })
    load()
  }

  async function handleDuplicate(e: React.MouseEvent, product: Product) {
    e.stopPropagation()
    const res = await fetch(`/api/ec/products/${product.id}`)
    const { product: p } = await res.json()
    await fetch("/api/ec/products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...p, name: p.name + " (Copy)", status: "draft",
        images: JSON.parse(p.images), tags: JSON.parse(p.tags), meta: JSON.parse(p.meta),
      }),
    })
    load()
  }

  const STATUS_CLASS: Record<string, string> = {
    active: "ec-status ec-status-active",
    draft: "ec-status ec-status-draft",
    archived: "ec-status ec-status-archived",
  }
  const TYPE_CLASS: Record<string, string> = {
    spare_part: "ec-type-chip ec-type-product",
    insurance:  "ec-type-chip ec-type-insurance",
    finance:    "ec-type-chip ec-type-finance",
    other:      "ec-type-chip ec-type-service",
  }

  return (
    <>
      <Header title="Products" />
      <main className="g-main">
        <div className="g-page-header">
          <div>
            <div className="g-page-title">Products</div>
            <div className="g-page-sub">{filtered.length} product{filtered.length !== 1 ? "s" : ""}</div>
          </div>
          <Link href="/dashboard/store/products/new" className="g-btn g-btn-primary">
            <Plus size={15} /> Add Product
          </Link>
        </div>

        {/* Toolbar */}
        <div className="ec-toolbar">
          <div className="ec-search-wrap">
            <Search size={14} className="ec-search-icon" />
            <input className="ec-search-input" placeholder="Search by name, SKU, brand, description…" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <button type="button" className={`ec-scan-btn${scanning ? " scanning" : ""}`} onClick={() => imgInputRef.current?.click()} title="Search by image" disabled={scanning}>
            {scanning ? <span className="ec-scan-spinner" aria-hidden /> : <Camera size={14} />}
            {scanning ? "Analysing…" : "Search by Image"}
          </button>
          <input ref={imgInputRef} type="file" accept="image/*" aria-label="Upload a photo of a car part to identify it" className="ec-scan-file-input" onChange={handleImageSearch} />
          <select className="ec-filter-select" title="Filter by status" value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
            <option value="">All Status</option>
            {STATUS_OPTS.map(s => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
          </select>
          <select className="ec-filter-select" title="Filter by type" value={filterType} onChange={e => setFilterType(e.target.value)}>
            {TYPE_OPTS.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
          </select>
          <select className="ec-filter-select" title="Filter by category" value={filterCat} onChange={e => setFilterCat(e.target.value)}>
            <option value="">All Categories</option>
            {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div className="ec-view-btns">
            <button type="button" className={`ec-view-btn${view === "list" ? " active" : ""}`} onClick={() => setView("list")} aria-label="List view"><List size={14} /></button>
            <button type="button" className={`ec-view-btn${view === "grid" ? " active" : ""}`} onClick={() => setView("grid")} aria-label="Grid view"><LayoutGrid size={14} /></button>
          </div>
        </div>

        {/* AI scan result */}
        {scanResult && (
          <div className="ec-scan-result-bar">
            <div className="ec-scan-result-inner">
              <span className="ec-scan-label">AI identified:</span>
              <span className="ec-scan-pill ec-scan-pill-name">{scanResult.partName}</span>
              {scanResult.category && <span className="ec-scan-pill ec-scan-pill-cat">{scanResult.category}</span>}
              {scanResult.brands?.[0] && <span className="ec-scan-pill ec-scan-pill-brand">{scanResult.brands.slice(0, 2).join(", ")}</span>}
              <span className={`ec-scan-confidence ec-scan-conf-${scanResult.confidence}`}>{scanResult.confidence} confidence</span>
              {scanResult.notes && <span className="ec-scan-notes">{scanResult.notes}</span>}
            </div>
            <button type="button" className="ec-scan-clear" onClick={() => { setScanResult(null); setSearch(""); setFilterCat("") }}>✕ Clear</button>
          </div>
        )}

        {loading ? (
          <div className="ec-loading">Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="g-card">
            <div className="g-empty">
              <Package size={40} className="g-empty-icon-lg" />
              <div className="g-empty-title">No products found</div>
              <div className="g-empty-desc">Add your first product to start selling</div>
              <Link href="/dashboard/store/products/new" className="g-btn g-btn-primary g-btn-sm ec-empty-cta">
                <Plus size={13} /> Add Product
              </Link>
            </div>
          </div>

        ) : view === "grid" ? (
          /* ── Grid View ─────────────────────────────────────────────── */
          <div className="ec-prod-grid">
            {filtered.map(p => {
              const tags = parseTags(p.tags)
              return (
                <Link key={p.id} href={`/dashboard/store/products/${p.id}`} className="ec-prod-card ec-prod-card-link">
                  {/* Image */}
                  <div className="ec-prod-card-img">
                    {p.thumbnail
                      ? <img src={p.thumbnail} alt={p.name} />
                      : <Package size={48} className="ec-prod-thumb-icon" />}
                    <span className={`${STATUS_CLASS[p.status] ?? "ec-status ec-status-draft"} ec-card-status-badge`}>{p.status}</span>
                    {p.isFeatured && <span className="ec-card-featured-badge"><Star size={9} /> Featured</span>}
                  </div>

                  {/* Body */}
                  <div className="ec-prod-card-body">
                    {/* Name row */}
                    <div className="ec-card-name-row">
                      <div className="ec-prod-card-name">{p.name}</div>
                      {p.categoryName && <span className="ec-cat-chip ec-cat-chip-sm">{p.categoryName}</span>}
                    </div>

                    {/* Brand + type */}
                    <div className="ec-card-meta-row">
                      {p.brand && <span className="ec-card-brand">{p.brand}</span>}
                      <span className={TYPE_CLASS[p.productType] ?? "ec-type-chip ec-type-service"}>
                        {p.productType.replace(/_/g, " ")}
                      </span>
                    </div>

                    {/* Short description */}
                    {(p.shortDesc || p.description) && (
                      <div className="ec-card-desc">
                        {(p.shortDesc || p.description || "").slice(0, 80)}
                        {(p.shortDesc || p.description || "").length > 80 ? "…" : ""}
                      </div>
                    )}

                    {/* Key specs row */}
                    <div className="ec-card-specs">
                      {p.sku    && <span className="ec-spec-chip"><Tag size={9} /> {p.sku}</span>}
                      {p.unit   && <span className="ec-spec-chip">{p.unit}</span>}
                      {p.weight && <span className="ec-spec-chip"><Weight size={9} /> {p.weight}kg</span>}
                    </div>

                    {/* Tags */}
                    {tags.length > 0 && (
                      <div className="ec-card-tags">
                        {tags.slice(0, 3).map(t => <span key={t} className="ec-tag-chip">{t}</span>)}
                        {tags.length > 3 && <span className="ec-tag-more">+{tags.length - 3}</span>}
                      </div>
                    )}

                    {/* Price + stock */}
                    <div className="ec-card-price-row">
                      <div>
                        <div className="ec-prod-card-price">{format(p.price)}</div>
                        {p.comparePrice && <div className="ec-price-compare">{format(p.comparePrice)}</div>}
                      </div>
                      <StockBadge stock={p.stock} minStock={p.minStock} unit={p.unit} />
                    </div>
                  </div>

                  {/* Footer actions */}
                  <div className="ec-prod-card-foot" onClick={e => e.preventDefault()}>
                    <button
                      type="button"
                      className={`ec-publish-toggle ${p.status === "active" ? "ec-pub-active" : "ec-pub-draft"}`}
                      onClick={e => handleTogglePublish(e, p)}
                      title={p.status === "active" ? "Unpublish — hide from marketplace" : "Publish — show in marketplace"}
                    >
                      {p.status === "active" ? <><EyeOff size={11} /> Unpublish</> : <><Eye size={11} /> Publish</>}
                    </button>
                    <div className="ec-card-actions-row">
                      <button type="button" className="ec-action-btn" onClick={e => { e.preventDefault(); handleDuplicate(e, p) }} title="Duplicate"><Copy size={13} /></button>
                      <button type="button" className="ec-action-btn delete" onClick={e => { e.preventDefault(); setDeleting(p) }} title="Delete product"><Trash2 size={13} /></button>
                    </div>
                  </div>
                </Link>
              )
            })}
          </div>

        ) : (
          /* ── List View ─────────────────────────────────────────────── */
          <div className="g-card ec-list-card">
            <div className="g-table-wrap">
              <table className="g-table ec-prod-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Category / Type</th>
                    <th>Specs</th>
                    <th>Price</th>
                    <th>Stock</th>
                    <th>Status</th>
                    <th><span className="g-sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(p => {
                    const tags = parseTags(p.tags)
                    return (
                      <tr key={p.id} className="ec-prod-row" onClick={() => router.push(`/dashboard/store/products/${p.id}`)}>
                        {/* Product name + image */}
                        <td className="ec-prod-td-name">
                          <div className="ec-prod-name-cell">
                            <div className="ec-prod-thumb">
                              {p.thumbnail
                                ? <img src={p.thumbnail} alt={p.name} />
                                : <Package size={22} className="ec-prod-thumb-icon" />}
                            </div>
                            <div className="ec-prod-name-info">
                              <div className="ec-prod-name">
                                {p.name}
                                {p.isFeatured && <Star size={11} className="ec-name-star" />}
                              </div>
                              {p.brand && <div className="ec-prod-brand">{p.brand}</div>}
                              {(p.shortDesc || p.description) && (
                                <div className="ec-prod-shortdesc">
                                  {(p.shortDesc || p.description || "").slice(0, 90)}
                                  {(p.shortDesc || p.description || "").length > 90 ? "…" : ""}
                                </div>
                              )}
                              {tags.length > 0 && (
                                <div className="ec-card-tags ec-list-tags">
                                  {tags.slice(0, 3).map(t => <span key={t} className="ec-tag-chip">{t}</span>)}
                                  {tags.length > 3 && <span className="ec-tag-more">+{tags.length - 3}</span>}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Category + type */}
                        <td className="ec-prod-td-cat">
                          {p.categoryName
                            ? <span className="ec-cat-chip">{p.categoryName}</span>
                            : <span className="mkt-muted">—</span>}
                          <div className="ec-td-type">
                            <span className={TYPE_CLASS[p.productType] ?? "ec-type-chip ec-type-service"}>
                              {p.productType.replace(/_/g, " ")}
                            </span>
                          </div>
                        </td>

                        {/* Specs: SKU / unit / weight */}
                        <td className="ec-prod-td-specs">
                          {p.sku    && <div className="ec-spec-row"><Tag size={10} className="ec-spec-icon" />{p.sku}</div>}
                          {p.unit   && <div className="ec-spec-row">Per {p.unit}</div>}
                          {p.weight && <div className="ec-spec-row"><Weight size={10} className="ec-spec-icon" />{p.weight}kg</div>}
                          {!p.sku && !p.unit && !p.weight && <span className="mkt-muted">—</span>}
                        </td>

                        {/* Price */}
                        <td>
                          <div className="ec-price-main">{format(p.price)}</div>
                          {p.comparePrice && <div className="ec-price-compare">{format(p.comparePrice)}</div>}
                          {p.cost && <div className="ec-price-cost">Cost {format(p.cost)}</div>}
                        </td>

                        {/* Stock */}
                        <td>
                          <StockBadge stock={p.stock} minStock={p.minStock} unit={p.unit} />
                          {p.totalSold > 0 && <div className="ec-sold-count">{p.totalSold} sold</div>}
                        </td>

                        {/* Status */}
                        <td><span className={STATUS_CLASS[p.status] ?? "ec-status ec-status-draft"}>{p.status}</span></td>

                        {/* Actions */}
                        <td onClick={e => e.stopPropagation()}>
                          <div className="ec-row-actions">
                            <button
                              type="button"
                              className={`ec-publish-toggle ec-pub-inline ${p.status === "active" ? "ec-pub-active" : "ec-pub-draft"}`}
                              onClick={e => handleTogglePublish(e, p)}
                              title={p.status === "active" ? "Unpublish" : "Publish to marketplace"}
                            >
                              {p.status === "active" ? <><EyeOff size={11} /> Live</> : <><Eye size={11} /> Publish</>}
                            </button>
                            <Link href={`/dashboard/store/products/${p.id}`} className="ec-action-btn" title="Edit"><Edit size={14} /></Link>
                            <button type="button" className="ec-action-btn" onClick={e => handleDuplicate(e, p)} title="Duplicate"><Copy size={14} /></button>
                            <button type="button" className="ec-action-btn delete" onClick={() => setDeleting(p)} title="Delete"><Trash2 size={14} /></button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>

      {deleting && (
        <DeleteModal
          name={deleting.name}
          onConfirm={() => handleDelete(deleting)}
          onCancel={() => setDeleting(null)}
        />
      )}
    </>
  )
}
