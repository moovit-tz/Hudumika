"use client"

/**
 * Store ▸ Product. One card that fills the screen — header band (photo, name, status, key facts,
 * Save/Delete), tabs for Overview · Pricing & stock · Details · Photos · Organise, and a footer
 * that shows unsaved changes. Nothing scrolls the page; all fields save together.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useParams } from "next/navigation"
import { ArrowLeft, Boxes, FileText, Image as ImageIcon, Package, Plus, Save, Search, Star, Tags, Trash2, Upload, Wallet, X } from "lucide-react"
import { openGerejiSearch, PageCrumbs } from "@/components/layout/header"
import { Glyph } from "@/components/ui/glyph"
import { useCurrency } from "@/lib/currency-context"
import { equipmentType } from "@/lib/equipment-types"
import { productFields } from "@/lib/product-fields"
import "./product-detail.css"
import { NumberInput } from "@/components/ui/number-input"

type Category = { id: string; name: string }

const PRODUCT_TYPES = [
  { value: "spare_part", type: "product", icon: "Wrench", label: "Spare part / product" },
  { value: "insurance", type: "service", icon: "ShieldCheck", label: "Insurance product" },
  { value: "finance", type: "service", icon: "Wallet", label: "Finance / loan" },
  { value: "other", type: "service", icon: "Cog", label: "Other service" },
]
const UNITS = ["piece", "set", "pair", "litre", "kg", "metre", "box", "roll", "bag", "each"]
const STATUSES = [{ v: "draft", l: "Draft" }, { v: "active", l: "Live" }, { v: "archived", l: "Archived" }]
type Tab = "overview" | "pricing" | "details" | "photos" | "organise"

const EMPTY = {
  name: "", sku: "", brand: "", description: "", shortDesc: "",
  price: "", comparePrice: "", cost: "", stock: "", minStock: "0", unit: "piece", weight: "", categoryId: "",
}

export default function EditProductPage() {
  const router = useRouter()
  const { id } = useParams<{ id: string }>()
  const { currency, format } = useCurrency()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [productType, setProductType] = useState("spare_part")
  const [images, setImages] = useState<string[]>([])
  const [uploading, setUploading] = useState(false)
  const [tags, setTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState("")
  const [featured, setFeatured] = useState(false)
  const [status, setStatus] = useState("draft")
  const [totalSold, setTotalSold] = useState(0)
  const [form, setForm] = useState(EMPTY)
  const [tab, setTab] = useState<Tab>("overview")
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [baseline, setBaseline] = useState("")
  // Everything in meta when loaded (industry, fitment…): saving keeps keys this page doesn't show.
  const metaBase = useRef<Record<string, string>>({})
  /** Industry-specific answers (what it fits, condition, cover type…), same keys as Add product. */
  const [extra, setExtra] = useState<Record<string, string>>({})
  const [industry, setIndustry] = useState("custom")
  const [industries, setIndustries] = useState<{ key: string; name: string }[]>([])
  const fileRef = useRef<HTMLInputElement>(null)

  const selectedType = PRODUCT_TYPES.find(t => t.value === productType) ?? PRODUCT_TYPES[0]
  const isProduct = selectedType.type === "product"
  const setF = (key: keyof typeof EMPTY, val: string) => setForm(prev => ({ ...prev, [key]: val }))

  const snapshot = () => JSON.stringify({ form, productType, images, tags, featured, status, extra, industry })
  const dirty = !loading && baseline !== "" && baseline !== snapshot()

  useEffect(() => {
    if (typeof document === "undefined") return
    document.title = `${form.name.trim() || "Product"} | Gulax`
  }, [form.name])

  useEffect(() => {
    fetch("/api/ec/categories").then(r => (r.ok ? r.json() : { categories: [] })).then(d => setCategories(d.categories ?? [])).catch(() => {})
    fetch("/api/gereji-v2/industries").then(r => (r.ok ? r.json() : null)).then(d => {
      const ws: { industry_key: string; display_name: string; is_enabled: boolean }[] = d?.workspace_industries ?? []
      setIndustries(ws.filter(w => w.is_enabled).map(w => ({ key: w.industry_key, name: w.display_name })))
    }).catch(() => {})
    fetch(`/api/ec/products/${id}`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(r.status === 404 ? "This product no longer exists." : "The product couldn't be loaded."))))
      .then(({ product: p }) => {
        if (!p) throw new Error("This product no longer exists.")
        const parse = <T,>(v: unknown, fb: T): T => { try { return typeof v === "string" ? JSON.parse(v) : (v as T) ?? fb } catch { return fb } }
        const m = parse<Record<string, string>>(p.meta, {})
        metaBase.current = m
        const { industry: ind, ...rest } = m
        const ex = Object.fromEntries(Object.entries(rest).filter(([, v]) => typeof v === "string")) as Record<string, string>
        setExtra(ex); setIndustry(ind || "custom")
        const next = {
          name: p.name ?? "", sku: p.sku ?? "", brand: p.brand ?? "", description: p.description ?? "", shortDesc: p.shortDesc ?? "",
          price: p.price != null ? String(p.price) : "", comparePrice: p.comparePrice != null ? String(p.comparePrice) : "",
          cost: p.cost != null ? String(p.cost) : "", stock: p.stock != null ? String(p.stock) : "", minStock: String(p.minStock ?? 0),
          unit: p.unit ?? "piece", weight: p.weight != null ? String(p.weight) : "", categoryId: p.categoryId ?? "",
        }
        const pt = p.productType ?? "spare_part", imgs = parse<string[]>(p.images, []), tg = parse<string[]>(p.tags, [])
        setForm(next); setProductType(pt); setImages(imgs); setTags(tg); setFeatured(Boolean(p.isFeatured)); setStatus(p.status ?? "draft")
        setTotalSold(Number(p.totalSold ?? 0))
        setBaseline(JSON.stringify({ form: next, productType: pt, images: imgs, tags: tg, featured: Boolean(p.isFeatured), status: p.status ?? "draft",
          extra: ex, industry: ind || "custom" }))
      })
      .catch((e: Error) => setLoadError(e.message))
      .finally(() => setLoading(false))
  }, [id])

  async function addImages(files: FileList | null) {
    if (!files) return
    setUploading(true); setError("")
    for (const file of Array.from(files).slice(0, 6 - images.length)) {
      const fd = new FormData(); fd.append("file", file); fd.append("field", "product")
      const res = await fetch("/api/settings/logo", { method: "POST", body: fd }).catch(() => null)
      if (res?.ok) { const { url } = await res.json(); setImages(prev => [...prev, url]) }
      else setError((await res?.json().catch(() => ({})))?.error ?? `Couldn't upload ${file.name}`)
    }
    setUploading(false)
    if (fileRef.current) fileRef.current.value = ""
  }

  function addTag() {
    const t = tagInput.trim()
    if (t && !tags.includes(t)) setTags(prev => [...prev, t])
    setTagInput("")
  }

  async function save() {
    if (!form.name.trim()) { setTab("overview"); setError("The product needs a name"); return }
    if (form.price === "" || !(Number(form.price) >= 0)) { setTab("pricing"); setError("Enter a selling price"); return }
    setSaving(true); setError("")
    // Keep anything already in meta, apply this page's edits; a cleared answer is removed.
    const meta: Record<string, string> = { ...metaBase.current, industry }
    for (const [k, v] of Object.entries(extra)) {
      if (v.trim() && v !== "Not applicable") meta[k] = v
      else delete meta[k]
    }
    const body = {
      name: form.name.trim(), sku: form.sku || null, brand: form.brand || null, description: form.description || null, shortDesc: form.shortDesc || null,
      type: selectedType.type, productType,
      price: Number(form.price), comparePrice: form.comparePrice ? Number(form.comparePrice) : null, cost: form.cost ? Number(form.cost) : null,
      stock: isProduct && form.stock !== "" ? Number(form.stock) : null, minStock: Number(form.minStock) || 0, unit: form.unit,
      weight: form.weight ? Number(form.weight) : null, categoryId: form.categoryId || null,
      images, thumbnail: images[0] ?? null, status, isFeatured: featured, tags, meta,
    }
    const res = await fetch(`/api/ec/products/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null)
    setSaving(false)
    if (!res?.ok) { setError((await res?.json().catch(() => ({})))?.error ?? "Couldn't save. Try again."); return }
    setBaseline(snapshot())
    setSavedAt(Date.now())
  }

  async function remove() {
    const res = await fetch(`/api/ec/products/${id}`, { method: "DELETE" }).catch(() => null)
    if (!res?.ok) { setConfirmDelete(false); setError("Couldn't delete it. Try again."); return }
    router.push("/dashboard/store/products")
  }

  const margin = useMemo(() => {
    const p = Number(form.price), c = Number(form.cost)
    return form.cost !== "" && p > 0 ? Math.round(((p - c) / p) * 100) : null
  }, [form.price, form.cost])
  const categoryName = categories.find(c => c.id === form.categoryId)?.name ?? "Uncategorised"
  const stockNum = form.stock === "" ? null : Number(form.stock)
  const stockTone = stockNum === null ? "" : stockNum <= 0 ? " is-bad" : stockNum <= (Number(form.minStock) || 0) ? " is-warn" : ""

  if (loading || loadError) {
    return (
      <main className="g-main spd-main">
        <section className="g-card spd spd-center" aria-label="Product">
          {loading ? <span className="g-td-muted">Loading…</span> : (
            <><span>{loadError}</span><Link href="/dashboard/store/products" className="g-btn g-btn-outline g-btn-sm"><ArrowLeft size={14} /> All products</Link></>
          )}
        </section>
      </main>
    )
  }

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "overview", label: "Overview", icon: <FileText size={14} /> },
    { id: "pricing", label: isProduct ? "Pricing & stock" : "Pricing", icon: <Wallet size={14} /> },
    { id: "details", label: "Details", icon: <Boxes size={14} /> },
    { id: "photos", label: `Photos (${images.length})`, icon: <ImageIcon size={14} /> },
    { id: "organise", label: "Organise", icon: <Tags size={14} /> },
  ]

  const metaLine = [selectedType.label, form.brand].filter(Boolean).join(" · ")
  const titleParts = (form.name || "Untitled product").trim().split(/\s+/)
  const titleAccent = titleParts.length > 1 ? titleParts.pop() : ""
  const titleLead = titleParts.length > 0 ? `${titleParts.join(" ")} ` : ""

  return (
    <>
      <main className="g-main spd-main">
        <section className="g-card spd" aria-label="Product">
          {/* ── Single unified header band inside the card ───────────── */}
          <header className="spd-head">
            <Link href="/dashboard/store/products" className="spd-back" aria-label="All products"><ArrowLeft size={16} /></Link>
            <span className="spd-photo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {images[0] ? <img src={images[0]} alt="" /> : <Glyph name={selectedType.icon} size={22} />}
            </span>
            <div className="spd-id">
              <h1 className="spd-title">
                {titleAccent ? (
                  <>
                    {titleLead}
                    <span className="jc-page-title-accent">{titleAccent}</span>
                  </>
                ) : (
                  form.name || "Untitled product"
                )}
                {featured && <Star size={14} className="spd-star" aria-label="Featured" />}
              </h1>
              <div className="spd-meta-row">
                <PageCrumbs current={form.sku || "Edit"} className="spd-crumbs" />
                {metaLine && <span className="spd-meta-sep" aria-hidden="true">·</span>}
                {metaLine && <span className="spd-meta-line">{metaLine}</span>}
              </div>
            </div>
            <div className="spd-head-tools">
              <button
                type="button"
                className="vx-banner-search-btn spd-search-btn"
                onClick={openGerejiSearch}
                aria-label="Open search"
                title="Search (⌘K or ⌘/)"
              >
                <Search size={14} aria-hidden="true" />
                <span className="vx-banner-search-lbl">Search</span>
              </button>
              <div className="spd-seg" role="radiogroup" aria-label="Status">
                {STATUSES.map(s => (
                  <button key={s.v} type="button" role="radio" aria-checked={status === s.v} className={status === s.v ? "is-on" : ""} onClick={() => setStatus(s.v)}>{s.l}</button>
                ))}
              </div>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm spd-del" onClick={() => setConfirmDelete(true)}><Trash2 size={14} /> Delete</button>
            </div>
          </header>

          <dl className="spd-facts">
            <div><dt>Price</dt><dd>{form.price !== "" ? format(Number(form.price)) : "—"}{form.comparePrice && <small> was {format(Number(form.comparePrice))}</small>}</dd></div>
            <div><dt>{isProduct ? "In stock" : "Delivery"}</dt><dd className={stockTone}>{isProduct ? (stockNum === null ? "Not tracked" : `${stockNum} ${form.unit}`) : "Service"}</dd></div>
            <div><dt>Margin</dt><dd>{margin !== null ? `${margin}%` : "—"}</dd></div>
            <div><dt>Category</dt><dd>{categoryName}</dd></div>
            <div><dt>Sold</dt><dd>{totalSold}</dd></div>
          </dl>

          {/* ── Tabs ─────────────────────────────────────────────────── */}
          <div className="spd-tabs" role="tablist" aria-label="Product sections">
            {tabs.map(t => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} aria-controls="spd-panel" className={tab === t.id ? "is-on" : ""} onClick={() => setTab(t.id)}>
                {t.icon} <span>{t.label}</span>
              </button>
            ))}
          </div>

          <div id="spd-panel" role="tabpanel" className="spd-body">
            {tab === "overview" && (
              <div className="spd-grid">
                <div className="g-form-group spd-full"><label className="g-label" htmlFor="spd-name">Name</label>
                  <input id="spd-name" className="g-input" value={form.name} onChange={e => setF("name", e.target.value)} /></div>
                <div className="g-form-group"><label className="g-label" htmlFor="spd-type">What it is</label>
                  <select id="spd-type" className="g-select" value={productType} onChange={e => setProductType(e.target.value)}>
                    {PRODUCT_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select></div>
                <div className="g-form-group"><label className="g-label" htmlFor="spd-short">Short description</label>
                  <input id="spd-short" className="g-input" value={form.shortDesc} onChange={e => setF("shortDesc", e.target.value)} maxLength={160} placeholder="One line shown in the store list" /></div>
                <div className="g-form-group spd-full spd-grow"><label className="g-label" htmlFor="spd-desc">Full description</label>
                  <textarea id="spd-desc" className="g-textarea" value={form.description} onChange={e => setF("description", e.target.value)} placeholder="What it fits, what is included, warranty…" /></div>
              </div>
            )}

            {tab === "pricing" && (
              <div className="spd-cols">
                <fieldset className="spd-panel">
                  <legend>Pricing <small>in {currency}</small></legend>
                  <div className="spd-grid">
                    <div className="g-form-group"><label className="g-label" htmlFor="spd-price">Selling price</label>
                      <NumberInput id="spd-price" className="g-input" min="0" step="any" value={form.price} onChange={e => setF("price", e.target.value)} /></div>
                    <div className="g-form-group"><label className="g-label" htmlFor="spd-compare">Was / compare price</label>
                      <NumberInput id="spd-compare" className="g-input" min="0" step="any" value={form.comparePrice} onChange={e => setF("comparePrice", e.target.value)} placeholder="Optional" /></div>
                    <div className="g-form-group"><label className="g-label" htmlFor="spd-cost">Your cost</label>
                      <NumberInput id="spd-cost" className="g-input" min="0" step="any" value={form.cost} onChange={e => setF("cost", e.target.value)} placeholder="Optional" /></div>
                    <div className="g-form-group"><span className="g-label">Margin</span>
                      <div className="g-input spd-static">{margin !== null ? `${margin}% (${format(Number(form.price) - Number(form.cost))} per ${form.unit})` : "Add your cost to see it"}</div></div>
                  </div>
                </fieldset>
                {isProduct && (
                  <fieldset className="spd-panel">
                    <legend>Stock</legend>
                    <div className="spd-grid">
                      <div className="g-form-group"><label className="g-label" htmlFor="spd-stock">In stock</label>
                        <NumberInput id="spd-stock" className="g-input" min="0" value={form.stock} onChange={e => setF("stock", e.target.value)} placeholder="Leave blank to not track" /></div>
                      <div className="g-form-group"><label className="g-label" htmlFor="spd-min">Warn when stock reaches</label>
                        <NumberInput id="spd-min" className="g-input" min="0" value={form.minStock} onChange={e => setF("minStock", e.target.value)} /></div>
                      <div className="g-form-group"><label className="g-label" htmlFor="spd-unit">Sold per</label>
                        <select id="spd-unit" className="g-select" value={form.unit} onChange={e => setF("unit", e.target.value)}>{UNITS.map(u => <option key={u} value={u}>{u}</option>)}</select></div>
                      <div className="g-form-group"><label className="g-label" htmlFor="spd-weight">Weight (kg)</label>
                        <NumberInput id="spd-weight" className="g-input" min="0" step="0.001" value={form.weight} onChange={e => setF("weight", e.target.value)} /></div>
                    </div>
                  </fieldset>
                )}
              </div>
            )}

            {tab === "details" && (() => {
              const fields = productFields(productType, industry)
              const options = [...industries, ...(industries.some(i => i.key === industry) ? [] : [{ key: industry, name: industry === "custom" ? "Other / general" : equipmentType(industry).label }])]
              return (
                <div className="spd-grid spd-details">
                  <div className="g-form-group"><label className="g-label" htmlFor="spd-ind">Industry</label>
                    <select id="spd-ind" className="g-select" value={industry} onChange={e => setIndustry(e.target.value)}>
                      {options.map(o => <option key={o.key} value={o.key}>{o.name}</option>)}
                    </select></div>
                  {isProduct ? (
                    <div className="g-form-group"><label className="g-label" htmlFor="spd-sku">SKU / stock code</label>
                      <input id="spd-sku" className="g-input" value={form.sku} onChange={e => setF("sku", e.target.value)} /></div>
                  ) : <div />}
                  {isProduct && (
                    <div className="g-form-group"><label className="g-label" htmlFor="spd-brand">Brand</label>
                      <input id="spd-brand" className="g-input" value={form.brand} onChange={e => setF("brand", e.target.value)} /></div>
                  )}
                  {fields.map(fl => {
                    const v = extra[fl.key] ?? ""
                    const id = `spd-x-${fl.key}`
                    const setV = (val: string) => setExtra(x => ({ ...x, [fl.key]: val }))
                    return (
                      <div key={fl.key} className={`g-form-group${fl.full || fl.kind === "textarea" ? " spd-full" : ""}`}>
                        <label className="g-label" htmlFor={id}>{fl.label}{fl.unit ? ` (${fl.unit})` : ""}</label>
                        {fl.kind === "select" ? (
                          <select id={id} className="g-select" value={v} onChange={e => setV(e.target.value)}>
                            <option value="">Not recorded</option>
                            {/* Keep a value saved before the options changed (e.g. older "comprehensive"). */}
                            {v && !fl.options!.includes(v) && <option value={v}>{v}</option>}
                            {fl.options!.map(o => <option key={o} value={o}>{o}</option>)}
                          </select>
                        ) : fl.kind === "textarea" ? (
                          <textarea id={id} className="g-textarea spd-ta" rows={2} value={v} onChange={e => setV(e.target.value)} />
                        ) : (
                          <input id={id} className="g-input" value={v} placeholder={fl.placeholder} inputMode={fl.kind === "number" ? "decimal" : undefined} onChange={e => setV(e.target.value)} />
                        )}
                      </div>
                    )
                  })}
                </div>
              )
            })()}

            {tab === "photos" && (
              <div className="spd-photos">
                <div className="spd-gallery">
                  {images.map((url, i) => (
                    <figure key={url + i} className={i === 0 ? "is-main" : ""}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt={`Photo ${i + 1}`} />
                      {i === 0 ? <figcaption>Main photo</figcaption> : (
                        <button type="button" className="spd-photo-act" onClick={() => setImages(p => [url, ...p.filter((_, j) => j !== i)])}>Make main</button>
                      )}
                      <button type="button" className="spd-photo-del" onClick={() => setImages(p => p.filter((_, j) => j !== i))} aria-label={`Remove photo ${i + 1}`}><X size={13} /></button>
                    </figure>
                  ))}
                  {images.length < 6 && (
                    <button type="button" className="spd-add" onClick={() => fileRef.current?.click()} disabled={uploading}>
                      <Upload size={20} /><span>{uploading ? "Uploading…" : "Add photos"}</span><small>{6 - images.length} left · PNG, JPEG, WebP up to 5 MB</small>
                    </button>
                  )}
                </div>
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={e => void addImages(e.target.files)} aria-label="Upload product photos" />
              </div>
            )}

            {tab === "organise" && (
              <div className="spd-cols">
                <fieldset className="spd-panel">
                  <legend>Category &amp; visibility</legend>
                  <div className="g-form-group"><label className="g-label" htmlFor="spd-cat">Category</label>
                    <select id="spd-cat" className="g-select" value={form.categoryId} onChange={e => setF("categoryId", e.target.value)}>
                      <option value="">Uncategorised</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select></div>
                  <label className="spd-toggle">
                    <input type="checkbox" checked={featured} onChange={e => setFeatured(e.target.checked)} />
                    <span><strong>Featured</strong><small>Shown first on the store homepage</small></span>
                  </label>
                </fieldset>
                <fieldset className="spd-panel">
                  <legend>Tags <small>help customers find it</small></legend>
                  <div className="spd-tags">
                    {tags.length === 0 && <span className="g-td-muted">No tags yet.</span>}
                    {tags.map(t => (
                      <span key={t} className="spd-tag">{t}<button type="button" onClick={() => setTags(p => p.filter(x => x !== t))} aria-label={`Remove tag ${t}`}><X size={11} /></button></span>
                    ))}
                  </div>
                  <div className="spd-tag-add">
                    <input className="g-input" placeholder="e.g. Toyota, brakes" value={tagInput} onChange={e => setTagInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addTag() } }} aria-label="New tag" />
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={addTag} disabled={!tagInput.trim()}><Plus size={13} /> Add</button>
                  </div>
                </fieldset>
              </div>
            )}
          </div>

          <footer className="spd-foot">
            {error ? <span role="alert" className="spd-err">{error}</span>
              : dirty ? <span className="spd-dirty">Unsaved changes</span>
              : savedAt ? <span className="spd-ok">Saved</span>
              : <span className="g-td-muted">{isProduct ? <Package size={13} /> : null} All changes saved</span>}
            <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={save} disabled={saving || !dirty}><Save size={14} /> {saving ? "Saving…" : "Save changes"}</button>
          </footer>
        </section>
      </main>

      {confirmDelete && (
        <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) setConfirmDelete(false) }}>
          <div className="g-modal" role="dialog" aria-modal="true" aria-label="Delete product" style={{ maxWidth: 440 }}>
            <div className="g-modal-header" style={{ padding: "14px 18px" }}>
              <div className="g-modal-title">Delete product</div>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setConfirmDelete(false)} aria-label="Close"><X size={15} /></button>
            </div>
            <div className="g-modal-body" style={{ padding: 18 }}>
              <p style={{ margin: 0 }}>Delete <strong>{form.name || "this product"}</strong>?</p>
              <p className="g-td-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>It is removed from the store and the catalogue and can&apos;t be undone. To just hide it, set it to Draft.</p>
            </div>
            <div className="g-modal-footer" style={{ padding: "12px 18px" }}>
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button type="button" className="g-btn g-btn-danger g-btn-sm" onClick={() => void remove()}><Trash2 size={14} /> Delete</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
