"use client"

import { useState, useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Header } from "@/components/layout/header"
import Link from "next/link"
import { Suspense } from "react"
import { Glyph } from "@/components/ui/glyph"
import { NumberInput } from "@/components/ui/number-input"

type Vehicle  = { id: string; plate: string; make: string; model: string }
type Customer = { id: string; name: string; phone: string | null }
type Policy   = { id: string; policyNo: string; insurer: string; coverType: string }

const INCIDENT_TYPES = [
  { value: "accident",  label: "Accident",  icon: "CarFront" },
  { value: "theft",     label: "Theft",     icon: "LockOpen" },
  { value: "fire",      label: "Fire",      icon: "Flame" },
  { value: "vandalism", label: "Vandalism", icon: "Hammer" },
  { value: "flood",     label: "Flood",     icon: "Waves" },
  { value: "other",     label: "Other",     icon: "ClipboardList" },
]

function NewClaimForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const prefillPolicyId = searchParams.get("policyId") ?? ""

  const [submitting, setSubmitting] = useState(false)
  const [error, setError]           = useState("")

  const [vehicles,  setVehicles]  = useState<Vehicle[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [policies,  setPolicies]  = useState<Policy[]>([])
  useEffect(() => {
    fetch("/api/vehicles").then(r => r.json()).then(d => setVehicles(Array.isArray(d) ? d : []))
    fetch("/api/customers").then(r => r.json()).then(d => setCustomers(Array.isArray(d) ? d : []))
    fetch("/api/insurance/policies").then(r => r.json()).then((d: {policy: Policy}[]) =>
      setPolicies(Array.isArray(d) ? d.map(row => row.policy) : []))
  }, [])

  const [vehicleId,     setVehicleId]     = useState("")
  const [customerId,    setCustomerId]    = useState("")
  const [policyId,      setPolicyId]      = useState(prefillPolicyId)
  const [incidentType,  setIncidentType]  = useState("accident")
  const [incidentDate,  setIncidentDate]  = useState(new Date().toISOString().substring(0, 10))
  const [description,   setDescription]  = useState("")
  const [estimatedCost, setEstimatedCost] = useState("")
  const [adjustorName,  setAdjustorName]  = useState("")
  const [notes,         setNotes]         = useState("")

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!description) { setError("Incident description is required."); return }
    setSubmitting(true); setError("")
    try {
      const r = await fetch("/api/insurance/claims", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vehicleId: vehicleId || null, customerId: customerId || null,
          policyId: policyId || null, incidentType, incidentDate,
          description, estimatedCost: estimatedCost ? Number(estimatedCost) : null,
          adjustorName: adjustorName || null, notes: notes || null,
        }),
      })
      if (r.ok) {
        const c = await r.json()
        router.push(`/dashboard/insurance/claims/${c.id}`)
        router.refresh()
      } else {
        const err = await r.json()
        setError(err.error ?? "Failed to lodge claim")
      }
    } catch { setError("An error occurred") }
    finally  { setSubmitting(false) }
  }

  return (
    <>
      <Header title="Lodge Claim" />
      <main className="g-main">
        <div className="njc-wrap">
          <div className="njc-backrow">
            <Link href="/dashboard/insurance/claims" className="g-btn g-btn-ghost g-btn-sm">← Back</Link>
          </div>

          <form onSubmit={handleSubmit}>

            {/* Vehicle, Customer & Policy */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Incident Details</div>
              <div className="njc-sec-body">
                <div className="njc-row-2">
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="cl-vehicle">Vehicle</label>
                    <select id="cl-vehicle" className="g-select" value={vehicleId} onChange={e => setVehicleId(e.target.value)}>
                      <option value="">Select vehicle…</option>
                      {vehicles.map(v => (
                        <option key={v.id} value={v.id}>{v.plate} — {v.make} {v.model}</option>
                      ))}
                    </select>
                  </div>
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="cl-customer">Customer</label>
                    <select id="cl-customer" className="g-select" value={customerId} onChange={e => setCustomerId(e.target.value)}>
                      <option value="">Select customer…</option>
                      {customers.map(c => (
                        <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="njc-row-2">
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="cl-policy">Insurance Policy</label>
                    <select id="cl-policy" className="g-select" value={policyId} onChange={e => setPolicyId(e.target.value)}>
                      <option value="">Select policy…</option>
                      {policies.map(p => (
                        <option key={p.id} value={p.id}>{p.policyNo} — {p.insurer}</option>
                      ))}
                    </select>
                  </div>
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="cl-date">Incident Date *</label>
                    <input id="cl-date" className="g-input" type="date" required
                      value={incidentDate} onChange={e => setIncidentDate(e.target.value)} />
                  </div>
                </div>
              </div>
            </div>

            {/* Incident type */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Incident Type</div>
              <div className="njc-sec-body">
                <div className="ins-incident-grid">
                  {INCIDENT_TYPES.map(it => (
                    <button key={it.value} type="button"
                      className={`ins-incident-tile${incidentType === it.value ? " selected" : ""}`}
                      onClick={() => setIncidentType(it.value)}>
                      <span className="ins-it-icon"><Glyph name={it.icon} size={20} /></span>
                      <span className="ins-it-label">{it.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Description & Costs */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Description &amp; Assessment</div>
              <div className="njc-sec-body">
                <div className="njc-field njc-mb14">
                  <label className="njc-label" htmlFor="cl-desc">Incident Description *</label>
                  <textarea id="cl-desc" className="g-textarea" rows={4} required
                    value={description} onChange={e => setDescription(e.target.value)}
                    placeholder="Describe what happened, location, extent of damage, witnesses…" />
                </div>
                <div className="njc-row-2">
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="cl-cost">Estimated Repair Cost (TZS)</label>
                    <NumberInput id="cl-cost" className="g-input" min="0"
                      value={estimatedCost} onChange={e => setEstimatedCost(e.target.value)}
                      placeholder="e.g. 2500000" />
                  </div>
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="cl-adj">Loss Adjustor Name</label>
                    <input id="cl-adj" className="g-input" value={adjustorName}
                      onChange={e => setAdjustorName(e.target.value)}
                      placeholder="Assigned adjustor (if known)" />
                  </div>
                </div>
                <div className="njc-field">
                  <label className="njc-label" htmlFor="cl-notes">Additional Notes</label>
                  <textarea id="cl-notes" className="g-textarea" rows={2}
                    value={notes} onChange={e => setNotes(e.target.value)}
                    placeholder="Police report number, tow details, photos taken…" />
                </div>
              </div>
            </div>

            {error && <div className="njc-error"><i className="ki-outline ki-information-5" /> {error}</div>}

            <button type="submit" className="g-btn g-btn-primary njc-submit" disabled={submitting}>
              {submitting ? "Lodging Claim…" : "Lodge Claim"}
            </button>
          </form>
        </div>
      </main>
    </>
  )
}

export default function NewClaimPage() {
  return <Suspense><NewClaimForm /></Suspense>
}
