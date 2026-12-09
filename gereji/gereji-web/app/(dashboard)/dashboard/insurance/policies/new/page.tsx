"use client"

import { useState, useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Header } from "@/components/layout/header"
import Link from "next/link"

type Vehicle  = { id: string; plate: string; make: string; model: string; year: number | null }
type Customer = { id: string; name: string; phone: string | null }

const TZ_INSURERS = [
  "AAR Insurance Tanzania","APA Insurance Tanzania","Jubilee Insurance Tanzania",
  "STRATEGIS Insurance","GA Insurance Tanzania","Britam Insurance Tanzania",
  "UAP Insurance Tanzania","Heritage Insurance Tanzania","Mayfair Insurance Tanzania",
  "Phoenix of Tanzania Assurance","NIC Insurance Tanzania","CIC Africa General Insurance",
  "Amana Takaful Insurance","Resolution Insurance Tanzania","Excel Insurance",
  "Pioneer Insurance","Bumaco Insurance","Corporate Insurance Tanzania",
  "Concord Insurance Tanzania","Innovations Insurance","MHL Insurance",
  "Millennium Insurance","MGen Insurance","Mwananga Insurance",
]

const COVER_TYPES = [
  { value: "comprehensive", label: "Comprehensive", desc: "Full cover — own damage + third party" },
  { value: "tpft",  label: "Third Party Fire & Theft", desc: "Third party + fire & theft protection" },
  { value: "tpo",   label: "Third Party Only",  desc: "Third party liability only" },
  { value: "act_only", label: "Act Only",       desc: "Minimum legal requirement" },
]

const ADDONS = [
  { id: "zero_dep",      label: "Zero Depreciation",    desc: "No depreciation on parts replacement" },
  { id: "excess_prot",   label: "Excess Protector",     desc: "Covers your policy excess on claims" },
  { id: "towing",        label: "Emergency Towing",     desc: "24/7 roadside assistance & towing" },
  { id: "windscreen",    label: "Windscreen Cover",     desc: "Full windscreen replacement" },
  { id: "pvt",           label: "Political Violence & Terrorism", desc: "PVT & riot cover" },
  { id: "personal_acc",  label: "Personal Accident",   desc: "Driver personal accident benefit" },
  { id: "passenger_li",  label: "Passenger Liability",  desc: "Occupant injury liability" },
  { id: "loss_of_use",   label: "Loss of Use",         desc: "Daily transport allowance while off road" },
]

// Tanzania motor insurance premium calculator
function calcPremium(coverType: string, sumInsured: number, addons: string[]): number {
  const rates: Record<string, number> = {
    comprehensive: 0.04, tpft: 0.025, tpo: 0, act_only: 0,
  }
  const minimums: Record<string, number> = {
    comprehensive: 200000, tpft: 150000, tpo: 150000, act_only: 80000,
  }
  const flat: Record<string, number> = { tpo: 150000, act_only: 80000 }

  let base = flat[coverType] ?? Math.max(sumInsured * (rates[coverType] ?? 0), minimums[coverType] ?? 0)

  const addonRates: Record<string, number> = {
    zero_dep: 0.15, excess_prot: 0.05, towing: 0.03, windscreen: 0.02,
    pvt: 0.0015, passenger_li: 0.05,
  }
  const addonFlat: Record<string, number> = { personal_acc: 15000, loss_of_use: 10000 }

  let addonTotal = 0
  for (const a of addons) {
    if (a === "pvt") addonTotal += sumInsured * 0.0015
    else if (addonRates[a]) addonTotal += base * addonRates[a]
    if (addonFlat[a]) addonTotal += addonFlat[a]
  }

  return Math.round(base + addonTotal + 40) // 40 = stamp duty
}

export default function NewPolicyPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError]           = useState("")

  const [vehicles,  setVehicles]  = useState<Vehicle[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  useEffect(() => {
    fetch("/api/vehicles").then(r => r.json()).then(d => setVehicles(Array.isArray(d) ? d : []))
    fetch("/api/customers").then(r => r.json()).then(d => setCustomers(Array.isArray(d) ? d : []))
  }, [])

  const initialCover = searchParams.get("coverType") || "comprehensive"
  const initialSum = searchParams.get("sumInsured") || ""
  const initialAddons = (searchParams.get("addons") || "").split(",").map(s => s.trim()).filter(Boolean)
  const initialPremium = searchParams.get("premium") || ""

  const [vehicleId,  setVehicleId]  = useState("")
  const [customerId, setCustomerId] = useState("")
  const [policyNo,   setPolicyNo]   = useState("")
  const [insurer,    setInsurer]    = useState("")
  const [coverType,  setCoverType]  = useState(initialCover)
  const [sumInsured, setSumInsured] = useState(initialSum)
  const [premiumOverride, setPremiumOverride] = useState(initialPremium)
  const [startDate,  setStartDate]  = useState("")
  const [expiryDate, setExpiryDate] = useState("")
  const [addons,     setAddons]     = useState<string[]>(initialAddons)
  const [notes,      setNotes]      = useState("")

  const estimatedPremium = sumInsured && Number(sumInsured) > 0
    ? calcPremium(coverType, Number(sumInsured), addons)
    : null
  const finalPremium = premiumOverride.trim() !== "" ? Number(premiumOverride) : estimatedPremium

  // Auto-set expiry 1 year from start
  function handleStartDate(v: string) {
    setStartDate(v)
    if (v && !expiryDate) {
      const d = new Date(v); d.setFullYear(d.getFullYear() + 1)
      setExpiryDate(d.toISOString().substring(0, 10))
    }
  }

  function toggleAddon(id: string) {
    setAddons(prev => prev.includes(id) ? prev.filter(a => a !== id) : [...prev, id])
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!policyNo || !insurer) { setError("Policy number and insurer are required."); return }
    setSubmitting(true); setError("")
    try {
      const r = await fetch("/api/insurance/policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vehicleId: vehicleId || null, customerId: customerId || null,
          policyNo, insurer, coverType,
          sumInsured: sumInsured ? Number(sumInsured) : null,
          premium: finalPremium,
          startDate: startDate || null, expiryDate: expiryDate || null,
          addons, notes: notes || null, status: "active",
        }),
      })
      if (r.ok) {
        const p = await r.json()
        router.push(`/dashboard/insurance/policies/${p.id}`)
        router.refresh()
      } else {
        const err = await r.json()
        setError(err.error ?? "Failed to save policy")
      }
    } catch { setError("An error occurred") }
    finally  { setSubmitting(false) }
  }

  return (
    <>
      <Header title="New Policy" />
      <main className="g-main">
        <div className="njc-wrap">
          <div className="njc-backrow">
            <Link href="/dashboard/insurance/policies" className="g-btn g-btn-ghost g-btn-sm">← Back</Link>
          </div>

          <form onSubmit={handleSubmit}>

            {/* Vehicle & Customer */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Vehicle &amp; Customer</div>
              <div className="njc-sec-body">
                <div className="njc-row-2">
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="ins-vehicle">Vehicle</label>
                    <select id="ins-vehicle" className="g-select" value={vehicleId} onChange={e => setVehicleId(e.target.value)}>
                      <option value="">Select vehicle…</option>
                      {vehicles.map(v => (
                        <option key={v.id} value={v.id}>{v.plate} — {v.make} {v.model} {v.year ?? ""}</option>
                      ))}
                    </select>
                  </div>
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="ins-customer">Customer</label>
                    <select id="ins-customer" className="g-select" value={customerId} onChange={e => setCustomerId(e.target.value)}>
                      <option value="">Select customer…</option>
                      {customers.map(c => (
                        <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Policy details */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Policy Details</div>
              <div className="njc-sec-body">
                <div className="njc-row-2">
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="ins-pno">Policy Number *</label>
                    <input id="ins-pno" className="g-input" required value={policyNo}
                      onChange={e => setPolicyNo(e.target.value)} placeholder="e.g. TZ/MOT/2025/001234" />
                  </div>
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="ins-insurer">Insurer *</label>
                    <input id="ins-insurer" className="g-input" required list="ins-insurer-list"
                      value={insurer} onChange={e => setInsurer(e.target.value)} placeholder="Select or type insurer…" />
                    <datalist id="ins-insurer-list">
                      {TZ_INSURERS.map(n => <option key={n} value={n} />)}
                    </datalist>
                  </div>
                </div>
                <div className="njc-row-2">
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="ins-start">Start Date</label>
                    <input id="ins-start" className="g-input" type="date" value={startDate} onChange={e => handleStartDate(e.target.value)} />
                  </div>
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="ins-expiry">Expiry Date</label>
                    <input id="ins-expiry" className="g-input" type="date" value={expiryDate} onChange={e => setExpiryDate(e.target.value)} />
                  </div>
                </div>
              </div>
            </div>

            {/* Cover type */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Cover Type</div>
              <div className="njc-sec-body">
                <div className="ins-cover-grid">
                  {COVER_TYPES.map(ct => (
                    <button key={ct.value} type="button"
                      className={`ins-cover-tile${coverType === ct.value ? " selected" : ""}`}
                      onClick={() => setCoverType(ct.value)}>
                      <div className="ins-ct-label">{ct.label}</div>
                      <div className="ins-ct-desc">{ct.desc}</div>
                    </button>
                  ))}
                </div>

                <div className="njc-field njc-mt14">
                  <label className="njc-label" htmlFor="ins-sum">Sum Insured / Vehicle Value (TZS)</label>
                  <input id="ins-sum" className="g-input" type="number" min="0" step="1000"
                    value={sumInsured} onChange={e => setSumInsured(e.target.value)}
                    placeholder="e.g. 15000000" />
                </div>

                <div className="njc-field njc-mt14">
                  <label className="njc-label" htmlFor="ins-premium">Editable Annual Premium (TZS)</label>
                  <input id="ins-premium" className="g-input" type="number" min="0" step="100"
                    value={premiumOverride}
                    onChange={e => setPremiumOverride(e.target.value)}
                    placeholder={estimatedPremium !== null ? String(estimatedPremium) : "Enter negotiated insurer premium"} />
                </div>

                {estimatedPremium !== null && (
                  <div className="ins-premium-estimate">
                    <div className="ins-pe-label">Estimated Annual Premium</div>
                    <div className="ins-pe-val">TZS {estimatedPremium.toLocaleString()}</div>
                    <div className="ins-pe-note">Carried from estimate — override above with your insurer&apos;s confirmed figure</div>
                  </div>
                )}
              </div>
            </div>

            {/* Add-ons */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Add-ons &amp; Extensions</div>
              <div className="njc-sec-body">
                <div className="ins-addon-grid">
                  {ADDONS.map(a => {
                    const on = addons.includes(a.id)
                    return (
                      <label key={a.id} className={`ins-addon-tile${on ? " selected" : ""}`}>
                        <input type="checkbox" className="njc-check-input" checked={on}
                          aria-label={a.label}
                          onChange={() => toggleAddon(a.id)} />
                        <div className="ins-addon-label">{a.label}</div>
                        <div className="ins-addon-desc">{a.desc}</div>
                      </label>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Notes */}
            <div className="njc-section">
              <div className="njc-sec-hdr">Notes</div>
              <div className="njc-sec-body">
                <textarea className="g-textarea" rows={3} value={notes} onChange={e => setNotes(e.target.value)}
                  placeholder="Additional policy notes, conditions, exclusions…" />
              </div>
            </div>

            {error && <div className="njc-error"><i className="ki-outline ki-information-5" /> {error}</div>}

            <button type="submit" className="g-btn g-btn-primary njc-submit" disabled={submitting}>
              {submitting ? "Saving…" : "Save Policy"}
            </button>
          </form>
        </div>
      </main>
    </>
  )
}
