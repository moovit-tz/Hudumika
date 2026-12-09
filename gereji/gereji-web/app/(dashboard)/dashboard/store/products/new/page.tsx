"use client"

import { useState, useRef, useEffect } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { Package, Upload, X, Plus, ChevronLeft } from "lucide-react"
import Link from "next/link"
import { Glyph } from "@/components/ui/glyph"
import { useCurrency } from "@/lib/currency-context"

type Category = { id: string; name: string }

const PRODUCT_TYPES = [
  {
    value: "spare_part", type: "product", icon: "Wrench",
    label: "Spare Part / Product",
    desc: "Physical auto parts, accessories, oils, tyres etc.",
  },
  {
    value: "insurance", type: "service", icon: "ShieldCheck",
    label: "Insurance Product",
    desc: "Motor insurance policies, cover types and packages.",
  },
  {
    value: "finance", type: "service", icon: "Wallet",
    label: "Finance / Loan",
    desc: "Vehicle or repair loan products and repayment plans.",
  },
  {
    value: "other", type: "service", icon: "Cog",
    label: "Other Service",
    desc: "Any other service: diagnostics, towing, detailing etc.",
  },
]

const UNITS = ["piece", "set", "pair", "litre", "kg", "metre", "box", "roll", "bag", "each"]
const STATUS_OPTS = ["draft", "active", "archived"]

export default function AddProductPage() {
  const router = useRouter()
  const { currency: workspaceCurrency } = useCurrency()
  const [priceCurrency, setPriceCurrency] = useState<"TZS" | "USD">(workspaceCurrency === "USD" ? "USD" : "TZS")
  const [saving, setSaving]           = useState(false)
  const [error, setError]             = useState("")
  const [categories, setCategories]   = useState<Category[]>([])
  const [productType, setProductType] = useState("spare_part")
  const [images, setImages]           = useState<string[]>([])
  const [tags, setTags]               = useState<string[]>([])
  const [tagInput, setTagInput]       = useState("")
  const [featured, setFeatured]       = useState(false)
  const [status, setStatus]           = useState("draft")
  const fileRef = useRef<HTMLInputElement>(null)

  // form state for controlled inputs
  const [form, setForm] = useState({
    name: "", sku: "", brand: "", description: "", shortDesc: "",
    price: "", comparePrice: "", cost: "", stock: "", minStock: "0",
    unit: "piece", weight: "", categoryId: "",
    // service / insurance
    coverage: "", premium: "", policyType: "", exclusions: "", claimProcess: "",
    // finance
    loanType: "", minAmount: "", maxAmount: "", interestRate: "", repaymentTerms: "", requiredDocs: "",
    // other service
    duration: "", coverageArea: "", terms: "",
  })

  const selectedType = PRODUCT_TYPES.find(t => t.value === productType)!
  const isProduct    = selectedType.type === "product"
  const isInsurance  = productType === "insurance"
  const isFinance    = productType === "finance"

  useEffect(() => {
    fetch("/api/ec/categories").then(r => r.json()).then(d => setCategories(d.categories ?? []))
  }, [])

  async function uploadImage(file: File) {
    const fd = new FormData()
    fd.append("file", file)
    fd.append("field", "product")
    const res = await fetch("/api/settings/logo", { method: "POST", body: fd })
    if (res.ok) { const { url } = await res.json(); return url as string }
    return null
  }

  async function handleImageChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    for (const file of files.slice(0, 6 - images.length)) {
      const url = await uploadImage(file)
      if (url) setImages(prev => [...prev, url])
    }
    e.target.value = ""
  }

  function removeImage(idx: number) {
    setImages(prev => prev.filter((_, i) => i !== idx))
  }

  function addTag() {
    const t = tagInput.trim()
    if (t && !tags.includes(t)) { setTags(prev => [...prev, t]) }
    setTagInput("")
  }

  function setF(key: keyof typeof form, val: string) {
    setForm(prev => ({ ...prev, [key]: val }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) { setError("Product name is required"); return }
    if (!form.price) { setError("Price is required"); return }
    setSaving(true); setError("")

    const meta: Record<string, string> = {}
    if (isInsurance) {
      meta.coverage = form.coverage; meta.premium = form.premium
      meta.policyType = form.policyType; meta.exclusions = form.exclusions
      meta.claimProcess = form.claimProcess
    } else if (isFinance) {
      meta.loanType = form.loanType; meta.minAmount = form.minAmount
      meta.maxAmount = form.maxAmount; meta.interestRate = form.interestRate
      meta.repaymentTerms = form.repaymentTerms; meta.requiredDocs = form.requiredDocs
    } else if (!isProduct) {
      meta.duration = form.duration; meta.coverageArea = form.coverageArea
      meta.terms = form.terms
    }

    const body = {
      name: form.name, sku: form.sku || null, brand: form.brand || null,
      description: form.description || null, shortDesc: form.shortDesc || null,
      type: selectedType.type, productType,
      price: Number(form.price), comparePrice: form.comparePrice ? Number(form.comparePrice) : null,
      cost: form.cost ? Number(form.cost) : null,
      stock: isProduct && form.stock !== "" ? Number(form.stock) : null,
      minStock: Number(form.minStock) || 0,
      unit: form.unit, weight: form.weight ? Number(form.weight) : null,
      categoryId: form.categoryId || null,
      images, thumbnail: images[0] ?? null,
      status, isFeatured: featured, tags, meta,
    }

    const res = await fetch("/api/ec/products", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    })
    setSaving(false)
    if (res.ok) {
      router.push("/dashboard/store/products")
    } else {
      const d = await res.json()
      setError(d.error ?? "Failed to save product")
    }
  }

  return (
    <>
      <Header title="Add Product" />
      <main className="g-main">
        <div className="g-page-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Link href="/dashboard/store/products" className="g-btn g-btn-outline g-btn-sm">
              <ChevronLeft size={14} /> Back
            </Link>
            <div>
              <div className="g-page-title">Add Product</div>
              <div className="g-page-sub">Fill in the details to list a new product or service</div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <select className="g-select" value={status} onChange={e => setStatus(e.target.value)} style={{ minWidth: 120 }}>
              {STATUS_OPTS.map(s => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
            </select>
            <button type="submit" form="ec-product-form" className="g-btn g-btn-primary" disabled={saving}>
              {saving ? "Saving…" : "Save Product"}
            </button>
          </div>
        </div>

        {error && (
          <div style={{ background: "rgba(239,68,68,0.1)", color: "var(--st-red)", padding: "10px 14px", borderRadius: 8, fontSize: 13, marginBottom: 16 }}>
            {error}
          </div>
        )}

        {/* Type selector */}
        <div className="g-card" style={{ padding: 20, marginBottom: 20 }}>
          <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 14 }}>What are you selling?</div>
          <div className="ec-type-selector">
            {PRODUCT_TYPES.map(t => (
              <button
                key={t.value}
                type="button"
                className={`ec-type-opt${productType === t.value ? " selected" : ""}`}
                onClick={() => setProductType(t.value)}
              >
                <div className="ec-type-opt-icon"><Glyph name={t.icon} size={22} /></div>
                <div className="ec-type-opt-label">{t.label}</div>
                <div className="ec-type-opt-desc">{t.desc}</div>
              </button>
            ))}
          </div>
        </div>

        <form id="ec-product-form" onSubmit={handleSubmit}>
          <div className="ec-form-grid">
            {/* ── Left: main content ── */}
            <div className="ec-form-main">
              {/* Basic info */}
              <div className="ec-form-card">
                <div className="ec-form-card-title">Basic Information</div>
                <div className="g-form-group" style={{ marginBottom: 12 }}>
                  <label className="g-label">Product Name *</label>
                  <input className="g-input" placeholder={isProduct ? "e.g. Bosch Oil Filter — Toyota Hilux" : isInsurance ? "e.g. Comprehensive Motor Cover" : "e.g. Vehicle Loan — 24 months"} value={form.name} onChange={e => setF("name", e.target.value)} required />
                </div>
                <div className="g-form-group" style={{ marginBottom: 12 }}>
                  <label className="g-label">Short Description</label>
                  <input className="g-input" placeholder="One-line summary shown in listings" value={form.shortDesc} onChange={e => setF("shortDesc", e.target.value)} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Full Description</label>
                  <textarea className="g-textarea" rows={5} placeholder="Detailed description, specifications, compatible models…" value={form.description} onChange={e => setF("description", e.target.value)} />
                </div>
              </div>

              {/* Product-specific fields */}
              {isProduct && (
                <div className="ec-form-card">
                  <div className="ec-form-card-title">Product Details</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                    <div className="g-form-group">
                      <label className="g-label">SKU</label>
                      <input className="g-input" placeholder="BOF-001" value={form.sku} onChange={e => setF("sku", e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Brand</label>
                      <input className="g-input" placeholder="Bosch, NGK…" value={form.brand} onChange={e => setF("brand", e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Unit</label>
                      <select className="g-select" value={form.unit} onChange={e => setF("unit", e.target.value)}>
                        {UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                      </select>
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Weight (kg)</label>
                      <input className="g-input" type="number" step="0.001" min="0" placeholder="0.5" value={form.weight} onChange={e => setF("weight", e.target.value)} />
                    </div>
                  </div>
                </div>
              )}

              {/* Insurance-specific */}
              {isInsurance && (
                <div className="ec-form-card">
                  <div className="ec-form-card-title">Insurance Details</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <div className="g-form-group">
                      <label className="g-label">Policy Type</label>
                      <select className="g-select" value={form.policyType} onChange={e => setF("policyType", e.target.value)}>
                        <option value="">Select policy type</option>
                        <option value="comprehensive">Comprehensive</option>
                        <option value="third_party">Third Party Only</option>
                        <option value="third_party_fire_theft">Third Party, Fire & Theft</option>
                        <option value="commercial">Commercial Vehicle</option>
                      </select>
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Coverage Amount</label>
                      <input className="g-input" placeholder={`e.g. Up to ${priceCurrency} 5,000,000`} value={form.coverage} onChange={e => setF("coverage", e.target.value)} />
                    </div>
                    <div className="g-form-group" style={{ gridColumn: "1 / -1" }}>
                      <label className="g-label">What is Excluded</label>
                      <textarea className="g-textarea" rows={3} placeholder="List exclusions…" value={form.exclusions} onChange={e => setF("exclusions", e.target.value)} />
                    </div>
                    <div className="g-form-group" style={{ gridColumn: "1 / -1" }}>
                      <label className="g-label">Claims Process</label>
                      <textarea className="g-textarea" rows={3} placeholder="How to file a claim…" value={form.claimProcess} onChange={e => setF("claimProcess", e.target.value)} />
                    </div>
                  </div>
                </div>
              )}

              {/* Finance-specific */}
              {isFinance && (
                <div className="ec-form-card">
                  <div className="ec-form-card-title">Finance / Loan Details</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <div className="g-form-group">
                      <label className="g-label">Loan Type</label>
                      <select className="g-select" value={form.loanType} onChange={e => setF("loanType", e.target.value)}>
                        <option value="">Select loan type</option>
                        <option value="vehicle">Vehicle Purchase Loan</option>
                        <option value="repair">Repair Finance</option>
                        <option value="insurance_premium">Insurance Premium Finance</option>
                        <option value="personal">Personal Loan</option>
                      </select>
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Interest Rate (%)</label>
                      <input className="g-input" type="number" step="0.1" min="0" placeholder="12.5" value={form.interestRate} onChange={e => setF("interestRate", e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Min Loan Amount</label>
                      <input className="g-input" type="number" min="0" placeholder="50000" value={form.minAmount} onChange={e => setF("minAmount", e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Max Loan Amount</label>
                      <input className="g-input" type="number" min="0" placeholder="5000000" value={form.maxAmount} onChange={e => setF("maxAmount", e.target.value)} />
                    </div>
                    <div className="g-form-group" style={{ gridColumn: "1 / -1" }}>
                      <label className="g-label">Repayment Terms</label>
                      <textarea className="g-textarea" rows={2} placeholder="e.g. 6 – 60 months, flexible repayment schedules" value={form.repaymentTerms} onChange={e => setF("repaymentTerms", e.target.value)} />
                    </div>
                    <div className="g-form-group" style={{ gridColumn: "1 / -1" }}>
                      <label className="g-label">Required Documents</label>
                      <textarea className="g-textarea" rows={2} placeholder="National ID, payslips, bank statements…" value={form.requiredDocs} onChange={e => setF("requiredDocs", e.target.value)} />
                    </div>
                  </div>
                </div>
              )}

              {/* Images */}
              <div className="ec-form-card">
                <div className="ec-form-card-title">Images ({images.length}/6)</div>
                <div className="ec-images-grid">
                  {images.map((url, i) => (
                    <div key={i} className="ec-img-slot">
                      <img src={url} alt={`Product image ${i + 1}`} />
                      <button type="button" className="ec-img-remove" onClick={() => removeImage(i)} aria-label="Remove image">
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                  {images.length < 6 && (
                    <button type="button" className="ec-img-slot" onClick={() => fileRef.current?.click()} aria-label="Add image">
                      <div className="ec-img-slot-add">
                        <Upload size={18} style={{ opacity: 0.4 }} />
                        <span>Add photo</span>
                      </div>
                    </button>
                  )}
                </div>
                <input ref={fileRef} type="file" accept="image/*" multiple className="njc-hidden" onChange={handleImageChange} aria-label="Upload product images" />
              </div>
            </div>

            {/* ── Right: side panels ── */}
            <div className="ec-form-side">
              {/* Pricing */}
              <div className="ec-form-card">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 14 }}>
                  <div className="ec-form-card-title" style={{ marginBottom: 0 }}>Pricing</div>
                  <div style={{ display: "inline-flex", gap: 4, padding: 3, borderRadius: 10, background: "rgba(138, 118, 88, 0.10)" }} role="group" aria-label="Currency">
                    {(["TZS", "USD"] as const).map(code => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setPriceCurrency(code)}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 8,
                          border: "none",
                          cursor: "pointer",
                          fontSize: 11.5,
                          fontWeight: 700,
                          background: priceCurrency === code ? "#ff9900" : "transparent",
                          color: priceCurrency === code ? "#1a1204" : "var(--g-text-muted)",
                        }}
                      >
                        {code}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="ec-price-grid">
                  <div style={{ gridColumn: "1 / -1" }}>
                    <div className="ec-price-label">{isInsurance ? "Annual Premium *" : isFinance ? "Application / Processing Fee *" : "Selling Price *"}</div>
                    <div className="ec-price-input-wrap">
                      <span className="ec-price-currency">{priceCurrency}</span>
                      <input className="ec-price-input" type="number" step="0.01" min="0" placeholder="0.00" value={form.price} onChange={e => setF("price", e.target.value)} required />
                    </div>
                  </div>
                  {!isInsurance && !isFinance && (
                    <>
                      <div>
                        <div className="ec-price-label">Compare Price</div>
                        <div className="ec-price-input-wrap">
                          <span className="ec-price-currency">{priceCurrency}</span>
                          <input className="ec-price-input" type="number" step="0.01" min="0" placeholder="0.00" value={form.comparePrice} onChange={e => setF("comparePrice", e.target.value)} />
                        </div>
                      </div>
                      <div>
                        <div className="ec-price-label">Cost Price</div>
                        <div className="ec-price-input-wrap">
                          <span className="ec-price-currency">{priceCurrency}</span>
                          <input className="ec-price-input" type="number" step="0.01" min="0" placeholder="0.00" value={form.cost} onChange={e => setF("cost", e.target.value)} />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Inventory (products only) */}
              {isProduct && (
                <div className="ec-form-card">
                  <div className="ec-form-card-title">Inventory</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <div className="g-form-group">
                      <label className="g-label">Stock Qty</label>
                      <input className="g-input" type="number" min="0" placeholder="0" value={form.stock} onChange={e => setF("stock", e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Low Stock Alert</label>
                      <input className="g-input" type="number" min="0" placeholder="5" value={form.minStock} onChange={e => setF("minStock", e.target.value)} />
                    </div>
                  </div>
                </div>
              )}

              {/* Category */}
              <div className="ec-form-card">
                <div className="ec-form-card-title">Category</div>
                <select className="g-select" value={form.categoryId} onChange={e => setF("categoryId", e.target.value)}>
                  <option value="">Uncategorized</option>
                  {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <Link href="/dashboard/store/categories" style={{ fontSize: 11.5, color: "var(--g-brand-text)", display: "block", marginTop: 8 }}>
                  + Create category
                </Link>
              </div>

              {/* Tags */}
              <div className="ec-form-card">
                <div className="ec-form-card-title">Tags</div>
                <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
                  {tags.map(t => (
                    <span key={t} style={{ display: "inline-flex", alignItems: "center", gap: 4, background: "var(--g-blue-light)", color: "var(--g-brand-text)", fontSize: 11.5, fontWeight: 600, padding: "2px 8px", borderRadius: 20 }}>
                      {t}
                      <button type="button" onClick={() => setTags(prev => prev.filter(x => x !== t))} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--g-brand-text)", display: "flex", padding: 0 }} aria-label={`Remove tag ${t}`}>
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    className="g-input" style={{ flex: 1, fontSize: 12 }}
                    placeholder="Add tag…"
                    value={tagInput}
                    onChange={e => setTagInput(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addTag() } }}
                  />
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={addTag}>
                    <Plus size={12} />
                  </button>
                </div>
              </div>

              {/* Featured toggle */}
              <div className="ec-form-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Featured Product</div>
                  <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>Highlight on store homepage</div>
                </div>
                <div
                  className="st-toggle" data-on={String(featured)}
                  onClick={() => setFeatured(v => !v)}
                  role="switch" aria-checked={featured} aria-label="Featured product"
                >
                  <input type="hidden" name="isFeatured" value={String(featured)} />
                  <div className="st-toggle-knob" data-on={String(featured)} />
                </div>
              </div>
            </div>
          </div>
        </form>
      </main>
    </>
  )
}
