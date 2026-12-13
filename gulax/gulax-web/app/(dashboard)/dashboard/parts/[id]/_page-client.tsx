"use client"

import { useState, useEffect } from "react"
import { useRouter, useParams } from "next/navigation"
import { Header } from "@/components/layout/header"
import { Save, Trash2, Package, TrendingUp, AlertTriangle, Boxes, Layers } from "lucide-react"
import Link from "next/link"
import { useCurrency } from "@/lib/currency-context"
import { ProfileHero, ProfileTabs, ProfileSection, ProfileField } from "@/components/ui/entity-profile"
import { NumberInput } from "@/components/ui/number-input"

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
  const [tab, setTab] = useState<"overview" | "stock">("overview")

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
  const stockValue = Number(quantity) * Number(buyPrice)

  return (
    <>
      <Header title={name || "Part Detail"} />
      <main className="g-main">
        <div className="g-prof-root">
          <ProfileHero
            backHref="/dashboard/parts"
            backLabel="All Spare Parts"
            avatar={<Package size={24} />}
            statusDot={isLow ? "warn" : "active"}
            title={name || "Spare Part"}
            status={{ label: isLow ? "Low Stock" : "In Stock", tone: isLow ? "amber" : "green" }}
            tags={[...(sku ? [sku] : []), ...(brand ? [brand] : []), ...(category ? [category] : [])]}
            subtitle={
              <>
                <span>Unit: <strong>{unit}</strong></span>
                <span>·</span>
                <span>Stock valuation: <strong>{format(stockValue)}</strong></span>
                {saved && <><span>·</span><strong style={{ color: "#3f434b" }}>Saved</strong></>}
              </>
            }
            actions={
              <button type="button" className="g-prof-act-btn is-danger" onClick={handleDelete} disabled={deleting}>
                <Trash2 size={14} /> {deleting ? "Archiving…" : "Archive part"}
              </button>
            }
            kpis={[
              { label: "On Hand", value: `${quantity} ${unit}`, sub: isLow ? `Below min (${minStock})` : `Min level ${minStock}`, tone: isLow ? "red" : "green", icon: <Boxes size={14} /> },
              { label: "Buy Price", value: format(Number(buyPrice)), sub: "Unit cost" },
              { label: "Sell Price", value: format(Number(sellPrice)), sub: "Workshop rate" },
              { label: "Markup Margin", value: `${margin.toFixed(1)}%`, sub: `Profit ${format(Number(sellPrice) - Number(buyPrice))}`, tone: margin > 0 ? "green" : "red", icon: <TrendingUp size={14} /> },
            ]}
          />

          <ProfileTabs
            active={tab}
            onChange={id => setTab(id as "overview" | "stock")}
            tabs={[
              { id: "overview", label: "Details & Pricing", icon: <Layers size={14} /> },
              { id: "stock", label: "Stock Movements", icon: <Boxes size={14} /> },
            ]}
          />

          {error && <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)" }}>{error}</div>}

          {tab === "overview" && (
            <div className="g-prof-grid-2">
              <ProfileSection title="Part Profile & Summary" icon={<Package size={15} />}>
                <div className="g-prof-fields">
                  <ProfileField label="Part Name" value={name} />
                  <ProfileField label="SKU / Part Number" value={sku} />
                  <ProfileField label="Brand" value={brand} />
                  <ProfileField label="Category" value={category} />
                  <ProfileField label="Unit" value={unit} />
                  <ProfileField label="Stock Valuation" value={format(stockValue)} />
                  <div style={{ gridColumn: "1 / -1" }}>
                    <ProfileField label="Description" value={description} />
                  </div>
                </div>
              </ProfileSection>

              <ProfileSection title="Edit Part Details" icon={<Save size={15} />}>
                <form onSubmit={handleSave}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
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
                      <NumberInput className="g-input" min="0" value={minStock} onChange={e => setMinStock(e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Buy Price</label>
                      <NumberInput className="g-input" step="0.01" min="0" value={buyPrice} onChange={e => setBuyPrice(e.target.value)} />
                    </div>
                    <div className="g-form-group">
                      <label className="g-label">Sell Price</label>
                      <NumberInput className="g-input" step="0.01" min="0" value={sellPrice} onChange={e => setSellPrice(e.target.value)} />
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
              </ProfileSection>
            </div>
          )}

          {tab === "stock" && (
            <div className="g-prof-grid-2">
              <ProfileSection title="Record Stock Movement" icon={<Boxes size={15} />}>
                {isLow && (
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--st-red)", marginBottom: 12 }}>
                    <AlertTriangle size={14} /> Stock is below minimum level ({minStock} {unit})
                  </div>
                )}
                <div className="g-form-group">
                  <label className="g-label" htmlFor="stock-kind">Movement type</label>
                  <select id="stock-kind" className="g-select" value={stockKind} onChange={e => setStockKind(e.target.value as "receipt" | "adjust")}>
                    <option value="receipt">Goods received (+)</option>
                    <option value="adjust">Counted correction (+/−)</option>
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label" htmlFor="stock-qty">Quantity</label>
                  <NumberInput id="stock-qty" className="g-input" placeholder={stockKind === "receipt" ? "e.g. 10" : "+3 or −2"} value={stockAdjust} onChange={e => setStockAdjust(e.target.value)} />
                </div>
                <div className="g-form-group">
                  <label className="g-label" htmlFor="stock-note">Reason / Reference</label>
                  <input id="stock-note" className="g-input" placeholder={stockKind === "receipt" ? "Supplier / delivery note (optional)" : "Why the count changed (required)"} value={adjustNote} onChange={e => setAdjustNote(e.target.value)} />
                </div>
                <button type="button" className="g-btn g-btn-primary" onClick={adjustStock} disabled={!stockAdjust}>Record Movement</button>
              </ProfileSection>

              <ProfileSection title="Pricing & Stock Breakdown" icon={<TrendingUp size={15} />}>
                <div className="g-prof-fields">
                  <ProfileField label="On Hand" value={`${quantity} ${unit}`} />
                  <ProfileField label="Min Stock" value={`${minStock} ${unit}`} />
                  <ProfileField label="Buy Price" value={format(Number(buyPrice))} />
                  <ProfileField label="Sell Price" value={format(Number(sellPrice))} />
                  <ProfileField label="Profit per Unit" value={format(Number(sellPrice) - Number(buyPrice))} />
                  <ProfileField label="Total Stock Value" value={format(stockValue)} />
                </div>
              </ProfileSection>
            </div>
          )}
        </div>
      </main>
    </>
  )
}
