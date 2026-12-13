"use client"

/**
 * Add a product — a step-by-step wizard on one screen (same layout as Add equipment).
 *
 *   1 What        spare part / product, workshop service, insurance cover or finance product,
 *                 and which of the workspace's industries it is for
 *   2 Basics      name, descriptions, brand & part number, category
 *   3 Details     follows kind + industry: a car part asks what it fits; an aircon part the
 *                 units, refrigerant and voltage; an aircraft part its condition and release
 *                 certificate; a service its duration and what it's done on…
 *   4 Price       price, compare price, cost and margin; stock, unit, weight (products)
 *   5 Publish     photos, tags, featured, Draft or Live, and a review
 *
 * Industry-specific answers are stored in the product's meta (meta.industry + named keys); the
 * edit page keeps keys it doesn't show, so nothing is lost when the product is edited later.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, ArrowRight, Check, Cog, Plus, Save, ShieldCheck, Star, Upload, Wallet, Wrench, X } from "lucide-react"
import { Header } from "@/components/layout/header"
import { useCurrency } from "@/lib/currency-context"
import { equipmentType } from "@/lib/equipment-types"
import { productFields, type Field } from "@/lib/product-fields"
import "../../../assets/new/asset-wizard.css"
import "./product-wizard.css"
import { NumberInput } from "@/components/ui/number-input"

type Category = { id: string; name: string }
type Industry = { key: string; name: string }

const KINDS = [
  { value: "spare_part", type: "product", icon: <Wrench size={26} />, label: "Spare part / product", desc: "Parts, accessories, oils, tyres, consumables" },
  { value: "other", type: "service", icon: <Cog size={26} />, label: "Workshop service", desc: "Diagnostics, servicing, fitting, towing, detailing" },
  { value: "insurance", type: "service", icon: <ShieldCheck size={26} />, label: "Insurance cover", desc: "Policies and cover packages you sell" },
  { value: "finance", type: "service", icon: <Wallet size={26} />, label: "Finance product", desc: "Loans and repayment plans you offer" },
] as const
type Kind = (typeof KINDS)[number]["value"]

const UNITS = ["piece", "set", "pair", "litre", "kg", "metre", "box", "roll", "bag", "each"]
const STEPS = [
  { id: "what", label: "What & industry" },
  { id: "basics", label: "Basics" },
  { id: "details", label: "Details" },
  { id: "price", label: "Price & stock" },
  { id: "publish", label: "Photos & publish" },
] as const
type StepId = (typeof STEPS)[number]["id"]

export default function AddProductPage() {
  const router = useRouter()
  const { currency, format } = useCurrency()
  const [step, setStep] = useState<StepId>("what")
  const [kind, setKind] = useState<Kind | null>(null)
  const [industry, setIndustry] = useState<string | null>(null)
  const [industries, setIndustries] = useState<Industry[] | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [f, setFState] = useState({ name: "", shortDesc: "", description: "", brand: "", sku: "", categoryId: "", price: "", comparePrice: "", cost: "", stock: "", minStock: "0", unit: "piece", weight: "" })
  const [meta, setMeta] = useState<Record<string, string>>({})
  const [images, setImages] = useState<string[]>([])
  const [uploading, setUploading] = useState(false)
  const [tags, setTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState("")
  const [featured, setFeatured] = useState(false)
  const [live, setLive] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const fileRef = useRef<HTMLInputElement>(null)
  const set = (k: keyof typeof f, v: string) => setFState(p => ({ ...p, [k]: v }))

  useEffect(() => {
    fetch("/api/ec/categories").then(r => (r.ok ? r.json() : { categories: [] })).then(d => setCategories(d.categories ?? [])).catch(() => {})
    fetch("/api/gereji-v2/industries")
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        const ws: { industry_key: string; display_name: string; is_enabled: boolean; is_default?: boolean }[] = d?.workspace_industries ?? []
        const list = ws.filter(w => w.is_enabled).map(w => ({ key: w.industry_key, name: w.display_name }))
        setIndustries(list)
        const def = ws.find(w => w.is_enabled && w.is_default)?.industry_key ?? list[0]?.key ?? null
        setIndustry(prev => prev ?? def)
      })
      .catch(() => setIndustries([]))
  }, [])

  const kindDef = KINDS.find(k => k.value === kind) ?? null
  const isProduct = kindDef?.type === "product"
  const indKey = industry ?? "custom"
  const indName = industries?.find(i => i.key === indKey)?.name ?? equipmentType(indKey).label
  const fields = useMemo(() => (kind ? productFields(kind, indKey) : []), [kind, indKey])
  const idx = STEPS.findIndex(s => s.id === step)
  const margin = f.cost !== "" && Number(f.price) > 0 ? Math.round(((Number(f.price) - Number(f.cost)) / Number(f.price)) * 100) : null

  function check(s: StepId): string {
    if (s === "what") { if (!kind) return "Choose what you are adding"; if (!industry) return "Choose which industry it is for" }
    if (s === "basics" && f.name.trim().length < 2) return "Give it a name"
    if (s === "price") {
      if (f.price === "" || !(Number(f.price) >= 0)) return "Enter the selling price"
      for (const k of ["comparePrice", "cost", "stock", "minStock", "weight"] as const) if (f[k] !== "" && !(Number(f[k]) >= 0)) return "Prices, stock and weight must be numbers"
    }
    return ""
  }

  function go(to: StepId) {
    const target = STEPS.findIndex(s => s.id === to)
    for (let i = idx; i < target; i++) { const p = check(STEPS[i].id); if (p) { setError(p); setStep(STEPS[i].id); return } }
    setError(""); setStep(to)
  }

  async function addImages(files: FileList | null) {
    if (!files) return
    setUploading(true); setError("")
    for (const file of Array.from(files).slice(0, 6 - images.length)) {
      const fd = new FormData(); fd.append("file", file); fd.append("field", "product")
      const res = await fetch("/api/settings/logo", { method: "POST", body: fd }).catch(() => null)
      if (res?.ok) { const { url } = await res.json(); setImages(p => [...p, url]) }
      else setError((await res?.json().catch(() => ({})))?.error ?? `Couldn't upload ${file.name}`)
    }
    setUploading(false)
    if (fileRef.current) fileRef.current.value = ""
  }

  function addTag() { const t = tagInput.trim(); if (t && !tags.includes(t)) setTags(p => [...p, t]); setTagInput("") }

  async function save() {
    for (const s of STEPS) { const p = check(s.id); if (p) { setError(p); setStep(s.id); return } }
    if (!kindDef) return
    setSaving(true); setError("")
    const cleanMeta = Object.fromEntries(Object.entries(meta).filter(([, v]) => v.trim() && v !== "Not applicable"))
    const res = await fetch("/api/ec/products", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: f.name.trim(), sku: f.sku.trim() || null, brand: f.brand.trim() || null, description: f.description.trim() || null, shortDesc: f.shortDesc.trim() || null,
        type: kindDef.type, productType: kindDef.value,
        price: Number(f.price), comparePrice: f.comparePrice ? Number(f.comparePrice) : null, cost: f.cost ? Number(f.cost) : null,
        stock: isProduct && f.stock !== "" ? Number(f.stock) : null, minStock: Number(f.minStock) || 0, unit: f.unit, weight: f.weight ? Number(f.weight) : null,
        categoryId: f.categoryId || null, images, thumbnail: images[0] ?? null, status: live ? "active" : "draft", isFeatured: featured,
        tags: [...new Set([...tags, indName])], meta: { industry: indKey, ...cleanMeta },
      }),
    }).catch(() => null)
    setSaving(false)
    if (!res?.ok) { setError((await res?.json().catch(() => ({})))?.error ?? "Couldn't save the product"); return }
    const d = await res.json().catch(() => ({}))
    router.push(d?.product?.id ? `/dashboard/store/products/${d.product.id}` : "/dashboard/store/products")
  }

  const input = (k: keyof typeof f, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="g-form-group"><label className="g-label" htmlFor={`pw-${k}`}>{label}</label>
      {extra.inputMode === "decimal" || extra.inputMode === "numeric"
        ? <NumberInput id={`pw-${k}`} className="g-input" value={f[k]} onChange={e => set(k, e.target.value)} {...(({ value: _v, defaultValue: _d, type: _t, ...r }) => r)(extra)} step={extra.inputMode === "numeric" ? 1 : extra.step} />
        : <input id={`pw-${k}`} className="g-input" value={f[k]} onChange={e => set(k, e.target.value)} {...extra} />}</div>
  )

  const fieldEl = (fl: Field) => (
    <div key={fl.key} className={`g-form-group${fl.full || fl.kind === "textarea" ? " aw-full" : ""}`}>
      <label className="g-label" htmlFor={`pw-m-${fl.key}`}>{fl.label}{fl.unit ? ` (${fl.unit})` : ""}</label>
      {fl.kind === "select" ? (
        <select id={`pw-m-${fl.key}`} className="g-select" value={meta[fl.key] ?? ""} onChange={e => setMeta(m => ({ ...m, [fl.key]: e.target.value }))}>
          <option value="">Not recorded</option>{fl.options!.map(o => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : fl.kind === "textarea" ? (
        <textarea id={`pw-m-${fl.key}`} className="g-textarea pw-ta" rows={3} value={meta[fl.key] ?? ""} onChange={e => setMeta(m => ({ ...m, [fl.key]: e.target.value }))} />
      ) : (
        <input id={`pw-m-${fl.key}`} className="g-input" value={meta[fl.key] ?? ""} placeholder={fl.placeholder} inputMode={fl.kind === "number" ? "decimal" : undefined}
          onChange={e => setMeta(m => ({ ...m, [fl.key]: e.target.value }))} />
      )}
    </div>
  )

  const indIcon = (key: string): ReactNode => <span className="pw-ind-dot">{equipmentType(key).label.charAt(0)}</span>

  return (
    <>
      <Header title="Add product" actions={<Link href="/dashboard/store/products" className="g-btn g-btn-outline g-btn-sm"><ArrowLeft size={14} /> Products</Link>} />
      <main className="g-main aw-main">
        <section className="g-card aw" aria-label="Add product">
          <ol className="aw-steps">
            {STEPS.map((s, i) => {
              const done = i < idx
              return (
                <li key={s.id} className={`aw-step${s.id === step ? " is-on" : done ? " is-done" : ""}`} aria-current={s.id === step ? "step" : undefined}>
                  <button type="button" onClick={() => go(s.id)} disabled={i > idx + 1 || (i > 0 && !kind)}>
                    <span className="aw-step-no">{done ? <Check size={12} /> : i + 1}</span>
                    <span className="aw-step-label">{s.label}</span>
                    {s.id === "what" && kindDef && <span className="aw-step-sub">{kindDef.label} · {indName}</span>}
                  </button>
                </li>
              )
            })}
          </ol>

          <div className="aw-body">
            {step === "what" && (
              <div className="pw-what">
                <div>
                  <div className="aw-head"><h2>What are you adding?</h2></div>
                  <div className="pw-kinds" role="radiogroup" aria-label="Kind of product">
                    {KINDS.map(k => (
                      <button key={k.value} type="button" role="radio" aria-checked={kind === k.value} className={`aw-type${kind === k.value ? " is-on" : ""}`} onClick={() => { setKind(k.value); setMeta({}); setError("") }}>
                        <span className="aw-type-ic">{k.icon}</span>
                        <span className="aw-type-name">{k.label}</span>
                        <span className="aw-type-meta">{k.desc}</span>
                        {kind === k.value && <span className="aw-type-tick"><Check size={14} /></span>}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="aw-head"><h2>For which industry?</h2><p>Decides the details asked in step 3.</p></div>
                  {industries === null ? <p className="g-td-muted">Loading your industries…</p> : (
                    <div className="pw-inds" role="radiogroup" aria-label="Industry">
                      {[...industries, ...(industries.some(i => i.key === "custom") ? [] : [{ key: "custom", name: "Other / general" }])].map(i => (
                        <button key={i.key} type="button" role="radio" aria-checked={industry === i.key} className={`pw-ind${industry === i.key ? " is-on" : ""}`} onClick={() => { setIndustry(i.key); setMeta({}) }}>
                          {indIcon(i.key)}<span>{i.name}</span>{industry === i.key && <Check size={14} />}
                        </button>
                      ))}
                    </div>
                  )}
                  {industries?.length === 0 && <p className="aw-note">No industries are enabled; enable yours under <Link href="/dashboard/industries">Industries</Link>.</p>}
                </div>
              </div>
            )}

            {step === "basics" && kindDef && (
              <>
                <div className="aw-head"><h2>Basics</h2><p>{kindDef.label} for {indName}.</p></div>
                <div className="aw-grid">
                  {input("name", "Name", { autoFocus: true, placeholder: isProduct ? "e.g. Front brake pads" : kind === "insurance" ? "e.g. Comprehensive motor cover" : kind === "finance" ? "e.g. Repair finance, 3–12 months" : "e.g. Full aircon service" })}
                  <div className="g-form-group"><label className="g-label" htmlFor="pw-cat">Category</label>
                    <select id="pw-cat" className="g-select" value={f.categoryId} onChange={e => set("categoryId", e.target.value)}>
                      <option value="">Uncategorised</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select></div>
                  {isProduct && input("brand", "Brand", { placeholder: "e.g. Bosch" })}
                  {isProduct && input("sku", "Your SKU / stock code", { placeholder: "Leave blank if none" })}
                  <div className="g-form-group aw-full">{/* one line shown in lists */}
                    <label className="g-label" htmlFor="pw-shortDesc">One-line summary</label>
                    <input id="pw-shortDesc" className="g-input" value={f.shortDesc} onChange={e => set("shortDesc", e.target.value)} maxLength={160} placeholder="Shown under the name in the store" />
                  </div>
                  <div className="g-form-group aw-full"><label className="g-label" htmlFor="pw-desc">Full description</label>
                    <textarea id="pw-desc" className="g-textarea pw-ta" rows={4} value={f.description} onChange={e => set("description", e.target.value)} placeholder="What it is, what's included, warranty…" /></div>
                </div>
              </>
            )}

            {step === "details" && kindDef && (
              <>
                <div className="aw-head"><h2>{isProduct ? "What it fits" : "Details"}</h2><p>Specific to {indName}. Leave anything you don&apos;t know.</p></div>
                <div className="aw-grid">{fields.map(fieldEl)}</div>
              </>
            )}

            {step === "price" && kindDef && (
              <div className="pw-cols">
                <div>
                  <div className="aw-head"><h2>Price <small className="pw-cur">in {currency}</small></h2></div>
                  <div className="aw-grid">
                    {input("price", kind === "finance" ? "Arrangement fee" : kind === "insurance" ? "Premium from" : "Selling price", { inputMode: "decimal" })}
                    {input("comparePrice", "Was / compare price (optional)", { inputMode: "decimal" })}
                    {input("cost", "Your cost (optional)", { inputMode: "decimal" })}
                    <div className="g-form-group"><span className="g-label">Margin</span>
                      <div className="g-input aw-static">{margin !== null ? `${margin}% · ${format(Number(f.price) - Number(f.cost))}` : "Add your cost to see it"}</div></div>
                  </div>
                </div>
                {isProduct ? (
                  <div>
                    <div className="aw-head"><h2>Stock</h2></div>
                    <div className="aw-grid">
                      {input("stock", "In stock now", { inputMode: "numeric", placeholder: "Blank = don't track" })}
                      {input("minStock", "Warn when stock reaches", { inputMode: "numeric" })}
                      <div className="g-form-group"><label className="g-label" htmlFor="pw-unit">Sold per</label>
                        <select id="pw-unit" className="g-select" value={f.unit} onChange={e => set("unit", e.target.value)}>{UNITS.map(u => <option key={u} value={u}>{u}</option>)}</select></div>
                      {input("weight", "Weight in kg (optional)", { inputMode: "decimal" })}
                    </div>
                  </div>
                ) : <p className="aw-note">Services aren&apos;t stocked, so there&apos;s nothing to count.</p>}
              </div>
            )}

            {step === "publish" && kindDef && (
              <div className="aw-split">
                <div>
                  <div className="aw-head"><h2>Photos &amp; publishing</h2><p>The first photo is the main one in the store.</p></div>
                  <div className="pw-photos">
                    {images.map((url, i) => (
                      <figure key={url + i} className={i === 0 ? "is-main" : ""}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt={`Photo ${i + 1}`} />
                        <button type="button" onClick={() => setImages(p => p.filter((_, j) => j !== i))} aria-label={`Remove photo ${i + 1}`}><X size={13} /></button>
                      </figure>
                    ))}
                    {images.length < 6 && (
                      <button type="button" className="pw-add" onClick={() => fileRef.current?.click()} disabled={uploading}><Upload size={18} /><span>{uploading ? "Uploading…" : "Add photos"}</span></button>
                    )}
                  </div>
                  <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={e => void addImages(e.target.files)} aria-label="Upload product photos" />
                  <div className="pw-tags">
                    {tags.map(t => <span key={t} className="pw-tag">{t}<button type="button" onClick={() => setTags(p => p.filter(x => x !== t))} aria-label={`Remove tag ${t}`}><X size={11} /></button></span>)}
                    <input className="g-input" value={tagInput} onChange={e => setTagInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addTag() } }} placeholder="Add a search tag" aria-label="New tag" />
                    <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={addTag} disabled={!tagInput.trim()}><Plus size={13} /></button>
                  </div>
                  <div className="pw-pubrow">
                    <div className="pw-seg" role="radiogroup" aria-label="Publish">
                      <button type="button" role="radio" aria-checked={!live} className={!live ? "is-on" : ""} onClick={() => setLive(false)}>Save as draft</button>
                      <button type="button" role="radio" aria-checked={live} className={live ? "is-on" : ""} onClick={() => setLive(true)}>Live in the store</button>
                    </div>
                    <label className="pw-feat"><input type="checkbox" checked={featured} onChange={e => setFeatured(e.target.checked)} /> <Star size={13} /> Featured</label>
                  </div>
                </div>
                <aside className="aw-review" aria-label="Review">
                  <div className="aw-review-head">
                    <span className="aw-type-ic is-sm">{kindDef.icon}</span>
                    <div><strong>{f.name || "Unnamed"}</strong><small>{kindDef.label} · {indName}</small></div>
                  </div>
                  <dl>
                    <div><dt>Price</dt><dd>{f.price !== "" ? format(Number(f.price)) : "—"}</dd></div>
                    {margin !== null && <div><dt>Margin</dt><dd>{margin}%</dd></div>}
                    {isProduct && <div><dt>Stock</dt><dd>{f.stock === "" ? "Not tracked" : `${f.stock} ${f.unit}`}</dd></div>}
                    <div><dt>Category</dt><dd>{categories.find(c => c.id === f.categoryId)?.name ?? "Uncategorised"}</dd></div>
                    {fields.filter(fl => meta[fl.key] && meta[fl.key] !== "Not applicable").slice(0, 4).map(fl => (
                      <div key={fl.key}><dt>{fl.label}</dt><dd>{meta[fl.key]}{fl.unit ? ` ${fl.unit}` : ""}</dd></div>
                    ))}
                    <div><dt>Photos</dt><dd>{images.length}</dd></div>
                    <div><dt>Goes</dt><dd>{live ? "Live in the store" : "Draft (hidden)"}</dd></div>
                  </dl>
                </aside>
              </div>
            )}
          </div>

          <footer className="aw-foot">
            {error ? <p role="alert" className="aw-err">{error}</p> : <span className="aw-pos">Step {idx + 1} of {STEPS.length}</span>}
            <div className="aw-foot-acts">
              {idx > 0 && <button type="button" className="g-btn g-btn-outline" onClick={() => go(STEPS[idx - 1].id)}><ArrowLeft size={15} /> Back</button>}
              {step === "publish" ? (
                <button type="button" className="g-btn g-btn-primary" onClick={save} disabled={saving}><Save size={15} /> {saving ? "Saving…" : live ? "Publish" : "Save draft"}</button>
              ) : (
                <button type="button" className="g-btn g-btn-primary" onClick={() => go(STEPS[idx + 1].id)} disabled={step === "what" && (!kind || !industry)}>Next: {STEPS[idx + 1].label} <ArrowRight size={15} /></button>
              )}
            </div>
          </footer>
        </section>
      </main>
    </>
  )
}
