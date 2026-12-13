"use client"

import { useState, useEffect, useMemo } from "react"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { Plus, Edit, Trash2, Tag, X, ChevronRight, ArrowUpRight } from "lucide-react"
import { createPortal } from "react-dom"
import { Glyph } from "@/components/ui/glyph"
import { useCurrency } from "@/lib/currency-context"
import "./categories.css"

type Category = {
  id: string
  name: string
  slug: string
  description: string | null
  icon: string
  color: string
  isActive: boolean
  productCount?: number
  createdAt?: string
}

type Product = {
  id: string
  name: string
  sku: string | null
  brand: string | null
  price: number
  cost: number | null
  stock: number | null
  minStock: number
  status: string
  categoryId: string | null
  categoryName: string | null
  totalSold: number
  trackInventory: boolean
  currency: string
}

const ICONS = ["Package", "Wrench", "Shield", "Car", "Zap", "Droplets", "Gauge", "Settings", "Star", "Tag"]
const COLORS = ["#ff9900", "#44bf81", "#f6b727", "#e0705c", "#9b7bc4", "#4fa3b5", "#ef8a4c", "#d36b8f", "#3fa58f", "#6f8fa5"]

type FormState = { name: string; description: string; icon: string; color: string }
const DEFAULT_FORM: FormState = { name: "", description: "", icon: "Package", color: "#ff9900" }

function CategoryModal({ initial, onSave, onClose }: {
  initial?: Partial<FormState>; onSave: (data: FormState) => Promise<void>; onClose: () => void
}) {
  const [form, setForm] = useState<FormState>({ ...DEFAULT_FORM, ...initial })
  const [saving, setSaving] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) return
    setSaving(true)
    await onSave(form)
    setSaving(false)
  }

  if (typeof document === "undefined") return null
  return createPortal(
    <div className="ec-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="ec-modal">
        <div className="ec-modal-head">
          <span className="ec-modal-title">{initial ? "Edit Category" : "New Category"}</span>
          <button type="button" className="ec-modal-close" onClick={onClose}><X size={14} /></button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="ec-modal-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="g-form-group">
              <label className="g-label">Category Name *</label>
              <input className="g-input" value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Engine Parts" required />
            </div>
            <div className="g-form-group">
              <label className="g-label">Description</label>
              <input className="g-input" value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder="Optional short description" />
            </div>
            <div>
              <label className="g-label" style={{ marginBottom: 8, display: "block" }}>Icon</label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {ICONS.map(icon => (
                  <button
                    key={icon} type="button"
                    onClick={() => setForm(p => ({ ...p, icon }))}
                    style={{
                      width: 40, height: 40, borderRadius: 8, border: `2px solid ${form.icon === icon ? form.color : "var(--g-border)"}`,
                      background: form.icon === icon ? form.color + "22" : "var(--g-bg)",
                      fontSize: 20, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
                    }}
                    aria-label={icon}
                  >
                    <Glyph name={icon} size={18} />
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="g-label" style={{ marginBottom: 8, display: "block" }}>Color</label>
              <div className="ec-color-picker">
                {COLORS.map(c => (
                  <button
                    key={c} type="button"
                    className={`ec-color-swatch${form.color === c ? " selected" : ""}`}
                    style={{ background: c }}
                    onClick={() => setForm(p => ({ ...p, color: c }))}
                    aria-label={`Color ${c}`}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="ec-modal-foot">
            <button type="button" className="g-btn g-btn-outline" onClick={onClose}>Cancel</button>
            <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
              {saving ? "Saving…" : initial ? "Save Changes" : "Create Category"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}

function fmtMoney(amount: number, currency: string) {
  return `${currency} ${Math.round(amount).toLocaleString()}`
}

export default function CategoriesPage() {
  const { currency } = useCurrency()
  const [categories, setCategories] = useState<Category[]>([])
  const [products, setProducts]     = useState<Product[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading]       = useState(true)
  const [modal, setModal]           = useState<"new" | Category | null>(null)

  function load() {
    setLoading(true)
    Promise.all([
      fetch("/api/ec/categories").then(r => r.json()).catch(() => ({ categories: [] })),
      fetch("/api/ec/products?limit=200").then(r => r.json()).catch(() => ({ products: [] })),
    ]).then(([catData, prodData]) => {
      const list: Category[] = catData.categories ?? []
      setCategories(list)
      setProducts(prodData.products ?? [])
      setSelectedId(prev => (prev && list.some(c => c.id === prev) ? prev : list[0]?.id ?? null))
      setLoading(false)
    })
  }
  useEffect(() => { load() }, [])

  async function handleCreate(data: FormState) {
    const res = await fetch("/api/ec/categories", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    })
    const created = await res.json().catch(() => null)
    setModal(null)
    if (created?.category?.id) setSelectedId(created.category.id)
    load()
  }

  async function handleUpdate(id: string, data: FormState) {
    await fetch(`/api/ec/categories/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    })
    setModal(null)
    load()
  }

  async function handleDelete(id: string, name: string) {
    if (!confirm(`Delete category "${name}"? Products in this category will become uncategorized.`)) return
    await fetch(`/api/ec/categories/${id}`, { method: "DELETE" })
    if (selectedId === id) setSelectedId(null)
    load()
  }

  const productsByCategory = useMemo(() => {
    const map = new Map<string, Product[]>()
    for (const c of categories) map.set(c.id, [])
    for (const p of products) {
      const match =
        (p.categoryId && map.has(p.categoryId) ? p.categoryId : null) ??
        (p.categoryName ? categories.find(c => c.name.toLowerCase() === p.categoryName!.toLowerCase())?.id ?? null : null)
      if (match) map.get(match)!.push(p)
    }
    return map
  }, [categories, products])

  const selected = categories.find(c => c.id === selectedId) ?? categories[0] ?? null
  const selectedProducts = selected ? (productsByCategory.get(selected.id) ?? []) : []

  const metrics = useMemo(() => {
    const total = selectedProducts.length
    const active = selectedProducts.filter(p => p.status !== "inactive" && p.status !== "archived").length
    const tracked = selectedProducts.filter(p => p.trackInventory && p.stock !== null)
    const stockUnits = tracked.reduce((s, p) => s + (p.stock ?? 0), 0)
    const lowStock = tracked.filter(p => (p.stock ?? 0) <= p.minStock).length
    const stockValue = tracked.reduce((s, p) => s + p.price * (p.stock ?? 0), 0)
    const unitsSold = selectedProducts.reduce((s, p) => s + (p.totalSold ?? 0), 0)
    const avgPrice = total > 0 ? selectedProducts.reduce((s, p) => s + p.price, 0) / total : 0
    const displayCurrency = selectedProducts[0]?.currency || currency || "TZS"
    return { total, active, stockUnits, lowStock, stockValue, unitsSold, avgPrice, displayCurrency }
  }, [selectedProducts, currency])

  return (
    <>
      <Header title="Categories" />
      <main className="g-main">
        <div className="g-page-header">
          <div>
            <div className="g-page-title">Categories</div>
            <div className="g-page-sub">{categories.length} categories</div>
          </div>
          <button type="button" className="g-btn g-btn-primary" onClick={() => setModal("new")}>
            <Plus size={15} /> New Category
          </button>
        </div>

        {loading ? (
          <div className="g-card cat-prof-card">
            <div className="cat-loading">Loading categories…</div>
          </div>
        ) : categories.length === 0 ? (
          <div className="g-card cat-prof-card">
            <div className="g-empty">
              <Tag size={36} style={{ opacity: 0.28, display: "block", margin: "0 auto 10px" }} />
              <div className="g-empty-title">No categories yet</div>
              <div className="g-empty-desc">Organise your products with categories</div>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" style={{ marginTop: 12 }} onClick={() => setModal("new")}>
                <Plus size={13} /> New Category
              </button>
            </div>
          </div>
        ) : (
          <div className="cat-shell">
            {/* Left: Category Directory */}
            <aside className="g-card cat-dir-card" aria-label="Category directory">
              <div className="cat-dir-head">
                <span className="cat-dir-title">All Categories</span>
                <span className="cat-dir-count">{categories.length}</span>
              </div>
              <div className="cat-dir-list" role="listbox" aria-label="Categories">
                {categories.map(cat => {
                  const isSelected = selected?.id === cat.id
                  const count = productsByCategory.get(cat.id)?.length ?? cat.productCount ?? 0
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`cat-dir-item${isSelected ? " is-selected" : ""}`}
                      onClick={() => setSelectedId(cat.id)}
                    >
                      <span className="cat-dir-icon" aria-hidden="true">
                        <Glyph name={cat.icon} size={17} />
                      </span>
                      <span className="cat-dir-meta">
                        <span className="cat-dir-name">{cat.name}</span>
                        <span className="cat-dir-desc">{cat.description || `/${cat.slug}`}</span>
                      </span>
                      <span className="cat-dir-right">
                        <span>{count}</span>
                        <ChevronRight size={14} aria-hidden="true" />
                      </span>
                    </button>
                  )
                })}
              </div>
            </aside>

            {/* Right: Opened Category Profile with Metric Summaries */}
            {selected && (
              <section className="g-card cat-prof-card" aria-label={`${selected.name} profile`}>
                <div className="cat-prof-head">
                  <div className="cat-prof-id">
                    <span className="cat-prof-avatar" aria-hidden="true">
                      <Glyph name={selected.icon} size={22} />
                    </span>
                    <div className="cat-prof-title-col">
                      <div className="cat-prof-title-row">
                        <h2 className="cat-prof-name">{selected.name}</h2>
                        <span className={`cat-status${selected.isActive !== false ? " is-active" : ""}`}>
                          {selected.isActive !== false ? "Active" : "Inactive"}
                        </span>
                      </div>
                      <span className="cat-prof-slug">/{selected.slug}</span>
                      {selected.description && <p className="cat-prof-desc">{selected.description}</p>}
                    </div>
                  </div>
                  <div className="cat-prof-actions">
                    <button type="button" className="cat-prof-btn" onClick={() => setModal(selected)}>
                      <Edit size={13} /> Edit
                    </button>
                    <button
                      type="button"
                      className="cat-prof-btn cat-prof-btn-del"
                      onClick={() => handleDelete(selected.id, selected.name)}
                      aria-label={`Delete ${selected.name}`}
                      title={`Delete ${selected.name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {/* Live Metric Summaries */}
                <div className="cat-metrics">
                  <div className="cat-metric">
                    <span className="cat-metric-label">Products</span>
                    <span className="cat-metric-val">{metrics.total}</span>
                    <span className="cat-metric-sub">{metrics.active} active in catalogue</span>
                  </div>
                  <div className="cat-metric">
                    <span className="cat-metric-label">Stock on hand</span>
                    <span className="cat-metric-val">{metrics.stockUnits.toLocaleString()}</span>
                    <span className={`cat-metric-sub${metrics.lowStock > 0 ? " is-warn" : ""}`}>
                      {metrics.lowStock > 0 ? `${metrics.lowStock} low stock` : "All stock healthy"}
                    </span>
                  </div>
                  <div className="cat-metric">
                    <span className="cat-metric-label">Inventory value</span>
                    <span className="cat-metric-val">{fmtMoney(metrics.stockValue, metrics.displayCurrency)}</span>
                    <span className="cat-metric-sub">
                      {metrics.total > 0 ? `Avg ${fmtMoney(metrics.avgPrice, metrics.displayCurrency)}` : "No priced items"}
                    </span>
                  </div>
                  <div className="cat-metric">
                    <span className="cat-metric-label">Units sold</span>
                    <span className="cat-metric-val">{metrics.unitsSold.toLocaleString()}</span>
                    <span className="cat-metric-sub">Lifetime category sales</span>
                  </div>
                </div>

                {/* Products inside this Category */}
                <div className="cat-prods-head">
                  <h3 className="cat-prods-title">Catalogue items ({selectedProducts.length})</h3>
                  <Link href={`/dashboard/store/products?category=${selected.id}`} className="cat-prods-link">
                    Manage products <ArrowUpRight size={13} />
                  </Link>
                </div>

                {selectedProducts.length === 0 ? (
                  <div className="cat-prods-empty">
                    <span>No products assigned to {selected.name} yet.</span>
                    <Link href="/dashboard/store/products/new" className="cat-prof-btn">
                      <Plus size={13} /> Add product
                    </Link>
                  </div>
                ) : (
                  <div className="cat-prods-list">
                    {selectedProducts.slice(0, 8).map(p => {
                      const isLow = p.trackInventory && p.stock !== null && p.stock <= p.minStock
                      return (
                        <Link key={p.id} href={`/dashboard/store/products/${p.id}`} className="cat-prod-row">
                          <div className="cat-prod-main">
                            <span className="cat-prod-name">{p.name}</span>
                            <span className="cat-prod-sub">
                              {[p.sku, p.brand].filter(Boolean).join(" · ") || "No SKU"}
                            </span>
                          </div>
                          <div className="cat-prod-right">
                            <span className={`cat-prod-stock${isLow ? " is-low" : ""}`}>
                              {p.trackInventory && p.stock !== null ? `${p.stock} in stock` : "Untracked"}
                            </span>
                            <span className="cat-prod-price">{fmtMoney(p.price, p.currency || metrics.displayCurrency)}</span>
                          </div>
                        </Link>
                      )
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </main>

      {modal === "new" && (
        <CategoryModal onSave={handleCreate} onClose={() => setModal(null)} />
      )}
      {modal && modal !== "new" && (
        <CategoryModal
          initial={{ name: modal.name, description: modal.description ?? "", icon: modal.icon, color: modal.color }}
          onSave={data => handleUpdate(modal.id, data)}
          onClose={() => setModal(null)}
        />
      )}
    </>
  )
}
