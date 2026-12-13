"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/layout/header"
import { ArrowLeft } from "lucide-react"
import Link from "next/link"
import { NumberInput } from "@/components/ui/number-input"

export default function NewPartPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError("")
    const fd = new FormData(e.currentTarget)
    const body: Record<string, unknown> = Object.fromEntries(fd)
    body.quantity = Number(body.quantity) || 0
    body.minStock = Number(body.minStock) || 5
    body.buyPrice = Number(body.buyPrice) || 0
    body.sellPrice = Number(body.sellPrice) || 0
    const res = await fetch("/api/parts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    if (res.ok) {
      router.push("/dashboard/parts")
      router.refresh()
    } else {
      setError((await res.json().catch(() => ({}))).error ?? "Failed to add part. Please try again.")
      setLoading(false)
    }
  }

  return (
    <>
      <Header title="Add Part" />
      <main className="g-main">
        <div style={{ maxWidth: 640 }}>
          <Link href="/dashboard/parts" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 20, display: "inline-flex" }}>
            <ArrowLeft size={14} /> Back to Parts
          </Link>
          <div className="g-card">
            <div className="g-card-header"><span className="g-card-title">Add Part to Inventory</span></div>
            {error && <div style={{ background: "var(--st-red-bg)", border: "1px solid #fca5a5", borderRadius: 6, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--st-red)" }}>{error}</div>}
            <form onSubmit={handleSubmit}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Part Name *</label>
                  <input className="g-input" name="name" required placeholder="Engine Oil 5W30 (1L)" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">SKU / Part Number</label>
                  <input className="g-input" name="sku" placeholder="OIL-5W30" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Brand</label>
                  <input className="g-input" name="brand" placeholder="Castrol" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Category</label>
                  <input className="g-input" name="category" placeholder="Lubricants" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Unit</label>
                  <select className="g-select" name="unit">
                    <option value="piece">Piece</option>
                    <option value="set">Set</option>
                    <option value="bottle">Bottle</option>
                    <option value="litre">Litre</option>
                    <option value="pair">Pair</option>
                    <option value="roll">Roll</option>
                    <option value="box">Box</option>
                  </select>
                </div>
                <div className="g-form-group">
                  <label className="g-label">Opening stock (goods received)</label>
                  <NumberInput className="g-input" name="quantity" min="0" required placeholder="0" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Minimum Stock Level</label>
                  <NumberInput className="g-input" name="minStock" min="0" placeholder="5" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Buy price *</label>
                  <NumberInput className="g-input" name="buyPrice" step="0.01" required placeholder="0.00" />
                </div>
                <div className="g-form-group">
                  <label className="g-label">Sell price *</label>
                  <NumberInput className="g-input" name="sellPrice" step="0.01" required placeholder="0.00" />
                </div>
                <div className="g-form-group" style={{ gridColumn: "1/-1" }}>
                  <label className="g-label">Description</label>
                  <textarea className="g-textarea" name="description" placeholder="Optional description..." />
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
                <button type="submit" className="g-btn g-btn-primary" disabled={loading}>
                  {loading ? "Saving…" : "Add to Inventory"}
                </button>
                <Link href="/dashboard/parts" className="g-btn g-btn-outline">Cancel</Link>
              </div>
            </form>
          </div>
        </div>
      </main>
    </>
  )
}
