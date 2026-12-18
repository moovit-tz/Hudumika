"use client"

/**
 * New insurance policy: a full-screen, 5-step wizard (no page scrolling; Back / Next).
 *  1 Vehicle & customer · 2 Policy · 3 Cover & premium · 4 Add-ons · 5 Review & save.
 * Arrives pre-filled from a quote (?coverType, sumInsured, addons, premium). The premium the
 * quote carried, or one typed in, always wins over the rough guide, and is labelled as such.
 */
import { Suspense, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { Header } from "@/components/layout/header"
import { ArrowLeft, ArrowRight, Check, Shield, ShieldCheck, ShieldHalf, ShieldOff, Sparkles, X } from "lucide-react"
import { getCarLogo, getCarImage } from "@/lib/car-images"
import { TiramisVerifyModal } from "@/components/tiramis/tiramis-verify-modal"
import { AddonsArt, CarArt, CertificateArt, ShieldArt } from "./policy-art"
import "../../../assets/new/asset-wizard.css"
import "./policy-wizard.css"

type Vehicle = { id: string; plate: string; make: string; model: string; year: number | null; customerId?: string | null }
type Customer = { id: string; name: string; phone: string | null }

const TZ_INSURERS = [
  "AAR Insurance Tanzania", "APA Insurance Tanzania", "Jubilee Insurance Tanzania",
  "STRATEGIS Insurance", "GA Insurance Tanzania", "Britam Insurance Tanzania",
  "UAP Insurance Tanzania", "Heritage Insurance Tanzania", "Mayfair Insurance Tanzania",
  "Phoenix of Tanzania Assurance", "NIC Insurance Tanzania", "CIC Africa General Insurance",
  "Amana Takaful Insurance", "Resolution Insurance Tanzania", "Excel Insurance",
  "Pioneer Insurance", "Bumaco Insurance", "Corporate Insurance Tanzania",
  "Concord Insurance Tanzania", "Innovations Insurance", "MHL Insurance",
  "Millennium Insurance", "MGen Insurance", "Mwananga Insurance",
]

const COVER_TYPES = [
  { value: "comprehensive", label: "Comprehensive", desc: "Own damage and third party", icon: <ShieldCheck size={20} /> },
  { value: "tpft", label: "Third party, fire & theft", desc: "Third party plus fire and theft", icon: <Shield size={20} /> },
  { value: "tpo", label: "Third party only", desc: "Liability to others only", icon: <ShieldHalf size={20} /> },
  { value: "act_only", label: "Act only", desc: "The legal minimum", icon: <ShieldOff size={20} /> },
]

const ADDONS = [
  { id: "zero_dep", label: "Zero depreciation", desc: "No depreciation on replaced parts" },
  { id: "excess_prot", label: "Excess protector", desc: "Covers the excess on a claim" },
  { id: "towing", label: "Emergency towing", desc: "24/7 roadside help and towing" },
  { id: "windscreen", label: "Windscreen", desc: "Full windscreen replacement" },
  { id: "pvt", label: "Political violence & terrorism", desc: "Riot and PVT cover" },
  { id: "personal_acc", label: "Personal accident", desc: "Driver accident benefit" },
  { id: "passenger_li", label: "Passenger liability", desc: "Injury to occupants" },
  { id: "loss_of_use", label: "Loss of use", desc: "Transport allowance while off the road" },
]

/** Typical motor cover by type (the insurer's schedule decides; shown as a guide). */
const PROTECTIONS = [
  { label: "Injury or death of other people", in: ["comprehensive", "tpft", "tpo", "act_only"] },
  { label: "Damage to other people's property", in: ["comprehensive", "tpft", "tpo"] },
  { label: "Fire damage to this vehicle", in: ["comprehensive", "tpft"] },
  { label: "Theft of this vehicle", in: ["comprehensive", "tpft"] },
  { label: "Accident damage to this vehicle", in: ["comprehensive"] },
]
const COVER_LEVEL: Record<string, number> = { act_only: 1, tpo: 2, tpft: 3, comprehensive: 4 }

/** A rough guide only (the insurer's figure is what counts). Same formula the quote screen used. */
function guidePremium(coverType: string, sumInsured: number, addons: string[]): number {
  const rates: Record<string, number> = { comprehensive: 0.04, tpft: 0.025, tpo: 0, act_only: 0 }
  const minimums: Record<string, number> = { comprehensive: 200000, tpft: 150000, tpo: 150000, act_only: 80000 }
  const flat: Record<string, number> = { tpo: 150000, act_only: 80000 }
  const base = flat[coverType] ?? Math.max(sumInsured * (rates[coverType] ?? 0), minimums[coverType] ?? 0)
  const addonRates: Record<string, number> = { zero_dep: 0.15, excess_prot: 0.05, towing: 0.03, windscreen: 0.02, passenger_li: 0.05 }
  const addonFlat: Record<string, number> = { personal_acc: 15000, loss_of_use: 10000 }
  let extra = 0
  for (const a of addons) {
    if (a === "pvt") extra += sumInsured * 0.0015
    else if (addonRates[a]) extra += base * addonRates[a]
    if (addonFlat[a]) extra += addonFlat[a]
  }
  return Math.round(base + extra + 40) // 40 = stamp duty
}

/** "6 900 000", "6,900,000" or "6900000.00" → 6900000. Anything else → "". */
const digits = (v: string | null) => {
  if (!v) return ""
  const n = Number(v.replace(/[\s,]/g, ""))
  return Number.isFinite(n) && n >= 0 ? String(Math.round(n)) : ""
}
const money = (n: number) => `TZS ${n.toLocaleString("en-GB")}`
const plusYear = (iso: string) => { const d = new Date(iso); d.setFullYear(d.getFullYear() + 1); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10) }
const fmtDay = (iso: string) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—")

const STEPS = [
  { id: "who", label: "Vehicle & customer" },
  { id: "policy", label: "Policy" },
  { id: "cover", label: "Cover & premium" },
  { id: "addons", label: "Add-ons" },
  { id: "review", label: "Review" },
] as const
type StepId = (typeof STEPS)[number]["id"]

function NewPolicyForm() {
  const router = useRouter()
  const sp = useSearchParams()
  const fromQuote = sp.has("premium") || sp.has("coverType") || sp.has("sumInsured")

  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  useEffect(() => {
    fetch("/api/vehicles").then(r => (r.ok ? r.json() : [])).then(d => setVehicles(Array.isArray(d) ? d : [])).catch(() => {})
    fetch("/api/customers").then(r => (r.ok ? r.json() : [])).then(d => setCustomers(Array.isArray(d) ? d : [])).catch(() => {})
  }, [])

  const [step, setStep] = useState<StepId>("who")
  const [vehicleId, setVehicleId] = useState("")
  const [customerId, setCustomerId] = useState("")
  const [policyNo, setPolicyNo] = useState("")
  const [insurer, setInsurer] = useState("")
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [expiryDate, setExpiryDate] = useState(() => plusYear(new Date().toISOString().slice(0, 10)))
  const [coverType, setCoverType] = useState(() => (COVER_TYPES.some(c => c.value === sp.get("coverType")) ? sp.get("coverType")! : "comprehensive"))
  const [sumInsured, setSumInsured] = useState(() => digits(sp.get("sumInsured")))
  const [premium, setPremium] = useState(() => digits(sp.get("premium")))
  const [premiumFromQuote, setPremiumFromQuote] = useState(() => !!digits(sp.get("premium")))
  const [addons, setAddons] = useState<string[]>(() => (sp.get("addons") ?? "").split(",").map(s => s.trim()).filter(a => ADDONS.some(x => x.id === a)))
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  const vehicle = vehicles.find(v => v.id === vehicleId)
  const customer = customers.find(c => c.id === customerId)
  const cover = COVER_TYPES.find(c => c.value === coverType)!
  const guide = useMemo(() => (Number(sumInsured) > 0 || coverType === "tpo" || coverType === "act_only" ? guidePremium(coverType, Number(sumInsured) || 0, addons) : null), [coverType, sumInsured, addons])
  const finalPremium = premium !== "" ? Number(premium) : guide
  const datesBad = !!startDate && !!expiryDate && expiryDate <= startDate
  const coverLevel = COVER_LEVEL[coverType] ?? 1
  const carPhoto = vehicle ? getCarImage(vehicle.make, vehicle.model, vehicle.year ?? 2020) : null
  const logo = vehicle ? getCarLogo(vehicle.make) : null
  const [photoFailed, setPhotoFailed] = useState(false)
  const [tiramisOpen, setTiramisOpen] = useState(false)
  useEffect(() => { setPhotoFailed(false) }, [vehicleId])
  // Policies this vehicle already has, so nobody insures it twice by mistake.
  const [onVehicle, setOnVehicle] = useState<{ id: string; no: string; insurer: string; cover: string; status: string; expiry: string | null }[] | null>(null)
  useEffect(() => {
    setOnVehicle(null)
    if (!vehicleId) return
    let live = true
    fetch(`/api/insurance/policies?vehicleId=${encodeURIComponent(vehicleId)}`)
      .then(r => (r.ok ? r.json() : []))
      .then((rows: { policy: { id: string; policyNo: string; insurer: string; coverType: string; status: string; expiryDate: string | null } }[]) => {
        if (live) setOnVehicle((Array.isArray(rows) ? rows : []).map(r => ({ id: r.policy.id, no: r.policy.policyNo, insurer: r.policy.insurer, cover: r.policy.coverType, status: r.policy.status, expiry: r.policy.expiryDate })))
      })
      .catch(() => { if (live) setOnVehicle([]) })
    return () => { live = false }
  }, [vehicleId])
  const stillActive = (onVehicle ?? []).filter(p => p.status === "active" && (!p.expiry || p.expiry.slice(0, 10) >= (startDate || "")))
  const days = startDate && expiryDate ? Math.round((new Date(expiryDate).getTime() - new Date(startDate).getTime()) / 86400000) + 1 : null
  const elapsedPct = (() => {
    if (!startDate || !expiryDate || !days || days <= 0) return 0
    const p = (Date.now() - new Date(startDate).getTime()) / (days * 86400000)
    return Math.max(0, Math.min(100, Math.round(p * 100)))
  })()
  const renewalReminder = expiryDate && days && days > 30 ? (() => { const d = new Date(expiryDate); d.setDate(d.getDate() - 30); return fmtDay(d.toISOString().slice(0, 10)) })() : null

  const stepOk: Record<StepId, string> = {
    who: "",
    policy: !policyNo.trim() ? "Enter the policy number." : !insurer.trim() ? "Choose the insurer." : datesBad ? "The policy must end after it starts." : "",
    cover: coverType === "comprehensive" || coverType === "tpft" ? (Number(sumInsured) > 0 ? "" : "Enter the vehicle's value (sum insured).") : "",
    addons: "",
    review: "",
  }
  const idx = STEPS.findIndex(s => s.id === step)
  const reachable = (i: number) => STEPS.slice(0, i).every(s => !stepOk[s.id])

  function pickVehicle(id: string) {
    setVehicleId(id)
    const v = vehicles.find(x => x.id === id)
    if (v?.customerId && customers.some(c => c.id === v.customerId)) setCustomerId(v.customerId)
  }
  function pickStart(v: string) {
    setStartDate(v)
    if (v) setExpiryDate(plusYear(v))
  }
  function next() {
    const why = stepOk[step]
    if (why) { setError(why); return }
    setError("")
    setStep(STEPS[Math.min(idx + 1, STEPS.length - 1)].id)
  }

  async function save() {
    const firstBad = STEPS.find(s => stepOk[s.id])
    if (firstBad) { setStep(firstBad.id); setError(stepOk[firstBad.id]); return }
    setSaving(true); setError("")
    try {
      const r = await fetch("/api/insurance/policies", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vehicleId: vehicleId || null, customerId: customerId || null, policyNo: policyNo.trim(), insurer: insurer.trim(), coverType,
          sumInsured: sumInsured ? Number(sumInsured) : null, premium: finalPremium, startDate: startDate || null, expiryDate: expiryDate || null,
          addons, notes: notes.trim() || null, status: "active",
        }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setError(d.error ?? "The policy couldn't be saved. Try again."); setSaving(false); return }
      router.push(`/dashboard/insurance/policies/${d.id}`)
      router.refresh()
    } catch { setError("Network problem. Try again."); setSaving(false) }
  }

  return (
    <>
      <Header
        title="New policy"
        actions={
          <button type="button" className="g-btn g-btn-outline" onClick={() => setTiramisOpen(true)}>
            Verify on TIRAMIS
          </button>
        }
      />
      <main className="g-main aw-main">
        <section className="g-card aw" aria-label="New policy">
          <div className="pol-top">
          <Link href="/dashboard/insurance/policies" className="pol-back" aria-label="Back to policies"><ArrowLeft size={16} /><span>Policies</span></Link>
          <ol className="aw-steps">
            {STEPS.map((s, i) => {
              const done = i < idx
              return (
                <li key={s.id} className={`aw-step${s.id === step ? " is-on" : done ? " is-done" : ""}`} aria-current={s.id === step ? "step" : undefined}>
                  <button type="button" onClick={() => { setError(""); setStep(s.id) }} disabled={!reachable(i)}>
                    <span className="aw-step-no">{done ? <Check size={12} /> : i + 1}</span>
                    <span className="aw-step-label">{s.label}</span>
                    <span className="aw-step-sub">
                      {s.id === "who" ? (vehicle ? vehicle.plate : "Optional")
                        : s.id === "policy" ? (policyNo || "Number & insurer")
                        : s.id === "cover" ? cover.label
                        : s.id === "addons" ? (addons.length ? `${addons.length} chosen` : "None")
                        : finalPremium != null ? money(finalPremium) : "Check & save"}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
          </div>

          <div className="aw-body pol-body">
            {step === "who" && (
              <div className="pol-layout">
                <div className="pol-step">
                  <div className="aw-head"><h2>Which vehicle, and whose?</h2><p>Both are optional, but linking them puts the policy on the vehicle&apos;s and customer&apos;s records.</p></div>
                  <div className="aw-grid">
                    <div className="g-form-group aw-full"><label className="g-label" htmlFor="pol-vehicle">Vehicle</label>
                      <select id="pol-vehicle" className="g-select" value={vehicleId} onChange={e => pickVehicle(e.target.value)}>
                        <option value="">No vehicle</option>
                        {vehicles.map(v => <option key={v.id} value={v.id}>{v.plate} · {v.make} {v.model}{v.year ? ` ${v.year}` : ""}</option>)}
                      </select></div>
                    <div className="g-form-group aw-full"><label className="g-label" htmlFor="pol-customer">Customer</label>
                      <select id="pol-customer" className="g-select" value={customerId} onChange={e => setCustomerId(e.target.value)}>
                        <option value="">No customer</option>
                        {customers.map(c => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>)}
                      </select></div>
                  </div>
                  {vehicle && (
                    <div className="pol-existing">
                      <div className="pol-panel-title">Policies on {vehicle.plate}</div>
                      {onVehicle === null ? <p className="pol-panel-text">Checking…</p>
                        : onVehicle.length === 0 ? <p className="pol-panel-text">None yet. This will be its first policy.</p>
                        : (
                          <ul className="pol-ex-list">
                            {onVehicle.slice(0, 3).map(p => (
                              <li key={p.id}>
                                <span className="pol-ex-main"><strong className="g-mono">{p.no}</strong><small>{p.insurer} · {COVER_TYPES.find(c => c.value === p.cover)?.label ?? p.cover}</small></span>
                                <span className={"g-badge g-badge-gray"}>{p.status === "active" ? `Until ${fmtDay(p.expiry ?? "")}` : p.status}</span>
                              </li>
                            ))}
                            {onVehicle.length > 3 && <li className="pol-ex-more">+{onVehicle.length - 3} more</li>}
                          </ul>
                        )}
                      {stillActive.length > 0 && <p className="pol-warn" role="status">{vehicle.plate} is already covered until {fmtDay(stillActive[0].expiry ?? "")}. Check you&apos;re not insuring it twice.</p>}
                    </div>
                  )}
                  {fromQuote && (
                    <div className="pol-callout">
                      <Sparkles size={16} aria-hidden="true" />
                      <span><strong>Carried over from your quote</strong><small>{cover.label}{sumInsured ? ` · value ${money(Number(sumInsured))}` : ""}{addons.length ? ` · ${addons.length} add-on${addons.length === 1 ? "" : "s"}` : ""}{premium ? ` · premium ${money(Number(premium))}` : ""}. Change any of it in steps 3 and 4.</small></span>
                    </div>
                  )}
                </div>
                <aside className="pol-panel" aria-label="Vehicle">
                  <div className="pol-art">
                    {carPhoto && !photoFailed
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={carPhoto} alt={`${vehicle?.make} ${vehicle?.model}`} className="pol-photo" onError={() => setPhotoFailed(true)} />
                      : <CarArt />}
                    {logo && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={logo} alt="" className="pol-logo" />
                    )}
                  </div>
                  {vehicle ? (
                    <dl className="pol-facts">
                      <div><dt>Vehicle</dt><dd>{vehicle.make} {vehicle.model}{vehicle.year ? ` · ${vehicle.year}` : ""}</dd></div>
                      <div><dt>Plate</dt><dd className="g-mono">{vehicle.plate}</dd></div>
                      <div><dt>Owner</dt><dd>{customer?.name ?? "—"}</dd></div>
                      <div><dt>Phone</dt><dd>{customer?.phone ?? "—"}</dd></div>
                    </dl>
                  ) : (
                    <p className="pol-panel-text">Pick the vehicle being insured. Its owner is filled in for you.</p>
                  )}
                </aside>
              </div>
            )}

            {step === "policy" && (
              <div className="pol-layout">
                <div className="pol-step">
                  <div className="aw-head"><h2>Policy details</h2><p>As printed on the insurer&apos;s certificate.</p></div>
                  <div className="aw-grid">
                    <div className="g-form-group"><label className="g-label" htmlFor="pol-no">Policy number</label>
                      <input id="pol-no" className="g-input" value={policyNo} onChange={e => setPolicyNo(e.target.value)} placeholder="e.g. TZ/MOT/2025/001234" autoFocus /></div>
                    <div className="g-form-group"><label className="g-label" htmlFor="pol-insurer">Insurer</label>
                      <input id="pol-insurer" className="g-input" list="pol-insurer-list" value={insurer} onChange={e => setInsurer(e.target.value)} placeholder="Choose or type the insurer" />
                      <datalist id="pol-insurer-list">{TZ_INSURERS.map(n => <option key={n} value={n} />)}</datalist></div>
                    <div className="g-form-group"><label className="g-label" htmlFor="pol-start">Starts</label>
                      <input id="pol-start" className="g-input" type="date" value={startDate} onChange={e => pickStart(e.target.value)} /></div>
                    <div className="g-form-group"><label className="g-label" htmlFor="pol-end">Ends</label>
                      <input id="pol-end" className="g-input" type="date" value={expiryDate} min={startDate || undefined} onChange={e => setExpiryDate(e.target.value)} aria-invalid={datesBad} /></div>
                  </div>
                  <div className="pol-quick" role="group" aria-label="Policy length">
                    <span className="aw-pos">Length:</span>
                    {[["3 months", 3], ["6 months", 6], ["1 year", 12]].map(([l, m]) => (
                      <button key={l} type="button" className="g-btn g-btn-outline g-btn-sm" disabled={!startDate} onClick={() => {
                        const d = new Date(startDate); d.setMonth(d.getMonth() + Number(m)); d.setDate(d.getDate() - 1); setExpiryDate(d.toISOString().slice(0, 10))
                      }}>{l}</button>
                    ))}
                  </div>
                </div>
                <aside className="pol-panel" aria-label="Policy period">
                  <div className="pol-art"><CertificateArt /></div>
                  <div className="pol-period">
                    <div className="pol-period-head"><strong>{days != null && days > 0 ? `${days} days of cover` : "Set the dates"}</strong>{insurer && <small>{insurer}</small>}</div>
                    <div className="pol-bar" aria-hidden="true"><span style={{ width: `${elapsedPct}%` }} /></div>
                    <div className="pol-bar-ends"><span>{fmtDay(startDate)}</span><span>{fmtDay(expiryDate)}</span></div>
                    {renewalReminder && <p className="pol-panel-text">Renewal falls due on {fmtDay(expiryDate)}. It will show under &ldquo;Expiring soon&rdquo; from {renewalReminder}.</p>}
                  </div>
                </aside>
              </div>
            )}

            {step === "cover" && (
              <div className="pol-layout">
                <div className="pol-step">
                  <div className="aw-head"><h2>Cover &amp; premium</h2></div>
                  <div className="pol-covers" role="radiogroup" aria-label="Cover type">
                    {COVER_TYPES.map(c => (
                      <button key={c.value} type="button" role="radio" aria-checked={coverType === c.value} className={`aw-type pol-cover${coverType === c.value ? " is-on" : ""}`} onClick={() => { setCoverType(c.value); setError("") }}>
                        <span className="aw-type-ic is-sm">{c.icon}</span>
                        <span className="aw-type-name">{c.label}</span>
                        <span className="aw-type-meta">{c.desc}</span>
                        {coverType === c.value && <span className="aw-type-tick"><Check size={14} /></span>}
                      </button>
                    ))}
                  </div>
                  <div className="aw-grid pol-money">
                    <div className="g-form-group"><label className="g-label" htmlFor="pol-sum">Vehicle value / sum insured (TZS)</label>
                      <input id="pol-sum" className="g-input" inputMode="numeric" value={sumInsured ? Number(sumInsured).toLocaleString("en-GB") : ""} onChange={e => setSumInsured(digits(e.target.value))} placeholder="e.g. 15,000,000" /></div>
                    <div className="g-form-group"><label className="g-label" htmlFor="pol-prem">Annual premium (TZS)</label>
                      <input id="pol-prem" className="g-input" inputMode="numeric" value={premium ? Number(premium).toLocaleString("en-GB") : ""} onChange={e => { setPremium(digits(e.target.value)); setPremiumFromQuote(false) }}
                        placeholder={guide != null ? `Guide: ${guide.toLocaleString("en-GB")}` : "The insurer's figure"} /></div>
                  </div>
                  <div className="pol-premium">
                    <div><small>Premium a year</small><strong>{finalPremium != null ? money(finalPremium) : "—"}</strong></div>
                    <div><small>Where it came from</small><strong>{premium !== "" ? (premiumFromQuote ? "Your quote" : "Typed in") : guide != null ? "Rough guide" : "—"}</strong></div>
                    {guide != null && <div><small>Rough guide</small><strong>{money(guide)}</strong></div>}
                    {premium !== "" && guide != null && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setPremium(""); setPremiumFromQuote(false) }}>Use the guide</button>}
                  </div>
                  <p className="aw-note">The guide is an estimate. Enter the insurer&apos;s confirmed premium when you have it.</p>
                </div>
                <aside className="pol-panel" aria-label="What this cover pays for">
                  <div className="pol-art"><ShieldArt level={coverLevel} /></div>
                  <div className="pol-panel-title">What {cover.label.toLowerCase()} usually pays for</div>
                  <ul className="pol-covered">
                    {PROTECTIONS.map(p => {
                      const yes = p.in.includes(coverType)
                      return <li key={p.label} className={yes ? "is-yes" : ""}><span className="pol-mark" aria-hidden="true">{yes ? <Check size={12} /> : <X size={12} />}</span>{p.label}<span className="sr-only">{yes ? ": covered" : ": not covered"}</span></li>
                    })}
                  </ul>
                  <p className="pol-panel-text">Typical cover. The insurer&apos;s schedule is what counts.</p>
                </aside>
              </div>
            )}

            {step === "addons" && (
              <div className="pol-layout">
                <div className="pol-step">
                  <div className="aw-head"><h2>Add-ons &amp; extensions</h2><p>Tick everything the policy includes.</p></div>
                  <div className="pol-addons" role="group" aria-label="Add-ons">
                    {ADDONS.map(a => {
                      const on = addons.includes(a.id)
                      return (
                        <button key={a.id} type="button" role="checkbox" aria-checked={on} className={`pol-addon${on ? " is-on" : ""}`} onClick={() => setAddons(p => (on ? p.filter(x => x !== a.id) : [...p, a.id]))}>
                          <span className="pol-box" aria-hidden="true">{on && <Check size={12} />}</span>
                          <span className="pol-addon-text"><strong>{a.label}</strong><small>{a.desc}</small></span>
                        </button>
                      )
                    })}
                  </div>
                </div>
                <aside className="pol-panel" aria-label="Chosen add-ons">
                  <div className="pol-art"><AddonsArt /></div>
                  <div className="pol-panel-title">{addons.length ? `${addons.length} add-on${addons.length === 1 ? "" : "s"} on this policy` : "No add-ons yet"}</div>
                  {addons.length > 0 ? (
                    <div className="pol-chips">{addons.map(a => <span key={a} className="pol-chip">{ADDONS.find(x => x.id === a)?.label}</span>)}</div>
                  ) : <p className="pol-panel-text">Tick the extras the insurer included on the certificate.</p>}
                  <p className="pol-panel-text">{premium !== "" ? `The premium stays at ${money(Number(premium))}; add-ons only move the rough guide${guide != null ? ` (now ${money(guide)})` : ""}.` : guide != null ? `Rough guide with these add-ons: ${money(guide)}.` : ""}</p>
                </aside>
              </div>
            )}

            {step === "review" && (
              <div className="pol-layout">
                <div className="pol-step">
                  <div className="aw-head"><h2>Check and save</h2><p>Anything wrong? Click its step.</p></div>
                  <ul className="pol-checks">
                    {STEPS.slice(0, 4).map(s => (
                      <li key={s.id} className={stepOk[s.id] ? "" : "is-yes"}>
                        <span className="pol-mark" aria-hidden="true">{stepOk[s.id] ? <X size={12} /> : <Check size={12} />}</span>
                        <button type="button" className="pol-check-link" onClick={() => setStep(s.id)}>{s.label}</button>
                        <small>{stepOk[s.id] || (s.id === "who" ? (vehicle ? vehicle.plate : "No vehicle linked") : s.id === "policy" ? `${fmtDay(startDate)} – ${fmtDay(expiryDate)}` : s.id === "cover" ? cover.label : addons.length ? `${addons.length} chosen` : "None")}</small>
                      </li>
                    ))}
                  </ul>
                  <div className="g-form-group pol-notes-wrap"><label className="g-label" htmlFor="pol-notes">Notes (optional)</label>
                    <textarea id="pol-notes" className="g-textarea pol-notes" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Conditions, exclusions, excess, broker…" /></div>
                </div>
                <aside className="pol-panel pol-cert" aria-label="Policy preview">
                  <div className="pol-cert-head">
                    <span className="pol-cert-ic"><ShieldCheck size={22} /></span>
                    <span><small>Motor insurance policy</small><strong>{insurer || "Insurer"}</strong></span>
                  </div>
                  <div className="pol-cert-no g-mono">{policyNo || "—"}</div>
                  <dl className="pol-facts">
                    <div><dt>Insured</dt><dd>{customer?.name ?? "—"}</dd></div>
                    <div><dt>Vehicle</dt><dd>{vehicle ? `${vehicle.plate} · ${vehicle.make} ${vehicle.model}` : "—"}</dd></div>
                    <div><dt>Cover</dt><dd>{cover.label}</dd></div>
                    <div><dt>Period</dt><dd>{fmtDay(startDate)} – {fmtDay(expiryDate)}</dd></div>
                    <div><dt>Sum insured</dt><dd>{sumInsured ? money(Number(sumInsured)) : "—"}</dd></div>
                    <div><dt>Add-ons</dt><dd>{addons.length ? addons.map(a => ADDONS.find(x => x.id === a)?.label).join(", ") : "None"}</dd></div>
                  </dl>
                  <div className="pol-cert-total"><small>Annual premium</small><strong>{finalPremium != null ? money(finalPremium) : "—"}</strong></div>
                </aside>
              </div>
            )}
          </div>
          <footer className="aw-foot">
            {error ? <p className="aw-err" role="alert">{error}</p> : <span className="aw-pos">Step {idx + 1} of {STEPS.length}</span>}
            <div className="aw-foot-acts">
              {idx > 0 && <button type="button" className="g-btn g-btn-outline" onClick={() => { setError(""); setStep(STEPS[idx - 1].id) }} disabled={saving}><ArrowLeft size={15} /> Back</button>}
              {step !== "review"
                ? <button type="button" className="g-btn g-btn-primary" onClick={next}>Next <ArrowRight size={15} /></button>
                : <button type="button" className="g-btn g-btn-primary" onClick={() => void save()} disabled={saving}><Check size={15} /> {saving ? "Saving…" : "Save policy"}</button>}
            </div>
          </footer>
        </section>
      </main>
      <TiramisVerifyModal
        open={tiramisOpen}
        initialPlate={vehicle?.plate ?? ""}
        onClose={() => setTiramisOpen(false)}
        onApply={(d) => {
          if (d.insurer) setInsurer(d.insurer)
          if (d.coverNoteReference || d.policyNo) setPolicyNo(d.coverNoteReference ?? d.policyNo ?? "")
          if (d.startDate) setStartDate(d.startDate)
          if (d.expiryDate) setExpiryDate(d.expiryDate)
          if (d.premiumPaid != null) setPremium(String(Math.round(d.premiumPaid)))
          if (d.coverType) {
            const low = d.coverType.toLowerCase()
            if (low.includes("comprehensive")) setCoverType("comprehensive")
            else if (low.includes("fire")) setCoverType("tpft")
            else if (low.includes("tpo") || low.includes("third party")) setCoverType("tpo")
          }
        }}
      />
    </>
  )
}

export default function NewPolicyPage() {
  return (
    <Suspense fallback={<main className="g-main" />}>
      <NewPolicyForm />
    </Suspense>
  )
}
