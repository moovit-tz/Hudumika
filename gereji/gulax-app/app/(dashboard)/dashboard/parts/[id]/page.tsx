"use client"

import { useState, useEffect } from "react"
import { useRouter, useParams } from "next/navigation"
import { Header } from "@/components/layout/header"
import { ArrowLeft, Save, Trash2, Package, TrendingUp, AlertTriangle } from "lucide-react"
import Link from "next/link"
import { useCurrency } from "@/lib/currency-context"

type Part = {
  id: string; name: string; sku: string | null; brand: string | null; category: string | null;
  description: string | null; quantity: number; minStock: number; buyPrice: number; sellPrice: number;
  unit: string; companyId: string; createdAt: string; updatedAt: string;
}

export default function PartDetailPage() {
  const { format } = useCurrency()
  const params = useParams()
  const id = params.id as string
  const router = useRouter()

  const [part, setPart] = useState<Part | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState("")

  // form state
  const [name, setName] = useState("")
  const [sku, setSku] = useState("")
  const [brand, setBrand] = useState("")
  const [category, setCategory] = useState("")
  const [description, setDescription] = useState("")
  const [quantity, setQuantity] = useState("0")
  const [minStock, setMinStock] = useState("5")
  const [buyPrice, setBuyPrice] = useState("0")
  const [sellPrice, setSellPrice] = useState("0")
  const [unit, setUnit] = useState("piece")
  const [stockAdjust, setStockAdjust] = useState("")
  const [adjustNote, setAdjustNote] = useState("")
  const [stockKind, setStockKind] = useState<"receipt" | "adjust">("receipt")

  useEffect(() => {
    fetch(`/api/parts/${id}`)
      .then(r => { if (!r.ok) throw new Error("Not found"); return r.json() })
      .then((p: Part) => {
        setPart(p)
        setName(p.name); setSku(p.sku ?? ""); setBrand(p.brand ?? "")
        setCategory(p.category ?? ""); setDescription(p.description ?? "")
        setQuantity(String(p.quantity)); setMinStock(String(p.minStock))
        setBuyPrice(String(p.buyPrice)); setSellPrice(String(p.sellPrice))
        setUnit(p.unit); setLoading(false)
      })
      .catch(() => { setError("Part not found"); setLoading(false) })
  }, [id])

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true); setSaved(false); setError("")
    const res = await fetch(`/api/parts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, sku: sku || null, brand: brand || null, category: category || null, description: description || null, minStock: Number(minStock), buyPrice: Number(buyPrice), sellPrice: Number(sellPrice), unit }),
    })
    setSaving(false)
    if (res.ok) { const p = await res.json(); setPart(p); setSaved(true); setTimeout(() => setSaved(false), 3000) }
    else setError((await res.json().catch(() => ({}))).error ?? "Failed to save changes.")
  }

  // Stock moves only as an inventory movement: goods received, or a counted correction with a reason.
  async function adjustStock() {
    if (!stockAdjust) return
    const delta = Number(stockAdjust)
    if (!Number.isFinite(delta) || delta === 0) { setError("Enter how many to add or remove"); return }
    if (stockKind === "adjust" && !adjustNote.trim()) { setError("Say why the count changed (e.g. stock count, damaged)"); return }
    if (stockKind === "receipt" && delta < 0) { setError("Goods received adds stock; use a counted correction to remove"); return }
    setError("")
    const res = await fetch(`/api/parts/${id}/stock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: stockKind, quantity: delta, reason: adjustNote.trim() || undefined }),
    })
    if (res.ok) {
      const p = await res.json() as Part
      setQuantity(String(p.quantity))
      setStockAdjust(""); setAdjustNote("")
      router.refresh()
    } else setError((await res.json().catch(() => ({}))).error ?? "Couldn't record the stock change")
  }

  async function handleDelete() {
    if (!confirm(`Archive "${name}"? It leaves the parts list; its stock history is kept.`)) return
    setDeleting(true)
    await fetch(`/api/parts/${id}`, { method: "DELETE" })
    router.push("/dashboard/parts")
    router.refresh()
  }

  if (loading) return <><Header title="Part" /><main className="g-main"><div style={{ color: "var(--g-text-muted)" }}>Loading…</div></main></>
  if (error && !part) return <><Header title="Part Not Found" /><main className="g-main">
    <div className="g-empty"><Package size={40} style={{ opacity: 0.3, display: "block", margin: "0 auto 12px" }} /><div className="g-empty-title">Part not found</div><Link href="/dashboard/parts" className="g-btn g-btn-primary" style={{ marginTop: 16, display: "inline-flex" }}>← Back to Parts</Link></div>
  </main></>

  const margin = part ? ((part.sellPrice - part.buyPrice) / (part.buyPrice || 1)) * 100 : 0
  const isLow = Number(quantity) <= Number(minStock)

  return (
    <>
      <Header title={name || "Part Detail"} />
      <main className="g-main">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
          <Link href="/dashboard/parts" className="g-btn g-btn-ghost g-btn-sm">
            <ArrowLeft size={14} /> Back to Parts
          </Link>
          <button type="button" className="g-btn g-btn-danger g-btn-sm" onClick={handleDelete} disabled={deleting}>
            <Trash2 size={14} /> {deleting ? "Archiving…" : "Archive part"}
          </button>
        </div>

        <div className="parts-detail-grid">
          {/* Edit form */}
          <div className="g-card">
            <div className="g-card-header">
              <span className="g-card-title">Part Details</span>
              {saved && <span style={{ fontSize: 13, color: "var(--st-green)", fontWeight: 600 }}>✓ Saved</span>}
            </div>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSave}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Part Name *</label>
                  <input className="g-input" value={name} onChange={e => setName(e.target.value)} required />
                </div>
                <div className="g-form-group">
                  <label className="g-label">SKU / Part Number</label>
                  <input className="g-input" value={sku} onChange={e => setSku(e.target.value)} placeholder="OIL-5W30" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Brand</label>
                  <input className="g-input" value={brand} onChange={e => setBrand(e.target.value)} placeholder="Castrol" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Category</label>
                  <input className="g-input" value={category} onChange={e => setCategory(e.target.value)} placeholder="Lubricants" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Unit</label>
                  <select className="g-select" value={unit} onChange={e => setUnit(e.target.value)}>
                    {["piece","set","bottle","litre","pair","roll","box","kg","metre"].map(u => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Minimum Stock Level</label>
                  <input className="g-input" type="number" min="0" value={minStock} onChange={e => setMinStock(e.target.value)} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Buy Price</label>
                  <input className="g-input" type="number" step="0.01" min="0" value={buyPrice} onChange={e => setBuyPrice(e.target.value)} />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Sell Price</label>
                  <input className="g-input" type="number" step="0.01" min="0" value={sellPrice} onChange={e => setSellPrice(e.target.value)} />
                </div>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Description</label>
                  <textarea className="g-textarea" value={description} onChange={e => setDescription(e.target.value)} rows={3} />
                </div>
              </div>
              <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
                <Save size={14} /> {saving ? "Saving…" : "Save Changes"}
              </button>
            </form>
          </div>

          {/* Stats sidebar */}
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Stock card */}
            <div className="g-card">
              <div className="g-card-title" style={{ marginBottom: 12 }}>Stock Level</div>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 6, marginBottom: 8 }}>
                <span style={{ fontSize: 40, fontWeight: 800, fontFamily: "var(--font-heading)", color: isLow ? "var(--st-red)" : "var(--g-text)", lineHeight: 1 }}>{quantity}</span>
                <span style={{ fontSize: 14, color: "var(--g-text-muted)", marginBottom: 6 }}>{unit}s in stock</span>
              </div>
              {isLow && (
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--st-red)", marginBottom: 12 }}>
                  <AlertTriangle size={14} /> Below minimum ({minStock})
                </div>
              )}
              <div style={{ borderTop: "1px solid rgba(0,0,0,0.06)", paddingTop: 12, marginTop: 4 }}>
                <label className="g-label" htmlFor="stock-kind">Record stock</label>
                <select id="stock-kind" className="g-select" value={stockKind} onChange={e => setStockKind(e.target.value as "receipt" | "adjust")} style={{ marginBottom: 8 }}>
                  <option value="receipt">Goods received (+)</option>
                  <option value="adjust">Counted correction (+/−)</option>
                </select>
                <input className="g-input" type="number" aria-label="Quantity" placeholder={stockKind === "receipt" ? "e.g. 10" : "+3 or −2"} value={stockAdjust} onChange={e => setStockAdjust(e.target.value)} style={{ marginBottom: 8 }} />
                <input className="g-input" aria-label="Reason" placeholder={stockKind === "receipt" ? "Supplier / delivery note (optional)" : "Why the count changed (required)"} value={adjustNote} onChange={e => setAdjustNote(e.target.value)} style={{ marginBottom: 8 }} />
                <button type="button" className="g-btn g-btn-outline" onClick={adjustStock} disabled={!stockAdjust} style={{ width: "100%" }}>Record</button>
              </div>
            </div>

            {/* Pricing card */}
            <div className="g-card">
              <div className="g-card-title" style={{ marginBottom: 12 }}>
                <TrendingUp size={14} style={{ display: "inline", marginRight: 6 }} />
                Pricing
              </div>
              {[
                { label: "Buy Price", value: format(Number(buyPrice)), color: "var(--g-text)" },
                { label: "Sell Price", value: format(Number(sellPrice)), color: "var(--g-text)" },
                { label: "Margin", value: `${margin.toFixed(1)}%`, color: margin > 0 ? "var(--st-green)" : "var(--st-red)" },
                { label: "Profit/Unit", value: format(Number(sellPrice) - Number(buyPrice)), color: Number(sellPrice) > Number(buyPrice) ? "var(--st-green)" : "var(--st-red)" },
              ].map(row => (
                <div key={row.label} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid rgba(0,0,0,0.04)", fontSize: 14 }}>
                  <span style={{ color: "var(--g-text-muted)" }}>{row.label}</span>
                  <span style={{ fontWeight: 700, color: row.color, fontFamily: "var(--font-heading)" }}>{row.value}</span>
                </div>
              ))}
              <div style={{ padding: "10px 0 0", fontSize: 13, color: "var(--g-text-muted)" }}>
                Stock value: <strong style={{ color: "var(--g-text)" }}>{format(Number(quantity) * Number(buyPrice))}</strong>
              </div>
            </div>
          </div>
        </div>
      </main>
    </>
  )
}
