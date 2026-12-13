"use client"

/**
 * Store categories (/dashboard/store/categories) as one card filling the screen, no scrolling.
 * Left: categories (search, paged to fit) and where the products sit.
 * Right: the chosen category — figures, then its products as photo tiles paged to fit; spare
 * space carries a shelf illustration. A product opens in a quick-view popup (move it to another
 * category there); creating, editing and deleting a category are popups too.
 */

import { useState, useEffect, useMemo, useCallback } from "react"
import Link from "next/link"
import { createPortal } from "react-dom"
import { Header } from "@/components/layout/header"
import { AlertTriangle, ArrowUpRight, Boxes, ChevronLeft, ChevronRight, Edit, Package, Plus, Search, ShoppingCart, Trash2, Wallet, X } from "lucide-react"
import { Glyph } from "@/components/ui/glyph"
import { useCurrency } from "@/lib/currency-context"
import "./categories.css"

type Category = {
  id: string; name: string; slug: string; description: string | null; icon: string; color: string
  isActive: boolean; productCount?: number; image?: string | null
}
type Product = {
  id: string; name: string; sku: string | null; brand: string | null; price: number; cost: number | null
  stock: number | null; minStock: number; status: string; categoryId: string | null; categoryName: string | null
  totalSold: number; trackInventory: boolean; currency: string; thumbnail?: string | null
}
type StockFilter = "all" | "low" | "out"

type FormState = { name: string; description: string; icon: string; color: string }
const DEFAULT_FORM: FormState = { name: "", description: "", icon: "Package", color: "#64748b" }
const DIR_ROW = 60
const TILE_MIN_W = 200
const TILE_H = 214
const GAP = 12

const fmtMoney = (amount: number, currency: string) => `${currency} ${Math.round(amount).toLocaleString("en-GB")}`
const isLow = (p: Product) => p.trackInventory && p.stock !== null && p.stock > 0 && p.stock <= p.minStock
const isOut = (p: Product) => p.trackInventory && p.stock !== null && p.stock <= 0

function useBox() {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [box, setBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setBox({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref, ...box }
}

function Modal({ title, onClose, children, footer, wide }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])
  if (typeof document === "undefined") return null
  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`g-modal cgx-modal${wide ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : "Details"}>
        <div className="g-modal-header">
          <div className="g-modal-title" style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>{title}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        <div className="cgx-modal-body">{children}</div>
        {footer && <div className="g-modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/** A shelf with boxes, drawn in theme colours, with the category's own icon on the middle box. */
function ShelfArt({ icon }: { icon: string }) {
  return (
    <div className="cgx-art" aria-hidden="true">
      <svg viewBox="0 0 320 180" className="cgx-art-svg">
        <rect x="18" y="150" width="284" height="10" rx="4" className="cgx-paint-shelf" />
        <rect x="30" y="160" width="10" height="16" rx="2" className="cgx-paint-shelf" />
        <rect x="280" y="160" width="10" height="16" rx="2" className="cgx-paint-shelf" />
        <rect x="38" y="92" width="70" height="58" rx="8" className="cgx-paint-box" />
        <rect x="38" y="92" width="70" height="14" rx="6" className="cgx-paint-lid" />
        <rect x="116" y="58" width="92" height="92" rx="10" className="cgx-paint-box is-hero" />
        <rect x="116" y="58" width="92" height="18" rx="8" className="cgx-paint-lid is-hero" />
        <rect x="216" y="104" width="64" height="46" rx="8" className="cgx-paint-box" />
        <rect x="216" y="104" width="64" height="12" rx="6" className="cgx-paint-lid" />
        <path d="M62 120h22M62 130h14" className="cgx-paint-line" />
        <path d="M236 128h24" className="cgx-paint-line" />
        <circle cx="262" cy="40" r="6" className="cgx-paint-dot" />
        <circle cx="64" cy="54" r="4" className="cgx-paint-dot" />
        <path d="M282 64l6 6M288 64l-6 6" className="cgx-paint-line" />
      </svg>
      <span className="cgx-art-glyph"><Glyph name={icon} size={30} /></span>
    </div>
  )
}

function CategoryForm({ initial, onSave, onClose }: { initial?: Partial<FormState>; onSave: (data: FormState) => Promise<void>; onClose: () => void }) {
  const [form, setForm] = useState<FormState>({ ...DEFAULT_FORM, ...initial })
  const [saving, setSaving] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) return
    setSaving(true)
    await onSave(form)
    setSaving(false)
  }
  return (
    <Modal title={initial ? "Edit category" : "New category"} onClose={onClose}
      footer={<>
        <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose}>Cancel</button>
        <button type="submit" form="cgx-cat-form" className="g-btn g-btn-primary g-btn-sm" disabled={saving}>{saving ? "Saving…" : initial ? "Save changes" : "Create category"}</button>
      </>}>
      <form id="cgx-cat-form" onSubmit={submit} className="cgx-form">
        <div className="cgx-form-preview">
          <span className="cgx-tile-ic is-lg"><Glyph name={form.icon} size={26} /></span>
          <div><strong>{form.name || "Category name"}</strong><small>{form.description || "Short description"}</small></div>
        </div>
        <div className="g-form-group">
          <label className="g-label" htmlFor="cat-name">Name</label>
          <input id="cat-name" className="g-input" value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Engine & Filters" required autoFocus />
        </div>
        <div className="g-form-group">
          <label className="g-label" htmlFor="cat-desc">Description</label>
          <input id="cat-desc" className="g-input" value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder="What goes in it" />
        </div>
        <p className="cgx-form-note">The icon follows the name (filters, brakes, batteries, oils and so on).</p>
      </form>
    </Modal>
  )
}

export default function CategoriesPage() {
  const { currency } = useCurrency()
  const [categories, setCategories] = useState<Category[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [catSearch, setCatSearch] = useState("")
  const [prodSearch, setProdSearch] = useState("")
  const [stockFilter, setStockFilter] = useState<StockFilter>("all")
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<"new" | Category | null>(null)
  const [confirmDel, setConfirmDel] = useState<Category | null>(null)
  const [quick, setQuick] = useState<Product | null>(null)
  const [catPage, setCatPage] = useState(0)
  const [prodPage, setProdPage] = useState(0)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const dir = useBox()
  const grid = useBox()

  const load = useCallback(async () => {
    const [catData, prodData] = await Promise.all([
      fetch("/api/ec/categories").then(r => r.json()).catch(() => ({ categories: [] })),
      fetch("/api/ec/products?limit=200").then(r => r.json()).catch(() => ({ products: [] })),
    ])
    const list: Category[] = catData.categories ?? []
    setCategories(list)
    setProducts(prodData.products ?? [])
    setSelectedId(prev => (prev && list.some(c => c.id === prev) ? prev : list[0]?.id ?? null))
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    function onFilter(e: Event) { setCatSearch(String((e as CustomEvent).detail ?? "")); setCatPage(0) }
    window.addEventListener("gereji:filter-query", onFilter)
    return () => window.removeEventListener("gereji:filter-query", onFilter)
  }, [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(t)
  }, [toast])

  const productsByCategory = useMemo(() => {
    const map = new Map<string, Product[]>()
    for (const c of categories) map.set(c.id, [])
    for (const p of products) {
      const match = (p.categoryId && map.has(p.categoryId) ? p.categoryId : null)
        ?? (p.categoryName ? categories.find(c => c.name.toLowerCase() === p.categoryName!.toLowerCase())?.id ?? null : null)
      if (match) map.get(match)!.push(p)
    }
    return map
  }, [categories, products])
  const countOf = (c: Category) => productsByCategory.get(c.id)?.length ?? c.productCount ?? 0
  const uncategorised = products.length - [...productsByCategory.values()].reduce((s, l) => s + l.length, 0)

  // ── Left: categories, paged to fit ──
  const filteredCats = useMemo(() => {
    const q = catSearch.trim().toLowerCase()
    return q ? categories.filter(c => [c.name, c.slug, c.description].some(v => (v ?? "").toLowerCase().includes(q))) : categories
  }, [categories, catSearch])
  const catPer = Math.max(1, Math.floor(dir.h / DIR_ROW))
  const catPages = Math.max(1, Math.ceil(filteredCats.length / catPer))
  const cpg = Math.min(catPage, catPages - 1)
  const pagedCats = filteredCats.slice(cpg * catPer, cpg * catPer + catPer)
  const chart = useMemo(() => [...categories].map(c => ({ c, n: productsByCategory.get(c.id)?.length ?? 0 })).sort((a, b) => b.n - a.n).slice(0, 5), [categories, productsByCategory])
  const chartMax = Math.max(1, ...chart.map(x => x.n))

  // ── Right: the selected category ──
  const selected = categories.find(c => c.id === selectedId) ?? categories[0] ?? null
  const inCategory = useMemo(() => (selected ? productsByCategory.get(selected.id) ?? [] : []), [selected, productsByCategory])
  const shown = useMemo(() => {
    const q = prodSearch.trim().toLowerCase()
    return inCategory.filter(p =>
      (stockFilter === "all" || (stockFilter === "low" ? isLow(p) : isOut(p))) &&
      (!q || [p.name, p.sku, p.brand].some(v => (v ?? "").toLowerCase().includes(q))))
  }, [inCategory, prodSearch, stockFilter])
  const cols = Math.max(1, Math.floor((grid.w + GAP) / (TILE_MIN_W + GAP)))
  const rows = Math.max(1, Math.floor((grid.h + GAP) / (TILE_H + GAP)))
  const per = cols * rows
  const prodPages = Math.max(1, Math.ceil(shown.length / per))
  const ppg = Math.min(prodPage, prodPages - 1)
  const pageProducts = shown.slice(ppg * per, ppg * per + per)
  const usedRows = Math.ceil(pageProducts.length / cols)
  const artRows = grid.w > 0 ? rows - usedRows : 0

  const m = useMemo(() => {
    const tracked = inCategory.filter(p => p.trackInventory && p.stock !== null)
    const cur = inCategory[0]?.currency || currency || "TZS"
    return {
      total: inCategory.length,
      active: inCategory.filter(p => p.status !== "inactive" && p.status !== "archived").length,
      units: tracked.reduce((s, p) => s + (p.stock ?? 0), 0),
      low: inCategory.filter(isLow).length,
      out: inCategory.filter(isOut).length,
      value: tracked.reduce((s, p) => s + p.price * (p.stock ?? 0), 0),
      sold: inCategory.reduce((s, p) => s + (p.totalSold ?? 0), 0),
      avg: inCategory.length ? inCategory.reduce((s, p) => s + p.price, 0) / inCategory.length : 0,
      cur,
    }
  }, [inCategory, currency])

  function pick(id: string) { setSelectedId(id); setProdPage(0); setProdSearch(""); setStockFilter("all") }

  async function create(data: FormState) {
    const res = await fetch("/api/ec/categories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
    const d = await res.json().catch(() => null)
    if (!res.ok) { setToast({ text: d?.error ?? "Could not create the category", err: true }); return }
    setForm(null)
    if (d?.category?.id) pick(d.category.id)
    setToast({ text: `${data.name} created.` })
    await load()
  }
  async function update(id: string, data: FormState) {
    const res = await fetch(`/api/ec/categories/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
    if (!res.ok) { const d = await res.json().catch(() => ({})); setToast({ text: d.error ?? "Could not save", err: true }); return }
    setForm(null); setToast({ text: "Saved." })
    await load()
  }
  async function remove(c: Category) {
    const res = await fetch(`/api/ec/categories/${c.id}`, { method: "DELETE" })
    setConfirmDel(null)
    if (!res.ok) { const d = await res.json().catch(() => ({})); setToast({ text: d.error ?? "Could not delete", err: true }); return }
    if (selectedId === c.id) setSelectedId(null)
    setToast({ text: `${c.name} deleted. Its products are now uncategorised.` })
    await load()
  }
  async function move(p: Product, categoryId: string) {
    const res = await fetch(`/api/ec/products/${p.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ categoryId: categoryId || null }) })
    if (!res.ok) { const d = await res.json().catch(() => ({})); setToast({ text: d.error ?? "Could not move it", err: true }); return }
    setQuick(null)
    const to = categories.find(c => c.id === categoryId)?.name ?? "no category"
    setToast({ text: `${p.name} moved to ${to}.` })
    await load()
  }

  return (
    <>
      <Header title="Categories" actions={<button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setForm("new")}><Plus size={14} /> New category</button>} />
      <main className="g-main cgx-main">
        <section className="g-card cgx" aria-label="Store categories">
          {loading ? (
            <div className="cgx-empty is-full"><span>Loading categories…</span></div>
          ) : categories.length === 0 ? (
            <div className="cgx-empty is-full">
              <ShelfArt icon="Package" />
              <strong>No categories yet</strong>
              <span>Group spare parts, consumables and workshop items so they're easy to find at the counter and in the shop.</span>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setForm("new")}><Plus size={14} /> New category</button>
            </div>
          ) : (
            <>
              {/* ── Left: categories ── */}
              <aside className="cgx-dir" aria-label="Categories">
                <div className="cgx-dir-head">
                  <label className="cgx-search">
                    <Search size={15} aria-hidden="true" />
                    <input value={catSearch} onChange={e => { setCatSearch(e.target.value); setCatPage(0) }} placeholder={`Search ${categories.length} categories`} aria-label="Search categories" />
                    {catSearch && <button type="button" onClick={() => { setCatSearch(""); setCatPage(0) }} aria-label="Clear search"><X size={13} /></button>}
                  </label>
                </div>
                <div ref={dir.ref} className="cgx-dir-list" role="listbox" aria-label="Categories">
                  {pagedCats.length === 0 ? <div className="cgx-dir-none">No category matches.</div> : pagedCats.map(c => {
                    const on = selected?.id === c.id
                    return (
                      <button key={c.id} type="button" role="option" aria-selected={on} className={`cgx-dir-item${on ? " is-on" : ""}`} onClick={() => pick(c.id)}>
                        <span className="cgx-tile-ic"><Glyph name={c.icon} size={16} /></span>
                        <span className="cgx-two"><strong>{c.name}</strong><small>{c.description || `/${c.slug}`}</small></span>
                        <span className="cgx-dir-n">{countOf(c)}</span>
                      </button>
                    )
                  })}
                </div>
                <div className="cgx-pager-row">
                  <span>{filteredCats.length === 0 ? "0" : `${cpg * catPer + 1}–${Math.min(filteredCats.length, cpg * catPer + catPer)} of ${filteredCats.length}`}</span>
                  {catPages > 1 && (
                    <div className="cgx-pager">
                      <button type="button" onClick={() => setCatPage(cpg - 1)} disabled={cpg === 0} aria-label="Previous categories"><ChevronLeft size={15} /></button>
                      <button type="button" onClick={() => setCatPage(cpg + 1)} disabled={cpg >= catPages - 1} aria-label="Next categories"><ChevronRight size={15} /></button>
                    </div>
                  )}
                </div>
                <div className="cgx-mix" aria-label="Where your products sit">
                  <div className="cgx-mix-title">Where your products sit</div>
                  {chart.map(({ c, n }) => (
                    <button key={c.id} type="button" className="cgx-mix-row" onClick={() => pick(c.id)} title={`${c.name}: ${n}`}>
                      <Glyph name={c.icon} size={13} />
                      <span className="cgx-mix-name">{c.name}</span>
                      <span className="cgx-mix-bar"><i style={{ width: `${Math.max(4, (n / chartMax) * 100)}%` }} /></span>
                      <span className="cgx-mix-n">{n}</span>
                    </button>
                  ))}
                  {uncategorised > 0 && <div className="cgx-mix-note">{uncategorised} product{uncategorised === 1 ? " has" : "s have"} no category</div>}
                </div>
              </aside>

              {/* ── Right: the selected category ── */}
              {selected && (
                <div className="cgx-pane">
                  <div className="cgx-head">
                    <span className="cgx-tile-ic is-lg">
                      {selected.image
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={selected.image} alt="" />
                        : <Glyph name={selected.icon} size={24} />}
                    </span>
                    <div className="cgx-head-title">
                      <div className="cgx-head-row">
                        <h2>{selected.name}</h2>
                        <span className="g-badge g-badge-gray">{selected.isActive !== false ? "Active" : "Hidden"}</span>
                      </div>
                      <p>/{selected.slug}{selected.description ? ` · ${selected.description}` : ""}</p>
                    </div>
                    <div className="cgx-head-acts">
                      <Link href={`/dashboard/store/products/new?category=${selected.id}`} className="g-btn g-btn-primary g-btn-sm"><Plus size={14} /> Add item</Link>
                      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setForm(selected)}><Edit size={14} /> Edit</button>
                      <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setConfirmDel(selected)} aria-label={`Delete ${selected.name}`}><Trash2 size={15} /></button>
                    </div>
                  </div>

                  <div className="cgx-stats">
                    <div className="cgx-stat"><span className="cgx-stat-ic"><Package size={16} /></span><span><strong>{m.total}</strong><small>{m.active} active</small></span></div>
                    <button type="button" className={`cgx-stat${m.low + m.out ? " is-warn" : ""}`} onClick={() => { setStockFilter(m.out ? "out" : "low"); setProdPage(0) }} disabled={!(m.low + m.out)}>
                      <span className="cgx-stat-ic"><Boxes size={16} /></span><span><strong>{m.units.toLocaleString("en-GB")}</strong><small>{m.out ? `${m.out} out · ` : ""}{m.low ? `${m.low} low` : m.out ? "" : "Stock healthy"}</small></span>
                    </button>
                    <div className="cgx-stat"><span className="cgx-stat-ic"><Wallet size={16} /></span><span><strong>{fmtMoney(m.value, m.cur)}</strong><small>Stock value · avg {fmtMoney(m.avg, m.cur)}</small></span></div>
                    <div className="cgx-stat"><span className="cgx-stat-ic"><ShoppingCart size={16} /></span><span><strong>{m.sold.toLocaleString("en-GB")}</strong><small>Units sold</small></span></div>
                  </div>

                  <div className="cgx-toolbar">
                    <div className="cgx-seg" role="radiogroup" aria-label="Stock">
                      {([["all", "All", m.total], ["low", "Low", m.low], ["out", "Out", m.out]] as const).map(([v, l, n]) => (
                        <button key={v} type="button" role="radio" aria-checked={stockFilter === v} className={stockFilter === v ? "is-on" : ""} onClick={() => { setStockFilter(v); setProdPage(0) }}>
                          {l}<span className="cgx-count">{n}</span>
                        </button>
                      ))}
                    </div>
                    <label className="cgx-search is-grow">
                      <Search size={15} aria-hidden="true" />
                      <input value={prodSearch} onChange={e => { setProdSearch(e.target.value); setProdPage(0) }} placeholder={`Search in ${selected.name}`} aria-label={`Search products in ${selected.name}`} />
                      {prodSearch && <button type="button" onClick={() => setProdSearch("")} aria-label="Clear search"><X size={13} /></button>}
                    </label>
                    <Link href={`/dashboard/store/products?category=${selected.id}`} className="g-btn g-btn-ghost g-btn-sm">Manage products <ArrowUpRight size={14} /></Link>
                  </div>

                  <div ref={grid.ref} className="cgx-grid-area">
                    {grid.w > 0 && (
                      <div className="cgx-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: `${TILE_H}px` }}>
                        {pageProducts.map(p => {
                          const low = isLow(p), out = isOut(p)
                          return (
                            <button key={p.id} type="button" className="cgx-tile" onClick={() => setQuick(p)} aria-label={`Quick view ${p.name}`}>
                              <span className="cgx-tile-img">
                                {p.thumbnail
                                  // eslint-disable-next-line @next/next/no-img-element
                                  ? <img src={p.thumbnail} alt="" loading="lazy" />
                                  : <Glyph name={selected.icon} size={30} />}
                                {(low || out) && <span className={`cgx-flag${out ? " is-out" : ""}`}>{out ? "Out of stock" : "Low stock"}</span>}
                              </span>
                              <span className="cgx-tile-body">
                                <strong>{p.name}</strong>
                                <small>{[p.sku, p.brand].filter(Boolean).join(" · ") || "No part number"}</small>
                                <span className="cgx-tile-foot">
                                  <b>{fmtMoney(p.price, p.currency || m.cur)}</b>
                                  <em>{p.trackInventory && p.stock !== null ? `${p.stock} in stock` : "Not tracked"}</em>
                                </span>
                              </span>
                            </button>
                          )
                        })}
                        {artRows > 0 && (
                          <div className="cgx-fill" style={{ gridColumn: "1 / -1", gridRow: `span ${artRows}` }}>
                            <ShelfArt icon={selected.icon} />
                            <div className="cgx-fill-text">
                              <strong>{shown.length === 0
                                ? (inCategory.length === 0 ? `Nothing in ${selected.name} yet` : "Nothing matches")
                                : `Room for more in ${selected.name}`}</strong>
                              <span>{inCategory.length === 0
                                ? "Add the parts and items you sell here, or move products in from another category."
                                : shown.length === 0 ? "Try another search or stock filter." : "Add items so customers and the counter find them here."}</span>
                              {inCategory.length === 0 || shown.length > 0 ? (
                                <Link href={`/dashboard/store/products/new?category=${selected.id}`} className="g-btn g-btn-primary g-btn-sm"><Plus size={14} /> Add item</Link>
                              ) : (
                                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => { setProdSearch(""); setStockFilter("all") }}>Clear filters</button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {toast && (
                      <div className={`cgx-toast${toast.err ? " is-err" : ""}`} role="status">
                        <span>{toast.text}</span>
                        <button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
                      </div>
                    )}
                  </div>

                  <div className="cgx-pager-row is-foot">
                    <span>{shown.length === 0 ? "0 items" : `${ppg * per + 1}–${Math.min(shown.length, ppg * per + per)} of ${shown.length} item${shown.length === 1 ? "" : "s"}`}</span>
                    {prodPages > 1 && (
                      <div className="cgx-pager">
                        <button type="button" onClick={() => setProdPage(ppg - 1)} disabled={ppg === 0} aria-label="Previous items"><ChevronLeft size={15} /></button>
                        <span>{ppg + 1} / {prodPages}</span>
                        <button type="button" onClick={() => setProdPage(ppg + 1)} disabled={ppg >= prodPages - 1} aria-label="Next items"><ChevronRight size={15} /></button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </main>

      {form === "new" && <CategoryForm onSave={create} onClose={() => setForm(null)} />}
      {form && form !== "new" && (
        <CategoryForm initial={{ name: form.name, description: form.description ?? "", icon: form.icon, color: form.color }} onSave={d => update(form.id, d)} onClose={() => setForm(null)} />
      )}

      {confirmDel && (
        <Modal title={`Delete ${confirmDel.name}?`} onClose={() => setConfirmDel(null)}
          footer={<>
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setConfirmDel(null)}>Keep it</button>
            <button type="button" className="g-btn g-btn-danger g-btn-sm" onClick={() => remove(confirmDel)}><Trash2 size={14} /> Delete category</button>
          </>}>
          <div className="cgx-confirm">
            <span className="cgx-tile-ic is-lg is-warn"><AlertTriangle size={22} /></span>
            <p>The {countOf(confirmDel)} product{countOf(confirmDel) === 1 ? "" : "s"} in it stay in your store but won&apos;t have a category until you move them. This can&apos;t be undone.</p>
          </div>
        </Modal>
      )}

      {quick && <QuickView p={quick} icon={selected?.icon ?? "Package"} categories={categories} fallbackCurrency={m.cur} onMove={move} onClose={() => setQuick(null)} />}
    </>
  )
}

function QuickView({ p, icon, categories, fallbackCurrency, onMove, onClose }: {
  p: Product; icon: string; categories: Category[]; fallbackCurrency: string
  onMove: (p: Product, categoryId: string) => Promise<void>; onClose: () => void
}) {
  const [to, setTo] = useState(p.categoryId ?? "")
  const [busy, setBusy] = useState(false)
  const cur = p.currency || fallbackCurrency
  const margin = p.cost != null && p.price > 0 ? Math.round(((p.price - p.cost) / p.price) * 100) : null
  const stock = p.trackInventory && p.stock !== null ? `${p.stock} in stock · reorder at ${p.minStock}` : "Stock not tracked"
  return (
    <Modal title={p.name} onClose={onClose} wide
      footer={<>
        <Link href={`/dashboard/store/products/${p.id}`} className="g-btn g-btn-primary g-btn-sm">Open product <ArrowUpRight size={14} /></Link>
      </>}>
      <div className="cgx-quick">
        <span className="cgx-quick-img">
          {p.thumbnail
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={p.thumbnail} alt={p.name} />
            : <Glyph name={icon} size={44} />}
        </span>
        <div className="cgx-quick-info">
          <dl className="cgx-facts">
            <div><dt>Price</dt><dd>{fmtMoney(p.price, cur)}</dd></div>
            <div><dt>Cost</dt><dd>{p.cost != null ? fmtMoney(p.cost, cur) : "—"}{margin != null ? <small> · {margin}% margin</small> : null}</dd></div>
            <div><dt>Stock</dt><dd className={isOut(p) || isLow(p) ? "is-warn" : ""}>{stock}</dd></div>
            <div><dt>Sold</dt><dd>{p.totalSold.toLocaleString("en-GB")}</dd></div>
            <div><dt>Part number</dt><dd className="g-mono">{p.sku ?? "—"}</dd></div>
            <div><dt>Brand</dt><dd>{p.brand ?? "—"}</dd></div>
          </dl>
          <div className="cgx-move">
            <label className="g-label" htmlFor="cgx-move">Move to category</label>
            <div className="cgx-move-row">
              <select id="cgx-move" className="g-select" value={to} onChange={e => setTo(e.target.value)}>
                <option value="">No category</option>
                {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy || to === (p.categoryId ?? "")} onClick={async () => { setBusy(true); await onMove(p, to); setBusy(false) }}>
                {busy ? "Moving…" : "Move"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}
