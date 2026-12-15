"use client"

/**
 * Store ▸ Products. One card that fills the screen: a single search, status / type / category
 * filters, a list (no grid) that pages to fit instead of scrolling, and a delete confirmation
 * popup. Neutral theme colours only: status and stock use the standard badges.
 * The money figures come from FinOps (managers only): stock valued at FinOps's moving-average cost,
 * the same stock at selling price, sales and cost of sales over 30 days, and the posted Inventory
 * (1300) balance to reconcile against. Others see counts instead.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ImportButton } from "@/components/import/import-dialog"
import { Header } from "@/components/layout/header"
import { useCurrency } from "@/lib/currency-context"
import { BookOpenCheck, ChevronLeft, ChevronRight, Copy, Eye, EyeOff, Package, PackageX, Pencil, Plus, Search, Star, Tag, Trash2, TrendingUp, Wallet, X } from "lucide-react"
import "./products.css"

type Category = { id: string; name: string }
type Product = {
  id: string; name: string; sku: string | null; brand: string | null; type: string; productType: string
  price: number; comparePrice: number | null; cost: number | null; stock: number | null; held?: number; minStock: number; unit: string
  status: string; isFeatured: boolean; thumbnail: string | null; categoryId: string | null; categoryName: string | null
  totalSold: number
}

type Fin = {
  id: string; avg_cost: number; qty: number; value_at_cost: number; value_at_price: number
  sold_qty_30d: number; revenue_30d: number; cogs_30d: number; revenue_all: number
}
type Finance = {
  currency: string
  totals: { value_at_cost: number; value_at_price: number; revenue_30d: number; cogs_30d: number; revenue_all: number; gl_inventory_balance: number | null }
  products: Fin[]
}

const STATUSES = [
  { v: "", l: "All" }, { v: "active", l: "Live" }, { v: "draft", l: "Draft" }, { v: "archived", l: "Archived" },
] as const
const TYPES = [{ v: "", l: "Products & services" }, { v: "product", l: "Products" }, { v: "service", l: "Services" }] as const
const ROW_H = 64
const HEAD_H = 48

const STATUS_BADGE: Record<string, { cls: string; label: string }> = {
  active: { cls: "g-badge g-badge-green", label: "Live" },
  draft: { cls: "g-badge g-badge-yellow", label: "Draft" },
  archived: { cls: "g-badge g-badge-gray", label: "Archived" },
}

function Stock({ p }: { p: Product }) {
  if (p.stock === null) return <span className="spl-stock">Not tracked</span>
  const held = p.held ? <small className="spl-held" title="Held for orders awaiting payment: still on the shelf, not free to sell">{p.held} held</small> : null
  if (p.stock <= 0) return <><span className="g-badge g-badge-red">{p.held ? "None free" : "Out of stock"}</span>{held}</>
  if (p.stock <= p.minStock) return <><span className="g-badge g-badge-yellow">{p.stock} {p.unit} · low</span>{held}</>
  return <><span className="spl-stock is-ok">{p.stock} {p.unit}</span>{held}</>
}

/** Rows that fit the measured list area. */
function useFitRows() {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [h, setH] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return { ref, rows: Math.max(1, Math.floor((h - HEAD_H) / ROW_H)), measured: h > 0 }
}

export default function ProductsPage() {
  const { format } = useCurrency()
  const router = useRouter()
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("")
  const [type, setType] = useState("")
  const [category, setCategory] = useState("")
  const [page, setPage] = useState(0)
  const [deleting, setDeleting] = useState<Product | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const fit = useFitRows()
  const [fin, setFin] = useState<Finance | null>(null)
  const [finState, setFinState] = useState<"loading" | "ok" | "denied" | "failed">("loading")

  const load = useCallback(() => {
    setLoading(true); setFailed(false)
    const q = new URLSearchParams()
    if (status) q.set("status", status)
    if (type) q.set("type", type)
    if (category) q.set("categoryId", category)
    fetch("/api/ec/products?" + q.toString())
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(d => setProducts(d.products ?? []))
      .catch(() => { setFailed(true); setProducts([]) })
      .finally(() => setLoading(false))
  }, [status, type, category])

  useEffect(() => { load() }, [load])
  const loadFinance = useCallback(() => {
    fetch("/api/ec/products/finance").then(async r => {
      if (r.status === 403 || r.status === 401) { setFinState("denied"); return }
      if (!r.ok) { setFinState("failed"); return }
      setFin(await r.json()); setFinState("ok")
    }).catch(() => setFinState("failed"))
  }, [])
  useEffect(() => { loadFinance() }, [loadFinance])
  const finById = useMemo(() => new Map((fin?.products ?? []).map(f => [f.id, f])), [fin])
  const counts = useMemo(() => ({
    live: products.filter(p => p.status === "active").length,
    low: products.filter(p => p.stock !== null && p.stock > 0 && p.stock <= p.minStock).length,
    out: products.filter(p => p.stock !== null && p.stock <= 0).length,
  }), [products])
  useEffect(() => {
    fetch("/api/ec/categories").then(r => (r.ok ? r.json() : { categories: [] })).then(d => setCategories(d.categories ?? [])).catch(() => {})
  }, [])
  useEffect(() => {
    if (!toast || toast.err) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toast])

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase()
    if (!s) return products
    return products.filter(p => p.name.toLowerCase().includes(s) || (p.sku ?? "").toLowerCase().includes(s) || (p.brand ?? "").toLowerCase().includes(s))
  }, [products, search])

  const per = fit.rows
  const pages = Math.max(1, Math.ceil(filtered.length / per))
  const pg = Math.min(page, pages - 1)
  const rows = filtered.slice(pg * per, pg * per + per)

  async function act(key: string, fn: () => Promise<Response>, ok: string) {
    setBusy(key)
    try {
      const res = await fn()
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        setToast({ err: true, text: d.error ?? "That didn't work. Try again." })
        return false
      }
      setToast({ text: ok })
      load(); loadFinance()
      return true
    } catch {
      setToast({ err: true, text: "Network problem. Try again." })
      return false
    } finally {
      setBusy(null)
    }
  }

  const togglePublish = (p: Product) => act(`pub-${p.id}`,
    () => fetch(`/api/ec/products/${p.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: p.status === "active" ? "draft" : "active" }) }),
    p.status === "active" ? `${p.name} is now a draft (hidden from the store).` : `${p.name} is live in the store.`)

  async function duplicate(p: Product) {
    setBusy(`dup-${p.id}`)
    try {
      const res = await fetch(`/api/ec/products/${p.id}`)
      if (!res.ok) throw new Error()
      const { product: full } = await res.json()
      const parse = (v: unknown, fb: unknown) => { try { return typeof v === "string" ? JSON.parse(v) : v ?? fb } catch { return fb } }
      await act(`dup-${p.id}`, () => fetch("/api/ec/products", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...full, name: `${full.name} (Copy)`, status: "draft", images: parse(full.images, []), tags: parse(full.tags, []), meta: parse(full.meta, {}) }),
      }), `Copied as a draft: ${p.name} (Copy).`)
    } catch {
      setToast({ err: true, text: "Couldn't copy that product." })
      setBusy(null)
    }
  }

  async function remove(p: Product) {
    if (await act(`del-${p.id}`, () => fetch(`/api/ec/products/${p.id}`, { method: "DELETE" }), `Deleted ${p.name}.`)) setDeleting(null)
  }

  const reset = (fn: () => void) => { fn(); setPage(0) }

  return (
    <>
      <Header
        title="Products"
        badge={loading ? undefined : `${filtered.length} item${filtered.length === 1 ? "" : "s"}`}
        actions={<div style={{ display: "inline-flex", gap: 8 }}><ImportButton kind="products" className="g-btn g-btn-outline g-btn-sm" onImported={load} /><Link href="/dashboard/store/products/new" className="g-btn g-btn-primary g-btn-sm"><Plus size={14} /> Add product</Link></div>}
      />
      <main className="g-main spl-main">
        <section className="g-card spl" aria-label="Products">
          {finState === "ok" && fin ? (() => {
            const t = fin.totals
            const markup = t.value_at_price - t.value_at_cost
            const gm = t.revenue_30d > 0 ? Math.round(((t.revenue_30d - t.cogs_30d) / t.revenue_30d) * 100) : null
            const diff = t.gl_inventory_balance == null ? null : t.gl_inventory_balance - t.value_at_cost
            return (
              <div className="spl-stats">
                <div className="spl-stat"><span className="spl-stat-ic"><Wallet size={16} /></span>
                  <span><strong>{format(t.value_at_cost)}</strong><small>Stock value at cost (FinOps average cost)</small></span></div>
                <div className="spl-stat"><span className="spl-stat-ic"><Tag size={16} /></span>
                  <span><strong>{format(t.value_at_price)}</strong><small>At selling price · {format(markup)} margin in stock</small></span></div>
                <div className="spl-stat"><span className="spl-stat-ic"><TrendingUp size={16} /></span>
                  <span><strong>{format(t.revenue_30d)}</strong><small>Sold in 30 days{gm != null ? ` · ${gm}% gross margin` : ""}</small></span></div>
                <div className={`spl-stat${diff != null && Math.abs(diff) >= 1 ? " is-warn" : ""}`} title="Posted balance of the Inventory account (1300) in FinOps. It covers all stock, not just the store.">
                  <span className="spl-stat-ic"><BookOpenCheck size={16} /></span>
                  <span>
                    <strong>{t.gl_inventory_balance == null ? "—" : format(t.gl_inventory_balance)}</strong>
                    <small>{t.gl_inventory_balance == null ? "No Inventory account (1300) in FinOps" : diff != null && Math.abs(diff) < 1 ? "Inventory in the books · matches" : `Inventory in the books · ${diff! > 0 ? "+" : "−"}${format(Math.abs(diff!))} vs store stock`}</small>
                  </span>
                </div>
              </div>
            )
          })() : (
            <div className="spl-stats">
              <div className="spl-stat"><span className="spl-stat-ic"><Package size={16} /></span><span><strong>{products.length}</strong><small>Items in this view</small></span></div>
              <div className="spl-stat"><span className="spl-stat-ic"><Eye size={16} /></span><span><strong>{counts.live}</strong><small>Live in the store</small></span></div>
              <div className={`spl-stat${counts.low ? " is-warn" : ""}`}><span className="spl-stat-ic"><Tag size={16} /></span><span><strong>{counts.low}</strong><small>Low on stock</small></span></div>
              <div className={`spl-stat${counts.out ? " is-warn" : ""}`}><span className="spl-stat-ic"><PackageX size={16} /></span>
                <span><strong>{counts.out}</strong><small>{finState === "denied" ? "Out of stock · money figures are for managers" : finState === "failed" ? "Out of stock · FinOps figures unavailable" : "Out of stock"}</small></span></div>
            </div>
          )}
          <div className="spl-toolbar">
            <label className="spl-search">
              <Search size={15} aria-hidden="true" />
              <input value={search} onChange={e => reset(() => setSearch(e.target.value))} placeholder="Search name, SKU or brand" aria-label="Search products" />
              {search && <button type="button" onClick={() => reset(() => setSearch(""))} aria-label="Clear search"><X size={13} /></button>}
            </label>
            <div className="spl-seg" role="radiogroup" aria-label="Status">
              {STATUSES.map(s => (
                <button key={s.v} type="button" role="radio" aria-checked={status === s.v} className={status === s.v ? "is-on" : ""} onClick={() => reset(() => setStatus(s.v))}>{s.l}</button>
              ))}
            </div>
            <select className="g-select spl-select" aria-label="Type" value={type} onChange={e => reset(() => setType(e.target.value))}>
              {TYPES.map(t => <option key={t.v} value={t.v}>{t.l}</option>)}
            </select>
            <select className="g-select spl-select" aria-label="Category" value={category} onChange={e => reset(() => setCategory(e.target.value))}>
              <option value="">All categories</option>
              {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>

          <div ref={fit.ref} className="spl-body">
            {loading ? (
              <div className="spl-empty">Loading products…</div>
            ) : failed ? (
              <div className="spl-empty"><span>Products couldn&apos;t be loaded.</span><button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={load}>Try again</button></div>
            ) : filtered.length === 0 ? (
              <div className="spl-empty">
                <Package size={28} aria-hidden="true" />
                <span>{search || status || type || category ? "Nothing matches these filters." : "No products yet."}</span>
                {!(search || status || type || category) && <Link href="/dashboard/store/products/new" className="g-btn g-btn-primary g-btn-sm"><Plus size={14} /> Add product</Link>}
              </div>
            ) : fit.measured && (
              <table className="g-table spl-table">
                <thead>
                  <tr>
                    <th>Product</th><th className="spl-col-cat">Category</th><th className="num spl-col-price">Price</th><th className="spl-col-stock">Stock</th>
                    {fin && <th className="num spl-col-value">Stock value</th>}
                    {fin && <th className="num spl-col-sales">Sales · 30 days</th>}
                    <th className="spl-col-status">Status</th><th className="spl-col-acts" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map(p => {
                    const st = STATUS_BADGE[p.status] ?? STATUS_BADGE.draft
                    const f = finById.get(p.id)
                    const unitCost = f && f.avg_cost > 0 ? f.avg_cost : p.cost
                    const margin = unitCost != null && p.price > 0 ? Math.round(((p.price - unitCost) / p.price) * 100) : null
                    return (
                      <tr key={p.id} className="spl-row" onClick={() => router.push(`/dashboard/store/products/${p.id}`)}>
                        <td>
                          <div className="spl-name">
                            <span className="spl-thumb">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              {p.thumbnail ? <img src={p.thumbnail} alt="" /> : <Package size={18} aria-hidden="true" />}
                            </span>
                            <span className="spl-name-text">
                              <strong>{p.name}{p.isFeatured && <Star size={11} className="spl-star" aria-label="Featured" />}</strong>
                              <small>{[p.sku, p.brand, p.type === "service" || p.stock === null ? "Service" : null].filter(Boolean).join(" · ") || "—"}</small>
                            </span>
                          </div>
                        </td>
                        <td className="spl-col-cat g-td-muted">{p.categoryName ?? "—"}</td>
                        <td className="num spl-col-price">
                          <strong>{format(p.price)}</strong>
                          {margin != null ? <small className={`spl-was is-plain${margin < 0 ? " is-neg" : ""}`} title={`Cost ${format(unitCost!)}${f && f.avg_cost > 0 ? " (FinOps average)" : ""}`}>{margin}% margin</small>
                            : p.comparePrice ? <small className="spl-was">{format(p.comparePrice)}</small> : null}
                        </td>
                        <td className="spl-col-stock"><Stock p={p} />{p.totalSold > 0 && <small className="spl-sold">{p.totalSold} sold</small>}</td>
                        {fin && (
                          <td className="num spl-col-value">
                            {f && f.value_at_cost > 0 ? <><strong>{format(f.value_at_cost)}</strong><small className="spl-was is-plain">at {format(f.avg_cost)} each</small></> : <span className="g-td-muted">—</span>}
                          </td>
                        )}
                        {fin && (
                          <td className="num spl-col-sales">
                            {f && f.revenue_30d > 0 ? <><strong>{format(f.revenue_30d)}</strong><small className="spl-was is-plain">{f.sold_qty_30d} sold · cost {format(f.cogs_30d)}</small></> : <span className="g-td-muted">—</span>}
                          </td>
                        )}
                        <td className="spl-col-status"><span className={st.cls}>{st.label}</span></td>
                        <td className="spl-acts spl-col-acts" onClick={e => e.stopPropagation()}>
                          <button type="button" className="spl-icon" onClick={() => void togglePublish(p)} disabled={busy !== null}
                            title={p.status === "active" ? "Hide from the store" : "Publish to the store"} aria-label={p.status === "active" ? `Hide ${p.name} from the store` : `Publish ${p.name}`}>
                            {p.status === "active" ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                          <Link href={`/dashboard/store/products/${p.id}`} className="spl-icon" title="Edit" aria-label={`Edit ${p.name}`}><Pencil size={15} /></Link>
                          <button type="button" className="spl-icon" onClick={() => void duplicate(p)} disabled={busy !== null} title="Duplicate" aria-label={`Duplicate ${p.name}`}><Copy size={15} /></button>
                          <button type="button" className="spl-icon is-danger" onClick={() => setDeleting(p)} disabled={busy !== null} title="Delete" aria-label={`Delete ${p.name}`}><Trash2 size={15} /></button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            {toast && (
              <div className={`spl-toast${toast.err ? " is-err" : ""}`} role={toast.err ? "alert" : "status"}>
                {toast.text}<button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
              </div>
            )}
          </div>

          <footer className="spl-foot">
            <span>{filtered.length === 0 ? "0 items" : `${pg * per + 1}–${Math.min(filtered.length, pg * per + per)} of ${filtered.length}`}</span>
            {pages > 1 && (
              <div className="spl-pager">
                <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous page"><ChevronLeft size={16} /></button>
                <span>{pg + 1} / {pages}</span>
                <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={16} /></button>
              </div>
            )}
          </footer>
        </section>
      </main>

      {deleting && (
        <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) setDeleting(null) }}>
          <div className="g-modal" role="dialog" aria-modal="true" aria-label="Delete product" style={{ maxWidth: 440 }}>
            <div className="g-modal-header" style={{ padding: "14px 18px" }}>
              <div className="g-modal-title">Delete product</div>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setDeleting(null)} aria-label="Close"><X size={15} /></button>
            </div>
            <div className="g-modal-body" style={{ padding: 18 }}>
              <p style={{ margin: 0 }}>Delete <strong>{deleting.name}</strong>?</p>
              <p className="g-td-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>It is removed from the store and the catalogue. This can&apos;t be undone; to just hide it, use Draft instead.</p>
            </div>
            <div className="g-modal-footer" style={{ padding: "12px 18px" }}>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setDeleting(null)}>Cancel</button>
              <button type="button" className="g-btn g-btn-danger g-btn-sm" onClick={() => void remove(deleting)} disabled={busy !== null}><Trash2 size={14} /> {busy?.startsWith("del-") ? "Deleting…" : "Delete"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
