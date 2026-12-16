"use client"

import type React from "react"
import { Suspense, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, ChevronLeft, ChevronRight, ClipboardList, Lock, Save, Search } from "lucide-react"
import { PageBanner } from "@/components/layout/header"
import { useCurrency } from "@/lib/currency-context"
import { formatCurrency } from "@/lib/utils"
import { IndustryTag } from "@/components/industry/industry-select"
import { UnitIcon } from "@/components/industry/unit-art"
import { useIndustry } from "@/lib/industry-context"
import { LineEditor, newLine, toLineInput, type DraftLine } from "../_line-editor"
import "./estimate-new.css"

type VehicleHit = {
  id: string
  plate: string
  make: string
  model: string
  year: number | null
  customerId: string | null
  customerName: string | null
  industry?: string
  /** Null for registered equipment that has had no job yet; `id` is then its equipment id. */
  recordId?: string | null
  assetId?: string | null
  assetName?: string | null
  site?: string | null
  href?: string
}

type JobCardContext = {
  id: string
  number: string
  stage?: string
  description: string | null
  vehicle: { id: string; plate: string; make: string; model: string; year: number | null } | null
  customer: { id: string; name: string; phone: string | null } | null
}

type ServiceHit = { id: string; name: string; default_price: number; line_type: DraftLine["line_type"] | "other" }

const VEHICLE_PAGE_SIZE = 5

export default function NewEstimatePage() {
  return (
    <Suspense fallback={<div className="g-card" style={{ padding: 48, textAlign: "center", color: "var(--g-text-muted)" }}>Loading estimate builder…</div>}>
      <NewEstimate />
    </Suspense>
  )
}

function NewEstimate() {
  const router = useRouter()
  const sp = useSearchParams()
  const { currency } = useCurrency()
  const { active: industry, words } = useIndustry()

  const preVehicleId = sp.get("vehicleId") ?? sp.get("assetId") ?? ""
  const jobCardId = sp.get("jobCardId") ?? undefined
  const productId = sp.get("productId")
  const serviceId = sp.get("serviceId")
  const fromCalculator = sp.get("from") === "calculator"
  const isSupplementary = Boolean(jobCardId)

  const [vehicles, setVehicles] = useState<VehicleHit[]>([])
  const [jobCard, setJobCard] = useState<JobCardContext | null>(null)
  const [q, setQ] = useState("")
  const [vehPage, setVehPage] = useState(0)
  const [changingVehicle, setChangingVehicle] = useState(!preVehicleId && !jobCardId)
  const [vehicleId, setVehicleId] = useState(preVehicleId)
  const [lines, setLines] = useState<DraftLine[]>(() => [newLine("labour")])
  const [notes, setNotes] = useState("")
  const [validUntil, setValidUntil] = useState(() =>
    new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [requestKey] = useState(() =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : "",
  )

  useEffect(() => {
    if (typeof document === "undefined") return
    const base = isSupplementary ? "Supplementary estimate" : "New estimate"
    document.title = jobCard?.number ? `${base} · ${jobCard.number} | Gulax` : `${base} | Gulax`
  }, [isSupplementary, jobCard?.number])

  useEffect(() => {
    fetch("/api/vehicles?equipment=1")
      .then(r => (r.ok ? r.json() : []))
      .then((d: VehicleHit[]) => {
        if (Array.isArray(d)) setVehicles(d)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!jobCardId) return
    let active = true
    fetch(`/api/jobcards/${jobCardId}`)
      .then(r => (r.ok ? r.json() : null))
      .then((data: {
        job?: { id: string; number: string; stage?: string; description?: string | null; vehicleId?: string }
        vehicle?: { id: string; plate: string; make: string; model: string; year: number | null } | null
        customer?: { id: string; name: string; phone: string | null } | null
      } | null) => {
        if (!active || !data?.job) return
        setJobCard({
          id: data.job.id,
          number: data.job.number,
          stage: data.job.stage,
          description: data.job.description ?? null,
          vehicle: data.vehicle ?? null,
          customer: data.customer ?? null,
        })
        if (!preVehicleId && data.vehicle?.id) {
          setVehicleId(data.vehicle.id)
          setChangingVehicle(false)
        }
      })
      .catch(() => {})
    return () => { active = false }
  }, [jobCardId, preVehicleId])

  useEffect(() => {
    if (!fromCalculator) return
    const raw = sessionStorage.getItem("gulax-calc-lines")
    if (!raw) return
    sessionStorage.removeItem("gulax-calc-lines")
    Promise.resolve().then(() => {
      try {
        const parsed = JSON.parse(raw) as DraftLine[]
        if (Array.isArray(parsed) && parsed.length) setLines(parsed)
      } catch {
        /* ignore corrupted draft */
      }
    })
  }, [fromCalculator])

  useEffect(() => {
    if (!productId) return
    fetch(`/api/parts/${productId}`)
      .then(r => (r.ok ? r.json() : null))
      .then((p: { id: string; name: string; sellPrice: number; sku: string | null } | null) => {
        if (p) {
          setLines([{
            key: crypto.randomUUID(),
            line_type: "part",
            description: p.name,
            quantity: 1,
            unit_price: p.sellPrice,
            product_id: p.id,
            part_number: p.sku ?? undefined,
            catalogue_price: p.sellPrice,
          }])
        }
      })
      .catch(() => {})
  }, [productId])

  useEffect(() => {
    if (!serviceId) return
    fetch("/api/gulax-v2/services?active_only=true")
      .then(r => (r.ok ? r.json() : { services: [] }))
      .then((d: { services?: ServiceHit[] }) => {
        const svc = (d.services ?? []).find(x => x.id === serviceId)
        if (!svc) return
        setLines([{
          key: crypto.randomUUID(),
          line_type: svc.line_type === "other" ? "misc" : svc.line_type,
          description: svc.name,
          quantity: 1,
          unit_price: svc.default_price,
          catalogue_price: svc.default_price,
        }])
      })
      .catch(() => {})
  }, [serviceId])

  const selectedVehicleFromList = vehicles.find(v => v.id === vehicleId) ?? null
  const activeVehicle = useMemo(() => {
    if (selectedVehicleFromList) return selectedVehicleFromList
    if (jobCard?.vehicle && (!vehicleId || jobCard.vehicle.id === vehicleId)) {
      return {
        id: jobCard.vehicle.id,
        plate: jobCard.vehicle.plate,
        make: jobCard.vehicle.make,
        model: jobCard.vehicle.model,
        year: jobCard.vehicle.year,
        customerId: jobCard.customer?.id ?? null,
        customerName: jobCard.customer?.name ?? null,
      }
    }
    return null
  }, [selectedVehicleFromList, jobCard, vehicleId])

  const customerName = jobCard?.customer?.name ?? activeVehicle?.customerName ?? null
  const customerId = jobCard?.customer?.id ?? activeVehicle?.customerId ?? null
  const customerPhone = jobCard?.customer?.phone ?? null

  const filteredVehicles = useMemo(() => {
    const s = q.trim().toLowerCase()
    const list = industry ? vehicles.filter(v => v.industry === industry) : vehicles
    if (!s) return list
    return list.filter(v =>
      `${v.plate} ${v.make} ${v.model} ${v.assetName ?? ""} ${v.site ?? ""} ${v.customerName ?? ""}`.toLowerCase().includes(s),
    )
  }, [vehicles, q, industry])

  const pageCount = Math.max(1, Math.ceil(filteredVehicles.length / VEHICLE_PAGE_SIZE))
  const safePage = Math.min(vehPage, pageCount - 1)
  const pagedVehicles = filteredVehicles.slice(
    safePage * VEHICLE_PAGE_SIZE,
    (safePage + 1) * VEHICLE_PAGE_SIZE,
  )

  const filledLines = lines.filter(l => l.description.trim())
  const draftSubtotal = filledLines.reduce(
    (sum, l) => sum + (Number(l.unit_price) || 0) * (Number(l.quantity) || 0),
    0,
  )

  const backHref = jobCardId ? `/dashboard/jobcards/${jobCardId}` : "/dashboard/estimates"
  const backLabel = jobCard?.number ? `Back to ${jobCard.number}` : jobCardId ? "Back to job card" : "Back to estimates"

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!vehicleId) { setError(`Choose the ${words.one} first`); return }
    const filled = lines.filter(l => l.description.trim())
    if (!filled.length) { setError("Add at least one work or part line"); return }
    if (filled.some(l => l.unit_price === "")) { setError("Every line needs a price"); return }

    setSaving(true)
    setError("")
    const res = await fetch("/api/estimates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(selectedVehicleFromList && selectedVehicleFromList.recordId === null ? { asset_id: vehicleId } : { vehicle_id: vehicleId }),
        parent_job_card_id: jobCardId,
        notes: notes.trim() || undefined,
        valid_until: validUntil || undefined,
        lines: filled.map(toLineInput),
        request_key: requestKey || undefined,
      }),
    })
    setSaving(false)
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      setError(data.error ?? "Could not save estimate")
      return
    }
    router.push(`/dashboard/estimates/${data.id}`)
  }

  return (
    <main className="kb-page">
      <div className="jc-viewport-shell estnew-viewport">
        <PageBanner
          title={isSupplementary ? "Supplementary estimate" : "New estimate"}
          crumb={isSupplementary ? "Supplementary estimate" : "New estimate"}
          badge={jobCard?.number ? `On ${jobCard.number}` : undefined}
          actions={
            <Link href={backHref} className="g-btn g-btn-outline">
              <ArrowLeft size={14} /> {backLabel}
            </Link>
          }
        />

        <form className="estnew-form" onSubmit={submit}>
          {/* Top 4-Cell Context Strip */}
          <section className="g-card estnew-summary-card" aria-label="Estimate context summary">
            <div className="estnew-summary-grid">
              <div className="estnew-stat-cell">
                <span className="estnew-stat-label">{words.One}</span>
                <span className="estnew-stat-val">
                  {activeVehicle ? (
                    <Link href={("href" in activeVehicle && activeVehicle.href) || `/dashboard/vehicles/${activeVehicle.id}`} className="estnew-link">
                      {activeVehicle.plate} · {activeVehicle.make} {activeVehicle.model}
                    </Link>
                  ) : "Not selected"}
                </span>
                <span className="estnew-stat-sub">
                  {activeVehicle?.year ? `${activeVehicle.year} model` : activeVehicle ? "On the register" : "Choose one on the right"}
                </span>
              </div>

              <div className="estnew-stat-cell">
                <span className="estnew-stat-label">Customer</span>
                <span className="estnew-stat-val">
                  {customerId && customerName ? (
                    <Link href={`/dashboard/customers/${customerId}`} className="estnew-link">
                      {customerName}
                    </Link>
                  ) : (customerName ?? "No owner linked")}
                </span>
                <span className="estnew-stat-sub">
                  {customerPhone ? (
                    <a href={`tel:${customerPhone}`} className="estnew-link">{customerPhone}</a>
                  ) : activeVehicle ? (
                    customerName ? "Registered owner" : "Link owner on save"
                  ) : "Shown once it is chosen"}
                </span>
              </div>

              <div className="estnew-stat-cell">
                <span className="estnew-stat-label">Origin</span>
                <span className="estnew-stat-val">
                  {jobCardId ? (
                    <Link href={`/dashboard/jobcards/${jobCardId}`} className="estnew-link">
                      {jobCard?.number ?? "Parent job card"}
                    </Link>
                  ) : "Standalone quote"}
                </span>
                <span className="estnew-stat-sub">
                  {jobCard?.description ? jobCard.description : jobCardId ? "Mid-job extra work" : "Opens a job when approved"}
                </span>
              </div>

              <div className="estnew-stat-cell">
                <span className="estnew-stat-label">Draft subtotal</span>
                <span className="estnew-stat-val is-brand">{formatCurrency(draftSubtotal, currency)}</span>
                <span className="estnew-stat-sub">
                  {filledLines.length} priced item{filledLines.length === 1 ? "" : "s"} · VAT calculated on save
                </span>
              </div>
            </div>
          </section>

          {/* Main Full-Width Split: Wide Work & Parts (Left) + Context & Notes (Right) */}
          <div className="estnew-grid">
            <section className="g-card estnew-work-card" aria-labelledby="estnew-work-h">
              <div className="estnew-card-bar">
                <h2 id="estnew-work-h" className="estnew-card-title">Work and parts</h2>
                <span className="estnew-card-hint">Search priced services, catalogue parts, or add manual rows</span>
              </div>
              <div className="estnew-work-body">
                <LineEditor lines={lines} onChange={setLines} taxPct={null} />
              </div>
            </section>

            <section className="g-card estnew-side-card" aria-labelledby="estnew-side-h">
              <div className="estnew-card-bar">
                <h2 id="estnew-side-h" className="estnew-card-title">
                  {isSupplementary ? "Job Card & Terms" : `${words.One} & terms`}
                </h2>
                <span className="estnew-card-hint">Approval &amp; validity</span>
              </div>

              <div className="estnew-side-body">
                {/* Vehicle / Linked Job Card Cardlet */}
                {activeVehicle && !changingVehicle ? (
                  <div className="estnew-context-tile">
                    <div className="estnew-tile-head">
                      <span className="estnew-plate-pill">
                        <UnitIcon industry={"industry" in activeVehicle ? activeVehicle.industry : null} size={13} />
                        {activeVehicle.plate}
                      </span>
                      {isSupplementary ? (
                        <span className="estnew-stat-sub" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 700 }}>
                          <Lock size={12} aria-hidden="true" /> Locked to job
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="g-btn g-btn-ghost g-btn-sm"
                          onClick={() => setChangingVehicle(true)}
                        >
                          Change
                        </button>
                      )}
                    </div>
                    <div className="estnew-tile-title">
                      {activeVehicle.make} {activeVehicle.model}{activeVehicle.year ? ` (${activeVehicle.year})` : ""}
                    </div>
                    <div className="estnew-tile-meta">
                      <span>{customerName ?? "No linked customer"}</span>
                      {jobCard?.number && (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <ClipboardList size={12} aria-hidden="true" /> {jobCard.number}
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="estnew-veh-picker">
                    <div className="estnew-tile-head">
                      <label htmlFor="estnew-veh-search" className="estnew-label">Choose the {words.one}</label>
                      {activeVehicle && !isSupplementary && (
                        <button
                          type="button"
                          className="g-btn g-btn-ghost g-btn-sm"
                          onClick={() => setChangingVehicle(false)}
                        >
                          Keep {activeVehicle.plate}
                        </button>
                      )}
                    </div>
                    <div className="le-search">
                      <Search size={14} className="le-ic" aria-hidden="true" />
                      <input
                        id="estnew-veh-search"
                        className="g-input"
                        style={{ paddingLeft: 36 }}
                        placeholder={words.search}
                        value={q}
                        onChange={e => { setQ(e.target.value); setVehPage(0) }}
                      />
                    </div>
                    <div className="estnew-veh-list" role="radiogroup" aria-label={words.Many}>
                      {pagedVehicles.map(v => (
                        <button
                          key={v.id}
                          type="button"
                          className="estnew-veh-btn"
                          aria-pressed={v.id === vehicleId}
                          onClick={() => { setVehicleId(v.id); setChangingVehicle(false) }}
                        >
                          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            <strong>{v.plate}</strong> · {[v.make, v.model].filter(Boolean).join(" ") || v.assetName}
                          </span>
                          <IndustryTag industry={v.industry} />
                          <span className="estnew-stat-sub">{v.customerName ?? "No owner"}</span>
                        </button>
                      ))}
                      {pagedVehicles.length === 0 && (
                        <p className="estnew-stat-sub" style={{ margin: "4px 0" }}>
                          No {words.many} match.
                        </p>
                      )}
                    </div>
                    {pageCount > 1 && (
                      <div className="estnew-veh-pager">
                        <span>Page {safePage + 1} of {pageCount}</span>
                        <div style={{ display: "inline-flex", gap: 6 }}>
                          <button
                            type="button"
                            className="g-btn g-btn-outline g-btn-sm"
                            aria-label="Previous page"
                            disabled={safePage === 0}
                            onClick={() => setVehPage(p => Math.max(0, p - 1))}
                          >
                            <ChevronLeft size={14} />
                          </button>
                          <button
                            type="button"
                            className="g-btn g-btn-outline g-btn-sm"
                            aria-label="Next page"
                            disabled={safePage >= pageCount - 1}
                            onClick={() => setVehPage(p => Math.min(pageCount - 1, p + 1))}
                          >
                            <ChevronRight size={14} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {activeVehicle && !customerId && (
                  <div className="estnew-warn-box">
                    No customer on file for it: add the owner on its profile before sending for approval.
                  </div>
                )}

                <div className="estnew-field">
                  <label className="estnew-label" htmlFor="est-valid-until">Valid until</label>
                  <input
                    id="est-valid-until"
                    type="date"
                    className="g-input"
                    value={validUntil}
                    onChange={e => setValidUntil(e.target.value)}
                  />
                </div>

                <div className="estnew-field is-grow">
                  <label className="estnew-label" htmlFor="est-notes">Notes for the customer</label>
                  <textarea
                    id="est-notes"
                    className="g-textarea"
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    placeholder={
                      isSupplementary
                        ? "Explain the additional finding discovered during inspection or repair…"
                        : "What was inspected, what's urgent vs advisory, turnaround notes…"
                    }
                  />
                </div>

                {error && (
                  <div className="estnew-err-box" role="alert">
                    {error}
                  </div>
                )}
              </div>

              <div className="estnew-side-foot">
                <Link href={backHref} className="g-btn g-btn-ghost">
                  Cancel
                </Link>
                <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
                  <Save size={15} /> {saving ? "Saving…" : "Save draft"}
                </button>
              </div>
            </section>
          </div>
        </form>
      </div>
    </main>
  )
}
