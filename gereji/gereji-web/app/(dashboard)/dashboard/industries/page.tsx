"use client"

import { useEffect, useState } from "react"
import { Header } from "@/components/layout/header"
import { Check, Layers, Plus, ShieldCheck, Star } from "lucide-react"

interface BuiltInIndustry {
  industry_key: string
  display_name: string
  asset_identifier_label: string
  meter_types: string[]
  qualification_required: string | null
}

interface WorkspaceIndustry {
  id: string
  industry_key: string
  display_name: string
  is_custom: boolean
  is_default: boolean
  is_enabled: boolean
  business_modes: string[]
  asset_identifier_label: string
  meter_types: string[]
}

interface PaymentDestination {
  id: string
  method: string
  provider_name: string
  account_name: string
  account_number: string
  branch_or_instructions?: string | null
  is_verified: boolean
}

export default function IndustriesOnboardingPage() {
  const [builtIn, setBuiltIn] = useState<BuiltInIndustry[]>([])
  const [enabled, setEnabled] = useState<WorkspaceIndustry[]>([])
  const [defaultKey, setDefaultKey] = useState("cars")
  const [destinations, setDestinations] = useState<PaymentDestination[]>([])
  const [selectedModes, setSelectedModes] = useState<string[]>(["parts_seller", "service_company"])
  const [customKey, setCustomKey] = useState("")
  const [customName, setCustomName] = useState("")
  const [customLabel, setCustomLabel] = useState("Serial / Asset Tag")
  const [destForm, setDestForm] = useState({ method: "mpesa", provider_name: "Vodacom M-Pesa", account_name: "", account_number: "", branch_or_instructions: "" })
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")

  async function load() {
    setErr("")
    const res = await fetch("/api/gereji-v2/industries")
    if (!res.ok) {
      setErr("Could not load workspace industries. Ensure gereji-api (port 3003) is running.")
      return
    }
    const d = await res.json()
    setBuiltIn(d.available_built_in ?? [])
    setEnabled(d.workspace_industries ?? [])
    setDefaultKey(d.default_industry ?? "cars")
    setDestinations(d.payment_destinations ?? [])
  }

  useEffect(() => { load() }, [])

  const enabledKeys = new Set(enabled.filter((e) => e.is_enabled).map((e) => e.industry_key))

  async function toggleIndustry(key: string, displayName: string) {
    setSaving(true); setMsg(""); setErr("")
    const isNowEnabled = !enabledKeys.has(key)
    const res = await fetch("/api/gereji-v2/industries/configure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        industries: [{
          industry_key: key,
          display_name: displayName,
          is_enabled: isNowEnabled,
          is_default: key === defaultKey,
          business_modes: selectedModes,
        }],
      }),
    })
    setSaving(false)
    if (res.ok) {
      setMsg(`${displayName} ${isNowEnabled ? "enabled" : "disabled"} for this workspace.`)
      await load()
    } else {
      const d = await res.json().catch(() => ({}))
      setErr(d.error ?? "Failed to update industry")
    }
  }

  async function setAsDefault(key: string, displayName: string) {
    setSaving(true); setMsg(""); setErr("")
    const res = await fetch("/api/gereji-v2/industries/configure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        default_industry_key: key,
        industries: [{ industry_key: key, display_name: displayName, is_enabled: true, is_default: true, business_modes: selectedModes }],
      }),
    })
    setSaving(false)
    if (res.ok) {
      setMsg(`${displayName} set as default workspace industry.`)
      await load()
    } else {
      const d = await res.json().catch(() => ({}))
      setErr(d.error ?? "Failed to set default industry")
    }
  }

  async function addCustomIndustry(e: React.FormEvent) {
    e.preventDefault()
    if (!customKey.trim() || !customName.trim()) return
    setSaving(true); setMsg(""); setErr("")
    const res = await fetch("/api/gereji-v2/industries/configure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        industries: [{
          industry_key: customKey.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_"),
          display_name: customName.trim(),
          is_custom: true,
          is_enabled: true,
          business_modes: selectedModes,
          asset_identifier_label: customLabel.trim() || "Serial / Asset Tag",
          meter_types: ["engine_hours", "cycles"],
        }],
      }),
    })
    setSaving(false)
    if (res.ok) {
      setCustomKey(""); setCustomName("")
      setMsg("Custom industry added without code changes.")
      await load()
    } else {
      const d = await res.json().catch(() => ({}))
      setErr(d.error ?? "Failed to create custom industry")
    }
  }

  async function addDestination(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true); setMsg(""); setErr("")
    const res = await fetch("/api/gereji-v2/industries/payment-destinations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...destForm, is_verified: true }),
    })
    setSaving(false)
    if (res.ok) {
      setDestForm({ method: "mpesa", provider_name: "Vodacom M-Pesa", account_name: "", account_number: "", branch_or_instructions: "" })
      setMsg("Verified payment destination saved.")
      await load()
    } else {
      const d = await res.json().catch(() => ({}))
      setErr(d.error ?? "Failed to save payment destination")
    }
  }

  return (
    <>
      <Header title="Industries & Workspace Setup" />
      <main className="g-main" style={{ display: "grid", gap: 18 }}>
        {msg && <div className="g-alert" style={{ background: "rgba(255, 153, 0, 0.14)", border: "1px solid rgba(255, 153, 0, 0.42)", color: "#7c4700" }}>{msg}</div>}
        {err && <div className="g-alert" role="alert" style={{ background: "rgba(220, 38, 38, 0.12)", color: "#b91c1c" }}>{err}</div>}

        <section className="g-card">
          <div className="g-card-header">
            <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Layers size={18} /> Multi-Industry Workspace Activation</h2>
            <span className="g-td-muted">Default: <strong>{defaultKey}</strong></span>
          </div>
          <p style={{ fontSize: 13, color: "var(--g-text-muted)", marginBottom: 14 }}>
            Enable one or more industries in a single Gulax account. Enabling Aviation brings in aircraft applicability, trace-chain, quarantine, and AOG controls alongside your other industries.
          </p>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
            {[
              { id: "solo_fundi", label: "Solo Fundi" },
              { id: "service_company", label: "Service Company" },
              { id: "parts_seller", label: "Spare-Parts Seller" },
              { id: "rental_operator", label: "Rental Operator" },
              { id: "hybrid", label: "Hybrid" },
            ].map((m) => {
              const on = selectedModes.includes(m.id)
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`g-btn g-btn-sm ${on ? "g-btn-primary" : "g-btn-ghost"}`}
                  onClick={() => setSelectedModes((prev) => on ? (prev.length > 1 ? prev.filter((x) => x !== m.id) : prev) : [...prev, m.id])}
                >
                  {on && <Check size={13} />} {m.label}
                </button>
              )
            })}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
            {builtIn.map((ind) => {
              const active = enabledKeys.has(ind.industry_key)
              const isDef = defaultKey === ind.industry_key
              return (
                <div key={ind.industry_key} className="g-card" style={{ padding: 14, border: active ? "1.5px solid #ff9900" : undefined }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <strong>{ind.display_name}</strong>
                    {isDef && <span className="g-badge" style={{ background: "rgba(255,153,0,0.18)", color: "#9a5800" }}><Star size={11} /> Default</span>}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--g-text-muted)", marginTop: 4 }}>
                    ID: {ind.asset_identifier_label} · Meters: {ind.meter_types.join(", ")}
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                    <button type="button" disabled={saving} className={`g-btn g-btn-sm ${active ? "g-btn-primary" : "g-btn-ghost"}`}
                      onClick={() => toggleIndustry(ind.industry_key, ind.display_name)}>
                      {active ? "Enabled" : "Enable"}
                    </button>
                    {active && !isDef && (
                      <button type="button" disabled={saving} className="g-btn g-btn-sm g-btn-ghost"
                        onClick={() => setAsDefault(ind.industry_key, ind.display_name)}>
                        Set Default
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        <section className="g-card">
          <div className="g-card-header"><h2><Plus size={16} style={{ display: "inline" }} /> Add Custom Industry</h2></div>
          <form onSubmit={addCustomIndustry} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12, alignItems: "end" }}>
            <div className="g-form-group" style={{ marginBottom: 0 }}>
              <label className="g-label" htmlFor="ci-key">Industry Key</label>
              <input id="ci-key" className="g-input" value={customKey} onChange={(e) => setCustomKey(e.target.value)} placeholder="e.g. solar_inverters" required />
            </div>
            <div className="g-form-group" style={{ marginBottom: 0 }}>
              <label className="g-label" htmlFor="ci-name">Display Name</label>
              <input id="ci-name" className="g-input" value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="e.g. Solar & Inverters" required />
            </div>
            <div className="g-form-group" style={{ marginBottom: 0 }}>
              <label className="g-label" htmlFor="ci-label">Asset Identifier Label</label>
              <input id="ci-label" className="g-input" value={customLabel} onChange={(e) => setCustomLabel(e.target.value)} placeholder="Inverter Serial / Site ID" />
            </div>
            <button type="submit" disabled={saving} className="g-btn g-btn-primary">Create Custom Industry</button>
          </form>
        </section>

        <section className="g-card">
          <div className="g-card-header">
            <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><ShieldCheck size={18} /> Verified Payment Destinations</h2>
          </div>
          <p style={{ fontSize: 13, color: "var(--g-text-muted)", marginBottom: 14 }}>
            Only verified destinations configured here are shown during marketplace checkout. Submitted customer references remain unverified until reconciled in FinOps.
          </p>
          <div style={{ display: "grid", gap: 10, marginBottom: 16 }}>
            {destinations.length === 0 ? (
              <div className="g-td-muted">No verified payment destinations configured yet.</div>
            ) : destinations.map((d) => (
              <div key={d.id} className="g-card" style={{ padding: 12, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <div>
                  <strong>{d.provider_name}</strong> ({d.method.toUpperCase()}) — {d.account_name} · <code>{d.account_number}</code>
                  {d.branch_or_instructions && <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>{d.branch_or_instructions}</div>}
                </div>
                <span className="g-badge" style={{ background: "rgba(16, 185, 129, 0.14)", color: "#047857" }}>Verified</span>
              </div>
            ))}
          </div>
          <form onSubmit={addDestination} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10, alignItems: "end" }}>
            <div className="g-form-group" style={{ marginBottom: 0 }}>
              <label className="g-label" htmlFor="pd-method">Method</label>
              <select id="pd-method" className="g-select" value={destForm.method} onChange={(e) => setDestForm((f) => ({ ...f, method: e.target.value }))}>
                <option value="mpesa">M-Pesa</option>
                <option value="tigopesa">Tigo Pesa</option>
                <option value="airtel">Airtel Money</option>
                <option value="bank">Bank Transfer</option>
              </select>
            </div>
            <div className="g-form-group" style={{ marginBottom: 0 }}>
              <label className="g-label" htmlFor="pd-prov">Provider</label>
              <input id="pd-prov" className="g-input" value={destForm.provider_name} onChange={(e) => setDestForm((f) => ({ ...f, provider_name: e.target.value }))} required />
            </div>
            <div className="g-form-group" style={{ marginBottom: 0 }}>
              <label className="g-label" htmlFor="pd-name">Account Name</label>
              <input id="pd-name" className="g-input" value={destForm.account_name} onChange={(e) => setDestForm((f) => ({ ...f, account_name: e.target.value }))} required />
            </div>
            <div className="g-form-group" style={{ marginBottom: 0 }}>
              <label className="g-label" htmlFor="pd-num">Account / Paybill Number</label>
              <input id="pd-num" className="g-input" value={destForm.account_number} onChange={(e) => setDestForm((f) => ({ ...f, account_number: e.target.value }))} required />
            </div>
            <button type="submit" disabled={saving} className="g-btn g-btn-primary">Add Verified Destination</button>
          </form>
        </section>
      </main>
    </>
  )
}
