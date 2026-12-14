"use client"

/**
 * Store categories (/dashboard/store/categories) as one card filling the screen, no scrolling.
 * Left: "All categories" then the categories themselves (search, paged to fit — 30 or 300 just
 * page). Right: either the overview (every category ranked with its share of the catalogue,
 * paged to fit) or the chosen category — description, a summary line, figures, then its products
 * as info cards (photo, name, description, part number, price, free/held stock) paged to fit.
 * A product opens in a quick-view popup (move it to another category there); creating, editing
 * and deleting a category are popups too.
 */

import { useState, useEffect, useMemo, useCallback } from "react"
import Link from "next/link"
import { createPortal } from "react-dom"
import { Header } from "@/components/layout/header"
import { AlertTriangle, ArrowUpRight, Boxes, LayoutGrid, ChevronLeft, ChevronRight, Edit, Package, Plus, Search, ShoppingCart, Trash2, Wallet, X } from "lucide-react"
import { Glyph } from "@/components/ui/glyph"
import { useCurrency } from "@/lib/currency-context"
import "./categories.css"

type Category = {
  id: string; name: string; slug: string; description: string | null; icon: string; color: string
  isActive: boolean; productCount?: number; image?: string | null
}
type Product = {
  id: string; name: string; sku: string | null; brand: string | null; price: number; cost: number | null
  stock: number | null; onHand?: number | null; held?: number; minStock: number; status: string; categoryId: string | null; categoryName: string | null
  totalSold: number; trackInventory: boolean; currency: string; thumbnail?: string | null
  description?: string | null; shortDesc?: string | null
}
type StockFilter = "all" | "low" | "out"
type OvSort = "items" | "value" | "alerts"
type CatFigures = { c: Category; items: number; units: number; value: number; low: number; out: number }

type FormState = { name: string; description: string; icon: string; color: string }
const DEFAULT_FORM: FormState = { name: "", description: "", icon: "Package", color: "#64748b" }
const DIR_ROW = 60
const TILE_MIN_W = 320
const TILE_H = 128
const GAP = 12
const OV_ROW = 56
const OV_HEAD = 34

const fmtMoney = (amount: number, currency: string) => `${currency} ${Math.round(amount).toLocaleString("en-GB")}`
const isLow = (p: Product) => p.trackInventory && p.stock !== null && p.stock > 0 && p.stock <= p.minStock
const isOut = (p: Product) => p.trackInventory && p.stock !== null && p.stock <= 0
const plainText = (v?: string | null) => (v ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
const descOf = (p: Product) => plainText(p.shortDesc) || plainText(p.description)
function stockLabel(p: Product) {
  if (!p.trackInventory || p.stock === null) return "Stock not tracked"
  const held = p.held ?? 0
  if (p.stock <= 0) return held > 0 ? `None free · ${held} held` : "Out of stock"
  return held > 0 ? `${p.stock} free · ${held} held` : `${p.stock} in stock`
}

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
  const [overview, setOverview] = useState(true)
  const [ovSort, setOvSort] = useState<OvSort>("items")
  const [ovPage, setOvPage] = useState(0)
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
  const ov = useBox()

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
    window.addEventListener("gulax:filter-query", onFilter)
    return () => window.removeEventListener("gulax:filter-query", onFilter)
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

  // ── Right (overview): every category with its figures, ranked, paged to fit ──
  const figures = useMemo<CatFigures[]>(() => categories.map(c => {
    const list = productsByCategory.get(c.id) ?? []
    const tracked = list.filter(p => p.trackInventory && p.stock !== null)
    return {
      c, items: list.length,
      units: tracked.reduce((s, p) => s + Math.max(0, p.stock ?? 0), 0),
      value: tracked.reduce((s, p) => s + p.price * Math.max(0, p.stock ?? 0), 0),
      low: list.filter(isLow).length, out: list.filter(isOut).length,
    }
  }), [categories, productsByCategory])
  const ovRows = useMemo(() => {
    const q = catSearch.trim().toLowerCase()
    const rows = q ? figures.filter(f => [f.c.name, f.c.slug, f.c.description].some(v => (v ?? "").toLowerCase().includes(q))) : figures
    const key = (f: CatFigures) => ovSort === "value" ? f.value : ovSort === "alerts" ? f.out * 1000 + f.low : f.items
    return [...rows].sort((a, b) => key(b) - key(a) || a.c.name.localeCompare(b.c.name))
  }, [figures, catSearch, ovSort])
  const ovMax = Math.max(1, ...figures.map(f => ovSort === "value" ? f.value : ovSort === "alerts" ? f.out + f.low : f.items))
  const ovPer = Math.max(1, Math.floor((ov.h - OV_HEAD) / OV_ROW))
  const ovPages = Math.max(1, Math.ceil(ovRows.length / ovPer))
  const opg = Math.min(ovPage, ovPages - 1)
  const ovPaged = ovRows.slice(opg * ovPer, opg * ovPer + ovPer)
  const totals = useMemo(() => ({
    value: figures.reduce((s, f) => s + f.value, 0),
    alerts: figures.reduce((s, f) => s + f.low + f.out, 0),
    empty: figures.filter(f => f.items === 0).length,
    cur: products[0]?.currency || currency || "TZS",
  }), [figures, products, currency])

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
  // One "add item" card in the next free slot of the last page, never a big filler block.
  const addSlot = shown.length > 0 && ppg === prodPages - 1 && pageProducts.length < per && !prodSearch && stockFilter === "all"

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
      held: tracked.reduce((s, p) => s + (p.held ?? 0), 0),
      brands: new Set(inCategory.map(p => (p.brand ?? "").trim().toLowerCase()).filter(Boolean)).size,
      minPrice: inCategory.length ? Math.min(...inCategory.map(p => p.price)) : 0,
      maxPrice: inCategory.length ? Math.max(...inCategory.map(p => p.price)) : 0,
      cur,
    }
  }, [inCategory, currency])
  const rank = selected ? [...figures].sort((a, b) => b.items - a.items).findIndex(f => f.c.id === selected.id) + 1 : 0
  const share = products.length ? Math.round((m.total / products.length) * 100) : 0
  const summary = selected ? [
    `${m.total} item${m.total === 1 ? "" : "s"}`,
    m.total ? `${share}% of the store, #${rank} of ${categories.length}` : null,
    m.brands ? `${m.brands} brand${m.brands === 1 ? "" : "s"}` : null,
    m.total ? (m.minPrice === m.maxPrice ? fmtMoney(m.minPrice, m.cur) : `${fmtMoney(m.minPrice, m.cur)} – ${fmtMoney(m.maxPrice, m.cur)}`) : null,
    m.held ? `${m.held} unit${m.held === 1 ? "" : "s"} held for orders` : null,
  ].filter(Boolean).join(" · ") : ""

  function pick(id: string) { setSelectedId(id); setOverview(false); setProdPage(0); setProdSearch(""); setStockFilter("all") }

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
    if (selectedId === c.id) { setSelectedId(null); setOverview(true) }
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
              {/* ── Left: categories (only the list, so nothing can squeeze or overlap it) ── */}
              <aside className="cgx-dir" aria-label="Categories">
                <div className="cgx-dir-head">
                  <label className="cgx-search">
                    <Search size={15} aria-hidden="true" />
                    <input value={catSearch} onChange={e => { setCatSearch(e.target.value); setCatPage(0); setOvPage(0) }} placeholder={`Search ${categories.length} categories`} aria-label="Search categories" />
                    {catSearch && <button type="button" onClick={() => { setCatSearch(""); setCatPage(0); setOvPage(0) }} aria-label="Clear search"><X size={13} /></button>}
                  </label>
                  <button type="button" className={`cgx-dir-item is-all${overview ? " is-on" : ""}`} aria-pressed={overview} onClick={() => setOverview(true)}>
                    <span className="cgx-tile-ic"><LayoutGrid size={16} /></span>
                    <span className="cgx-two"><strong>All categories</strong><small>{categories.length} categories · {products.length} items</small></span>
                  </button>
                </div>
                <div ref={dir.ref} className="cgx-dir-list" role="listbox" aria-label="Categories">
                  {pagedCats.length === 0 ? <div className="cgx-dir-none">No category matches.</div> : pagedCats.map(c => {
                    const on = !overview && selected?.id === c.id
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
                      <span>{cpg + 1} / {catPages}</span>
                      <button type="button" onClick={() => setCatPage(cpg - 1)} disabled={cpg === 0} aria-label="Previous categories"><ChevronLeft size={15} /></button>
                      <button type="button" onClick={() => setCatPage(cpg + 1)} disabled={cpg >= catPages - 1} aria-label="Next categories"><ChevronRight size={15} /></button>
                    </div>
                  )}
                </div>
              </aside>

              {/* ── Right: overview of every category ── */}
              {overview || !selected ? (
                <div className="cgx-pane">
                  <div className="cgx-head">
                    <span className="cgx-tile-ic is-lg"><LayoutGrid size={24} /></span>
                    <div className="cgx-head-title">
                      <div className="cgx-head-row"><h2>All categories</h2></div>
                      <p className="cgx-desc">Where your products sit. Pick a category to see its items, or rank them by items, stock value or stock alerts.</p>
                    </div>
                  </div>
                  <div className="cgx-stats">
                    <div className="cgx-stat"><span className="cgx-stat-ic"><LayoutGrid size={16} /></span><span><strong>{categories.length}</strong><small>{totals.empty ? `${totals.empty} empty` : "All in use"}</small></span></div>
                    <div className="cgx-stat"><span className="cgx-stat-ic"><Package size={16} /></span><span><strong>{products.length}</strong><small>{uncategorised > 0 ? `${uncategorised} without a category` : "All categorised"}</small></span></div>
                    <div className="cgx-stat"><span className="cgx-stat-ic"><Wallet size={16} /></span><span><strong>{fmtMoney(totals.value, totals.cur)}</strong><small>Stock value</small></span></div>
                    <button type="button" className={`cgx-stat${totals.alerts ? " is-warn" : ""}`} onClick={() => { setOvSort("alerts"); setOvPage(0) }} disabled={!totals.alerts}>
                      <span className="cgx-stat-ic"><Boxes size={16} /></span><span><strong>{totals.alerts}</strong><small>{totals.alerts ? "Low or out of stock" : "Stock healthy"}</small></span>
                    </button>
                  </div>
                  <div className="cgx-toolbar">
                    <div className="cgx-seg" role="radiogroup" aria-label="Rank by">
                      {([["items", "Items"], ["value", "Stock value"], ["alerts", "Alerts"]] as const).map(([v, l]) => (
                        <button key={v} type="button" role="radio" aria-checked={ovSort === v} className={ovSort === v ? "is-on" : ""} onClick={() => { setOvSort(v); setOvPage(0) }}>{l}</button>
                      ))}
                    </div>
                    {catSearch && <span className="cgx-hint">Matching “{catSearch}”</span>}
                  </div>
                  <div ref={ov.ref} className="cgx-grid-area">
                    {ov.h > 0 && (
                      <div className="cgx-ov" role="table" aria-label="Categories ranked">
                        <div className="cgx-ov-row is-head" role="row">
                          <span role="columnheader">Category</span>
                          <span role="columnheader" className="cgx-ov-share">Share</span>
                          <span role="columnheader" className="is-num">Items</span>
                          <span role="columnheader" className="is-num cgx-ov-units">Units</span>
                          <span role="columnheader" className="is-num">Value</span>
                          <span role="columnheader" className="is-num">Alerts</span>
                        </div>
                        {ovPaged.length === 0 ? <div className="cgx-dir-none">No category matches.</div> : ovPaged.map(f => {
                          const metric = ovSort === "value" ? f.value : ovSort === "alerts" ? f.low + f.out : f.items
                          return (
                            <button key={f.c.id} type="button" role="row" className="cgx-ov-row" onClick={() => pick(f.c.id)} aria-label={`Open ${f.c.name}`}>
                              <span role="cell" className="cgx-ov-name">
                                <span className="cgx-tile-ic"><Glyph name={f.c.icon} size={15} /></span>
                                <span className="cgx-two"><strong>{f.c.name}</strong><small>{f.c.description || `/${f.c.slug}`}</small></span>
                              </span>
                              <span role="cell" className="cgx-ov-share"><span className="cgx-mix-bar"><i style={{ width: `${metric ? Math.max(3, (metric / ovMax) * 100) : 0}%` }} /></span></span>
                              <span role="cell" className="is-num"><b>{f.items}</b></span>
                              <span role="cell" className="is-num cgx-ov-units">{f.units.toLocaleString("en-GB")}</span>
                              <span role="cell" className="is-num">{fmtMoney(f.value, totals.cur)}</span>
                              <span role="cell" className={`is-num${f.out ? " is-warn" : ""}`}>{f.low + f.out ? `${f.out ? `${f.out} out` : ""}${f.out && f.low ? " · " : ""}${f.low ? `${f.low} low` : ""}` : "—"}</span>
                            </button>
                          )
                        })}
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
                    <span>{ovRows.length === 0 ? "0 categories" : `${opg * ovPer + 1}–${Math.min(ovRows.length, opg * ovPer + ovPer)} of ${ovRows.length} categories`}</span>
                    {ovPages > 1 && (
                      <div className="cgx-pager">
                        <button type="button" onClick={() => setOvPage(opg - 1)} disabled={opg === 0} aria-label="Previous categories"><ChevronLeft size={15} /></button>
                        <span>{opg + 1} / {ovPages}</span>
                        <button type="button" onClick={() => setOvPage(opg + 1)} disabled={opg >= ovPages - 1} aria-label="Next categories"><ChevronRight size={15} /></button>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                /* ── Right: the selected category ── */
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
                        <span className="cgx-slug">/{selected.slug}</span>
                      </div>
                      {selected.description
                        ? <p className="cgx-desc" title={selected.description}>{selected.description}</p>
                        : <button type="button" className="cgx-desc is-missing" onClick={() => setForm(selected)}>No description yet. Add one so the counter and shop know what belongs here.</button>}
                      <p className="cgx-summary">{summary}</p>
                    </div>
                    <div className="cgx-head-acts">
                      <Link href={`/dashboard/store/products/new?category=${selected.id}`} className="g-btn g-btn-primary g-btn-sm"><Plus size={14} /> <span className="cgx-lbl">Add item</span></Link>
                      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setForm(selected)} aria-label={`Edit ${selected.name}`}><Edit size={14} /> <span className="cgx-lbl">Edit</span></button>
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
                    {grid.w > 0 && (shown.length === 0 ? (
                      <div className="cgx-fill">
                        <ShelfArt icon={selected.icon} />
                        <div className="cgx-fill-text">
                          <strong>{inCategory.length === 0 ? `Nothing in ${selected.name} yet` : "Nothing matches"}</strong>
                          <span>{inCategory.length === 0
                            ? "Add the parts and items you sell here, or move products in from another category."
                            : "Try another search or stock filter."}</span>
                          {inCategory.length === 0 ? (
                            <Link href={`/dashboard/store/products/new?category=${selected.id}`} className="g-btn g-btn-primary g-btn-sm"><Plus size={14} /> Add item</Link>
                          ) : (
                            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => { setProdSearch(""); setStockFilter("all") }}>Clear filters</button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="cgx-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: `${TILE_H}px` }}>
                        {pageProducts.map(p => {
                          const low = isLow(p), out = isOut(p)
                          const desc = descOf(p)
                          return (
                            <button key={p.id} type="button" className="cgx-pc" onClick={() => setQuick(p)} aria-label={`Quick view ${p.name}`}>
                              <span className="cgx-pc-img">
                                {p.thumbnail
                                  // eslint-disable-next-line @next/next/no-img-element
                                  ? <img src={p.thumbnail} alt="" loading="lazy" />
                                  : <Glyph name={selected.icon} size={26} />}
                              </span>
                              <span className="cgx-pc-body">
                                <strong className="cgx-pc-name" title={p.name}>{p.name}</strong>
                                <small className="cgx-pc-meta">{[p.sku, p.brand].filter(Boolean).join(" · ") || "No part number"}</small>
                                <span className={`cgx-pc-desc${desc ? "" : " is-missing"}`}>{desc || "No description yet"}</span>
                                <span className="cgx-pc-foot">
                                  <span className={`cgx-pill${out ? " is-out" : low ? " is-low" : ""}`}>{low && !out ? `Low · ${stockLabel(p)}` : stockLabel(p)}</span>
                                  {p.totalSold > 0 && <span className="cgx-pc-sold">{p.totalSold.toLocaleString("en-GB")} sold</span>}
                                  {p.status !== "active" && <span className="cgx-pc-sold">{p.status === "draft" ? "Draft" : p.status === "inactive" || p.status === "archived" ? "Hidden" : p.status}</span>}
                                  <b className="cgx-pc-price">{fmtMoney(p.price, p.currency || m.cur)}</b>
                                </span>
                              </span>
                            </button>
                          )
                        })}
                        {addSlot && (
                          <Link href={`/dashboard/store/products/new?category=${selected.id}`} className="cgx-pc is-add">
                            <span className="cgx-pc-img"><Plus size={22} /></span>
                            <span className="cgx-pc-body">
                              <strong>Add an item</strong>
                              <span className="cgx-pc-desc">New part or product in {selected.name}</span>
                            </span>
                          </Link>
                        )}
                      </div>
                    ))}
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
  const stock = p.trackInventory && p.stock !== null ? `${stockLabel(p)} · reorder at ${p.minStock}` : "Stock not tracked"
  const desc = descOf(p)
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
          {desc && <p className="cgx-quick-desc">{desc}</p>}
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
