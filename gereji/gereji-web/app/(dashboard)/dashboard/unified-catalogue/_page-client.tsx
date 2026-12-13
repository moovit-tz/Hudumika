"use client"

import { useEffect, useState } from "react"
import { Header } from "@/components/layout/header"
import { Lock, Package, RefreshCw, ShieldAlert } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"

interface TransactableUnit {
  id: string
  sku: string
  name: string
  serial_number: string | null
  industry_key: string
  compatible_industries: string[]
  transaction_mode: "sale_only" | "rental_only" | "sale_or_rental"
  availability_state: string
  quality_approved: boolean
  certificate_ref: string | null
  prohibited_flag: boolean
  currency: string
  sale_price: number
  rental_daily_rate: number
  deposit_amount: number
  stock_quantity: number
  active_commitment?: { commitment_type: string; reference_number?: string } | null
}

export default function UnifiedCataloguePage() {
  const [units, setUnits] = useState<TransactableUnit[]>([])
  const [industryFilter, setIndustryFilter] = useState("")
  const [modeFilter, setModeFilter] = useState("")
  const [recon, setRecon] = useState<Record<string, number> | null>(null)
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")
  const [form, setForm] = useState({
    sku: "",
    name: "",
    serial_number: "",
    industry_key: "motorcycles",
    compatible_industries: "motorcycles,bajaj",
    transaction_mode: "sale_or_rental",
    sale_price: "45000",
    rental_daily_rate: "15000",
    deposit_amount: "50000",
    stock_quantity: "10",
  })

  async function load() {
    setErr("")
    const qs = new URLSearchParams()
    if (industryFilter) qs.set("industry_key", industryFilter)
    if (modeFilter) qs.set("transaction_mode", modeFilter)
    const [uRes, rRes] = await Promise.all([
      fetch(`/api/gereji-v2/unified-catalog/units?${qs.toString()}`),
      fetch("/api/gereji-v2/unified-catalog/reconciliation"),
    ])
    if (uRes.ok) {
      const d = await uRes.json()
      setUnits(d.units ?? [])
    } else {
      setErr("Unable to load unified catalogue.")
    }
    if (rRes.ok) {
      const r = await rRes.json()
      setRecon(r.reconciliation ?? null)
    }
  }

  useEffect(() => { load() }, [industryFilter, modeFilter])

  async function addUnit(e: React.FormEvent) {
    e.preventDefault()
    setMsg(""); setErr("")
    const res = await fetch("/api/gereji-v2/unified-catalog/units", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: form.sku,
        name: form.name,
        serial_number: form.serial_number.trim() || null,
        industry_key: form.industry_key,
        compatible_industries: form.compatible_industries.split(",").map((s) => s.trim()).filter(Boolean),
        transaction_mode: form.transaction_mode,
        sale_price: Number(form.sale_price) || 0,
        rental_daily_rate: Number(form.rental_daily_rate) || 0,
        deposit_amount: Number(form.deposit_amount) || 0,
        stock_quantity: form.serial_number.trim() ? 1 : Number(form.stock_quantity) || 1,
      }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) {
      setMsg(`Added ${form.name} (${form.transaction_mode}).`)
      setForm((f) => ({ ...f, sku: "", name: "", serial_number: "" }))
      await load()
    } else {
      setErr(d.error ?? "Could not add unit")
    }
  }

  async function commitUnit(id: string, commitment_type: string) {
    setMsg(""); setErr("")
    const res = await fetch(`/api/gereji-v2/unified-catalog/units/${id}/commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commitment_type, request_key: crypto.randomUUID() }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) {
      setMsg(`Unit committed for ${commitment_type}.`)
      await load()
    } else {
      setErr(d.error ?? "Commitment blocked")
    }
  }

  async function releaseUnit(id: string) {
    setMsg(""); setErr("")
    const res = await fetch(`/api/gereji-v2/unified-catalog/units/${id}/release`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ next_state: "available", notes: "Released back to available stock" }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) {
      setMsg("Unit released back to available stock.")
      await load()
    } else {
      setErr(d.error ?? "Release blocked")
    }
  }

  return (
    <>
      <Header title="Unified Catalogue, Sales & Rentals" />
      <main className="g-main" style={{ display: "grid", gap: 18 }}>
        {msg && <div className="g-alert" style={{ background: "rgba(255,153,0,0.14)", border: "1px solid rgba(255,153,0,0.4)", color: "#7c4700" }}>{msg}</div>}
        {err && <div className="g-alert" role="alert" style={{ background: "rgba(220,38,38,0.12)", color: "#b91c1c" }}>{err}</div>}

        {recon && (
          <section className="g-card" style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ fontSize: 13 }}>
              <strong>Unified &amp; Aviation Reconciliation:</strong>{" "}
              {recon.unified_units_count} unified units · {recon.anga_parts_count} ANGA parts · {recon.anga_stock_units_count} ANGA stock units · {recon.anga_aog_cases_count} AOG cases preserved
            </div>
            <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={load}><RefreshCw size={13} /> Refresh</button>
          </section>
        )}

        <section className="g-card">
          <div className="g-card-header">
            <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Package size={18} /> Register Part or Serialized Rental Unit</h2>
          </div>
          <form onSubmit={addUnit} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, alignItems: "end" }}>
            <div><label className="g-label" htmlFor="uc-sku">SKU</label><input id="uc-sku" className="g-input" value={form.sku} onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))} required /></div>
            <div><label className="g-label" htmlFor="uc-name">Name</label><input id="uc-name" className="g-input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required /></div>
            <div><label className="g-label" htmlFor="uc-sn">Serial (blank = consumable)</label><input id="uc-sn" className="g-input" value={form.serial_number} onChange={(e) => setForm((f) => ({ ...f, serial_number: e.target.value }))} placeholder="Optional S/N" /></div>
            <div>
              <label className="g-label" htmlFor="uc-ind">Primary Industry</label>
              <select id="uc-ind" className="g-select" value={form.industry_key} onChange={(e) => setForm((f) => ({ ...f, industry_key: e.target.value }))}>
                <option value="cars">Cars</option><option value="motorcycles">Motorcycles</option><option value="bajaj">Bajaj / 3-Wheelers</option>
                <option value="marine">Marine</option><option value="generators">Generators</option><option value="compressors">Compressors</option>
                <option value="ac">Air Conditioning</option><option value="aviation">General Aviation</option><option value="custom">Custom</option>
              </select>
            </div>
            <div><label className="g-label" htmlFor="uc-compat">Compatible Industries (CSV)</label><input id="uc-compat" className="g-input" value={form.compatible_industries} onChange={(e) => setForm((f) => ({ ...f, compatible_industries: e.target.value }))} /></div>
            <div>
              <label className="g-label" htmlFor="uc-mode">Transaction Mode</label>
              <select id="uc-mode" className="g-select" value={form.transaction_mode} onChange={(e) => setForm((f) => ({ ...f, transaction_mode: e.target.value }))}>
                <option value="sale_only">Sale Only</option>
                <option value="rental_only">Rental Only</option>
                <option value="sale_or_rental">Sale or Rental</option>
              </select>
            </div>
            <div><label className="g-label" htmlFor="uc-sp">Sale Price</label><NumberInput id="uc-sp" className="g-input" value={form.sale_price} onChange={(e) => setForm((f) => ({ ...f, sale_price: e.target.value }))} /></div>
            <div><label className="g-label" htmlFor="uc-rr">Rental / Day</label><NumberInput id="uc-rr" className="g-input" value={form.rental_daily_rate} onChange={(e) => setForm((f) => ({ ...f, rental_daily_rate: e.target.value }))} /></div>
            <button type="submit" className="g-btn g-btn-primary">Add to Catalogue</button>
          </form>
        </section>

        <section className="g-card">
          <div className="g-card-header" style={{ flexWrap: "wrap", gap: 10 }}>
            <h2>Catalogue &amp; Live Commitments ({units.length})</h2>
            <div style={{ display: "flex", gap: 8 }}>
              <select aria-label="Filter by industry" className="g-select" value={industryFilter} onChange={(e) => setIndustryFilter(e.target.value)}>
                <option value="">All Industries (Combined)</option>
                <option value="cars">Cars</option><option value="motorcycles">Motorcycles</option><option value="bajaj">Bajaj</option>
                <option value="marine">Marine</option><option value="generators">Generators</option><option value="compressors">Compressors</option>
                <option value="ac">AC</option><option value="aviation">Aviation</option>
              </select>
              <select aria-label="Filter by transaction mode" className="g-select" value={modeFilter} onChange={(e) => setModeFilter(e.target.value)}>
                <option value="">All Modes</option>
                <option value="sale_only">Sale Only</option>
                <option value="rental_only">Rental Only</option>
                <option value="sale_or_rental">Sale or Rental</option>
              </select>
            </div>
          </div>

          <div className="g-table-wrap">
            <table className="g-table">
              <thead>
                <tr>
                  <th>SKU / Serial</th>
                  <th>Item &amp; Compatible Industries</th>
                  <th>Mode</th>
                  <th>State &amp; Stock</th>
                  <th>Sale / Rental</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {units.map((u) => (
                  <tr key={u.id}>
                    <td><code>{u.sku}</code>{u.serial_number && <div style={{ fontSize: 11, color: "var(--g-text-muted)" }}>S/N: {u.serial_number}</div>}</td>
                    <td>
                      <strong>{u.name}</strong>
                      <div style={{ fontSize: 11.5, color: "var(--g-text-muted)" }}>
                        Fits: {(u.compatible_industries ?? [u.industry_key]).join(", ")}
                        {u.certificate_ref && <> · Cert: <code>{u.certificate_ref}</code></>}
                        {u.prohibited_flag && <span style={{ color: "#dc2626", fontWeight: 700 }}> · <ShieldAlert size={11} style={{ display: "inline" }} /> PROHIBITED</span>}
                      </div>
                    </td>
                    <td><span className="g-badge">{u.transaction_mode}</span></td>
                    <td>
                      <span className="g-badge">{u.availability_state}</span>
                      <div style={{ fontSize: 11.5, color: "var(--g-text-muted)" }}>Qty: {Number(u.stock_quantity)}</div>
                      {u.active_commitment && <div style={{ fontSize: 11, color: "#9a5800" }}><Lock size={10} style={{ display: "inline" }} /> {u.active_commitment.commitment_type}</div>}
                    </td>
                    <td>
                      <div>{u.currency} {Number(u.sale_price).toLocaleString()}</div>
                      {Number(u.rental_daily_rate) > 0 && <div style={{ fontSize: 11.5, color: "var(--g-text-muted)" }}>Rent: {Number(u.rental_daily_rate).toLocaleString()}/day</div>}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {u.transaction_mode !== "rental_only" && (
                          <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => commitUnit(u.id, "sale")}>Sell</button>
                        )}
                        {u.transaction_mode !== "sale_only" && (
                          <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => commitUnit(u.id, "rental_reservation")}>Reserve Rent</button>
                        )}
                        {u.availability_state !== "available" && (
                          <button type="button" className="g-btn g-btn-sm g-btn-ghost" onClick={() => releaseUnit(u.id)}>Release</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {units.length === 0 && (
                  <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--g-text-muted)" }}>No catalogue units match this filter.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </>
  )
}
