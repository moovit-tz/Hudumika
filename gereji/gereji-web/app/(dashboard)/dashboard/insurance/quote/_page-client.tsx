"use client"

import { useState } from "react"
import { Header } from "@/components/layout/header"
import Link from "next/link"
import { TrendingUp, Shield, CheckCircle } from "lucide-react"
import { NumberInput } from "@/components/ui/number-input"

const COVER_TYPES = [
  { value: "comprehensive", label: "Comprehensive",          rate: 0.04,  min: 200000, desc: "Full protection — own damage + 3rd party. Recommended." },
  { value: "tpft",          label: "Third Party Fire & Theft", rate: 0.025, min: 150000, desc: "Third party + fire & theft. Good mid-range cover." },
  { value: "tpo",           label: "Third Party Only",       rate: 0,     min: 150000, flat: 150000, desc: "Third party liability only. Minimum basic cover." },
  { value: "act_only",      label: "Act Only",               rate: 0,     min: 80000,  flat: 80000,  desc: "Absolute minimum legal requirement." },
]

const ADDONS = [
  { id: "zero_dep",     label: "Zero Depreciation",           type: "pct",  rate: 0.15, note: "+15% of base premium" },
  { id: "excess_prot",  label: "Excess Protector",            type: "pct",  rate: 0.05, note: "+5% of base premium" },
  { id: "towing",       label: "Emergency Towing 24/7",       type: "pct",  rate: 0.03, note: "+3% of base premium" },
  { id: "windscreen",   label: "Windscreen Cover",            type: "pct",  rate: 0.02, note: "+2% of base premium" },
  { id: "pvt",          label: "Political Violence & Terrorism", type: "si", rate: 0.0015, note: "+0.15% of sum insured" },
  { id: "personal_acc", label: "Personal Accident Cover",    type: "flat", amount: 15000, note: "+TZS 15,000/year" },
  { id: "passenger_li", label: "Passenger Liability",         type: "pct",  rate: 0.05, note: "+5% of base premium" },
  { id: "loss_of_use",  label: "Loss of Use",                 type: "flat", amount: 10000, note: "+TZS 10,000/year" },
]

const VEHICLE_TYPES = [
  { value: "private",     label: "Private Car"       },
  { value: "commercial",  label: "Commercial Vehicle" },
  { value: "motorcycle",  label: "Motorcycle / Boda"  },
  { value: "pickup",      label: "Pickup / 4x4"       },
]

const TZ_INSURERS = [
  "AAR Insurance Tanzania","APA Insurance Tanzania","Jubilee Insurance Tanzania",
  "STRATEGIS Insurance","GA Insurance Tanzania","Britam Insurance Tanzania",
  "UAP Insurance Tanzania","Heritage Insurance Tanzania","Mayfair Insurance Tanzania",
  "Phoenix of Tanzania Assurance","NIC Insurance Tanzania","CIC Africa General Insurance",
]

function calcBreakdown(coverType: string, sumInsured: number, addons: string[]) {
  const ct = COVER_TYPES.find(c => c.value === coverType)
  if (!ct || sumInsured <= 0) return null

  const base = ct.flat ?? Math.max(sumInsured * ct.rate, ct.min)
  const stampDuty = 40

  const addonLines: { label: string; amount: number }[] = []
  for (const aid of addons) {
    const a = ADDONS.find(x => x.id === aid)
    if (!a) continue
    if (a.type === "pct" && a.rate)   addonLines.push({ label: a.label, amount: Math.round(base * a.rate) })
    if (a.type === "si" && a.rate)    addonLines.push({ label: a.label, amount: Math.round(sumInsured * a.rate) })
    if (a.type === "flat" && a.amount) addonLines.push({ label: a.label, amount: a.amount })
  }

  const addonsTotal = addonLines.reduce((s, l) => s + l.amount, 0)
  const total = base + addonsTotal + stampDuty

  return { base, addonsTotal, stampDuty, total, addonLines }
}

export default function QuotePage() {
  const [coverType,    setCoverType]    = useState("comprehensive")
  const [sumInsured,   setSumInsured]   = useState("")
  const [vehicleType,  setVehicleType]  = useState("private")
  const [addons,       setAddons]       = useState<string[]>([])
  const [showResult,   setShowResult]   = useState(false)

  function toggleAddon(id: string) {
    setAddons(prev => prev.includes(id) ? prev.filter(a => a !== id) : [...prev, id])
  }

  const si = Number(sumInsured) || 0
  const breakdown = showResult && si > 0 ? calcBreakdown(coverType, si, addons) : null
  const ct = COVER_TYPES.find(c => c.value === coverType)!

  return (
    <>
      <Header title="Get a Quote" />
      <main className="g-main">
        <div className="ins-quote-wrap">

          {/* Left — inputs */}
          <div className="ins-quote-form">

            <div className="njc-section">
              <div className="njc-sec-hdr"><TrendingUp size={15} /> Vehicle Details</div>
              <div className="njc-sec-body">
                <div className="njc-row-2">
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="qt-vtype">Vehicle Type</label>
                    <select id="qt-vtype" className="g-select" value={vehicleType} onChange={e => setVehicleType(e.target.value)}>
                      {VEHICLE_TYPES.map(v => <option key={v.value} value={v.value}>{v.label}</option>)}
                    </select>
                  </div>
                  <div className="njc-field">
                    <label className="njc-label" htmlFor="qt-si">Vehicle Value / Sum Insured (TZS)</label>
                    <NumberInput id="qt-si" className="g-input" min="0" step="100000"
                      value={sumInsured} onChange={e => setSumInsured(e.target.value)}
                      placeholder="e.g. 15000000" />
                  </div>
                </div>
              </div>
            </div>

            <div className="njc-section">
              <div className="njc-sec-hdr"><Shield size={15} /> Cover Type</div>
              <div className="njc-sec-body">
                <div className="ins-cover-grid">
                  {COVER_TYPES.map(c => (
                    <button key={c.value} type="button"
                      className={`ins-cover-tile${coverType === c.value ? " selected" : ""}`}
                      onClick={() => { setCoverType(c.value); setShowResult(false) }}>
                      <div className="ins-ct-label">{c.label}</div>
                      <div className="ins-ct-desc">{c.desc}</div>
                      <div className="ins-ct-rate">
                        {c.flat ? `TZS ${c.flat.toLocaleString()} flat` : `${(c.rate * 100).toFixed(1)}% of value`}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="njc-section">
              <div className="njc-sec-hdr">Add-ons</div>
              <div className="njc-sec-body">
                <div className="ins-addon-grid">
                  {ADDONS.map(a => {
                    const on = addons.includes(a.id)
                    return (
                      <label key={a.id} className={`ins-addon-tile${on ? " selected" : ""}`}>
                        <input type="checkbox" className="njc-check-input" checked={on}
                          aria-label={a.label} onChange={() => { toggleAddon(a.id); setShowResult(false) }} />
                        <div className="ins-addon-label">{a.label}</div>
                        <div className="ins-addon-desc">{a.note}</div>
                      </label>
                    )
                  })}
                </div>
              </div>
            </div>

            <button type="button" className="g-btn g-btn-primary njc-submit"
              disabled={si <= 0}
              onClick={() => setShowResult(true)}>
              Calculate Premium
            </button>
          </div>

          {/* Right — result */}
          <div className="ins-quote-result">
            {!showResult || !breakdown ? (
              <div className="ins-quote-placeholder">
                <Shield size={48} className="ins-qp-icon" />
                <div className="ins-qp-title">Enter vehicle value and click Calculate</div>
                <div className="ins-qp-sub">We&apos;ll estimate your annual premium based on Tanzania market rates.</div>
              </div>
            ) : (
              <div className="ins-quote-card">
                <div className="ins-qc-header">
                  <CheckCircle size={22} className="ins-qc-ok" />
                  <div>
                    <div className="ins-qc-title">Your Estimated Premium</div>
                    <div className="ins-qc-cover">{ct.label}</div>
                  </div>
                </div>

                <div className="ins-qc-total">
                  TZS {breakdown.total.toLocaleString()}
                  <span className="ins-qc-period">/year</span>
                </div>

                <div className="ins-qc-breakdown">
                  <div className="ins-qcb-row">
                    <span>Base premium ({ct.label})</span>
                    <span>TZS {breakdown.base.toLocaleString()}</span>
                  </div>
                  {breakdown.addonLines.map(l => (
                    <div key={l.label} className="ins-qcb-row ins-qcb-addon">
                      <span>{l.label}</span>
                      <span>TZS {l.amount.toLocaleString()}</span>
                    </div>
                  ))}
                  <div className="ins-qcb-row ins-qcb-stamp">
                    <span>Stamp Duty</span>
                    <span>TZS {breakdown.stampDuty}</span>
                  </div>
                  <div className="ins-qcb-row ins-qcb-total">
                    <span>Total</span>
                    <span>TZS {breakdown.total.toLocaleString()}</span>
                  </div>
                </div>

                <div className="ins-qc-note">
                  Indicative estimate based on standard Tanzania market rates. Final premium depends on the insurer, vehicle age, driver history, and policy terms.
                </div>

                <div className="ins-qc-insurers">
                  <div className="ins-qc-ins-title">Compare quotes from Tanzania&apos;s TIRA-licensed insurers:</div>
                  <div className="ins-qc-ins-list">
                    {TZ_INSURERS.slice(0, 6).map(n => (
                      <span key={n} className="ins-qc-ins-chip">{n}</span>
                    ))}
                  </div>
                </div>

                <Link
                  href={`/dashboard/insurance/policies/new?${new URLSearchParams({
                    coverType,
                    sumInsured: String(sumInsured || ""),
                    addons: addons.join(","),
                    premium: String(breakdown.total),
                  }).toString()}`}
                  className="g-btn g-btn-primary ins-qc-cta"
                >
                  Add Policy with this Cover →
                </Link>
              </div>
            )}
          </div>

        </div>
      </main>
    </>
  )
}
