"use client"

import { useState, useRef, useEffect, useMemo } from "react"
import Link from "next/link"
import { createPortal } from "react-dom"
import {
  X, ClipboardList, Plus, AlignLeft, User,
  ExternalLink, Clock, ChevronRight, ChevronLeft,
} from "lucide-react"
import { CAR_LOGO_MAP } from "@/lib/car-images"
import { PageBanner } from "@/components/layout/header"
import { JobCardActions } from "./job-card-list-actions"
import { IndustryTag } from "@/components/industry/industry-select"
import { UnitIcon } from "@/components/industry/unit-art"
import { useIndustry } from "@/lib/industry-context"
import { formatMeter, isRoadVehicle, unitMeter, unitWords } from "@/lib/units"
import "./job-table.css"

export type JobItem = {
  id: string; number: string; status: string; priority: string
  description: string | null; mileageIn: number | null
  checkinAt: string | null; createdAt: string | null
  vehicleId?: string | null; plate: string | null; make: string | null; model: string | null
  customerId?: string | null; customerName: string | null; customerPhone: string | null
  assignedToId?: string | null; mechanicName: string | null
  invoiceId?: string | null
  nextServiceDate?: string | null; nextServiceKm?: number | null
  industry: string; meterType: string | null
}

const STAGES = [
  { id: "pending",        label: "Intake"         },
  { id: "in_progress",    label: "In Progress"    },
  { id: "awaiting_parts", label: "Awaiting Parts" },
  { id: "ready",          label: "Ready"          },
  { id: "completed",      label: "Completed"      },
] as const

const STATUS_BADGE: Record<string, string> = {
  pending: "g-badge-yellow",
  in_progress: "g-badge-blue",
  completed: "g-badge-green",
  invoiced: "g-badge-gray",
  cancelled: "g-badge-red",
  awaiting_parts: "g-badge-orange",
  ready: "g-badge-green",
}

const PRIORITY_BADGE: Record<string, string> = {
  low: "g-badge-gray",
  normal: "g-badge-blue",
  high: "g-badge-orange",
  urgent: "g-badge-red",
}

function fmtDate(d: string | null) {
  if (!d) return "—"
  return new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
}

/** "in 12 days" / "today" / "3 days late" for a yyyy-mm-dd next-service date. */
function dueIn(d: string): { text: string; late: boolean } {
  const due = new Date(`${d}T00:00:00`)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const days = Math.round((due.getTime() - today.getTime()) / 86400000)
  if (days === 0) return { text: "today", late: false }
  if (days < 0) return { text: `${-days} day${days === -1 ? "" : "s"} late`, late: true }
  return { text: `in ${days} day${days === 1 ? "" : "s"}`, late: false }
}

function elapsed(d: string | null) {
  if (!d) return ""
  const mins = Math.floor((Date.now() - new Date(d).getTime()) / 60000)
  if (mins < 60)   return `${mins}m ago`
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`
  return `${Math.floor(mins / 1440)}d ago`
}

function initials(name: string | null) {
  if (!name) return "?"
  return name.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase()
}

async function patchStatus(id: string, status: string) {
  await fetch(`/api/jobcards/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  })
}

function CardModal({ job, onClose, onStatusChange }: {
  job: JobItem
  onClose: () => void
  onStatusChange: (id: string, status: string) => void
}) {
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  async function handleStatus(colId: string) {
    if (job.status === colId) return
    setBusy(true)
    await patchStatus(job.id, colId)
    onStatusChange(job.id, colId)
    setBusy(false)
  }

  const vehicleTitle = [job.make, job.model].filter(Boolean).join(" ") || "Job Card"
  const currentStage = STAGES.find(c => c.id === job.status)

  const overlay = (
    <div className="kb-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="kb-modal" role="dialog" aria-modal="true">
        <div className="kb-modal-head">
          <div className="kb-modal-head-left">
            <span className="kb-modal-col-badge">
              <span className="kb-col-dot" data-col={job.status} />
              {currentStage?.label ?? job.status.replace(/_/g, " ")}
            </span>
            <span className="kb-modal-sep">·</span>
            <span className="kb-modal-num">#{job.number}</span>
          </div>
          <button type="button" className="kb-modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <div className="kb-modal-title-row">
          <h2 className="kb-modal-title">
            {job.vehicleId ? (
              <Link href={`/dashboard/vehicles/${job.vehicleId}`} style={{ color: "inherit", textDecoration: "none" }}>
                {vehicleTitle}
                {job.plate && <span className="kb-modal-plate"> — {job.plate}</span>}
              </Link>
            ) : (
              <>
                {vehicleTitle}
                {job.plate && <span className="kb-modal-plate"> — {job.plate}</span>}
              </>
            )}
          </h2>
          <div className="kb-modal-chips">
            <span className="kb-priority" data-p={job.priority}>{job.priority}</span>
            {job.createdAt && <span className="kb-modal-chip-time"><Clock size={11} /> {elapsed(job.createdAt)}</span>}
          </div>
        </div>

        <div className="kb-modal-body">
          <div className="kb-modal-main">
            {job.customerName && (
              <div className="kb-modal-section">
                <div className="kb-modal-sec-label"><User size={12} /> Customer</div>
                <div className="kb-modal-member">
                  <div className="kb-mechanic-av">{initials(job.customerName)}</div>
                  <div>
                    {job.customerId ? (
                      <Link href={`/dashboard/customers/${job.customerId}`} style={{ fontWeight: 600, color: "inherit" }}>
                        {job.customerName}
                      </Link>
                    ) : (
                      <strong>{job.customerName}</strong>
                    )}
                    {job.customerPhone && (
                      <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>
                        <a href={`tel:${job.customerPhone}`} style={{ color: "inherit" }}>{job.customerPhone}</a>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
            {job.mechanicName && (
              <div className="kb-modal-section">
                <div className="kb-modal-sec-label"><User size={12} /> Assigned Mechanic</div>
                <div className="kb-modal-member">
                  <div className="kb-mechanic-av">{initials(job.mechanicName)}</div>
                  <Link href="/dashboard/team" style={{ color: "inherit", fontWeight: 500 }}>{job.mechanicName}</Link>
                </div>
              </div>
            )}
            <div className="kb-modal-section">
              <div className="kb-modal-sec-label"><AlignLeft size={12} /> Description / Notes</div>
              {job.description
                ? <p className="kb-modal-desc">{job.description}</p>
                : <p className="kb-modal-desc-ph">No description added.</p>}
            </div>
          </div>

          <aside className="kb-modal-side">
            <div className="kb-modal-side-card">
              <div className="kb-modal-side-label">Update stage</div>
              <div className="kb-status-btns-v">
                {STAGES.map(c => (
                  <button key={c.id} type="button"
                    className={`kb-status-btn${job.status === c.id ? " active" : ""}`}
                    data-col={c.id} onClick={() => handleStatus(c.id)} disabled={busy}>
                    <span className="kb-col-dot" data-col={c.id} />
                    {c.label}
                    {job.status === c.id && <ChevronRight size={12} className="kb-modal-active-arrow" />}
                  </button>
                ))}
              </div>
            </div>

            <div className="kb-modal-side-card">
              <div className="kb-modal-side-label"><UnitIcon industry={job.industry} size={11} /> {unitWords(job.industry).One}</div>
              <dl className="kb-modal-dl">
                {job.plate && (
                  <>
                    <dt>{unitWords(job.industry).id}</dt>
                    <dd>{job.vehicleId ? <Link href={`/dashboard/vehicles/${job.vehicleId}`}>{job.plate}</Link> : job.plate}</dd>
                  </>
                )}
                {job.model && <><dt>Model</dt><dd>{job.make} {job.model}</dd></>}
                {job.mileageIn != null && <><dt>{unitMeter(job.industry, job.meterType).label}</dt><dd>{formatMeter(job.mileageIn, job.industry, job.meterType)}</dd></>}
              </dl>
            </div>

            <div className="kb-modal-side-card">
              <div className="kb-modal-side-label">Actions</div>
              <div style={{ display: "grid", gap: 6 }}>
                <Link href={`/dashboard/jobcards/${job.id}`} className="kb-modal-open-btn">
                  <ExternalLink size={13} /> Open Full Job Card
                </Link>
                {job.invoiceId && (
                  <Link href={`/dashboard/invoices/${job.invoiceId}`} className="kb-modal-open-btn">
                    <ExternalLink size={13} /> Open Linked Invoice
                  </Link>
                )}
              </div>
            </div>
          </aside>
        </div>

        <div className="kb-modal-foot">
          <Link href={`/dashboard/jobcards/${job.id}`} className="g-btn g-btn-primary g-btn-sm">
            <ClipboardList size={13} /> Open Full Card
          </Link>
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )

  if (typeof document === "undefined") return null
  return createPortal(overlay, document.body)
}

export function JobCardsClient({ jobs: initialJobs }: { jobs: JobItem[] }) {
  const { words } = useIndustry()
  const [jobs, setJobs] = useState<JobItem[]>(initialJobs)
  const [search, setSearch] = useState("")
  const [filterPriority, setFilterPriority] = useState("")
  const [filterStatus, setFilterStatus] = useState("")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(8)
  const [modalJob, setModalJob] = useState<JobItem | null>(null)
  const tableAreaRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = tableAreaRef.current
    if (!el) return
    const compute = () => {
      const h = el.clientHeight
      if (!h) return
      // 44px table header + 8px top padding on .jc-table-area
      const headerH = 52
      const rowH = 60
      const fit = Math.max(3, Math.floor((h - headerH) / rowH))
      setPageSize(fit)
    }
    compute()
    const ro = new ResizeObserver(compute)
    ro.observe(el)
    window.addEventListener("resize", compute)
    return () => { ro.disconnect(); window.removeEventListener("resize", compute) }
  }, [])

  // Sync live filter query from the popup search modal
  useEffect(() => {
    function onFilter(e: Event) {
      setSearch(String((e as CustomEvent).detail ?? ""))
      setPage(1)
    }
    window.addEventListener("gulax:filter-query", onFilter)
    return () => window.removeEventListener("gulax:filter-query", onFilter)
  }, [])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return jobs.filter(j => {
      if (q) {
        const hit =
          j.plate?.toLowerCase().includes(q) ||
          j.make?.toLowerCase().includes(q) ||
          j.model?.toLowerCase().includes(q) ||
          j.customerName?.toLowerCase().includes(q) ||
          j.number.toLowerCase().includes(q) ||
          j.description?.toLowerCase().includes(q)
        if (!hit) return false
      }
      if (filterPriority && j.priority !== filterPriority) return false
      if (filterStatus) {
        if (filterStatus === "done_group") {
          if (!["ready", "completed", "invoiced"].includes(j.status)) return false
        } else if (j.status !== filterStatus) {
          return false
        }
      }
      return true
    })
  }, [jobs, search, filterPriority, filterStatus])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const startIdx = (safePage - 1) * pageSize
  const pageItems = filtered.slice(startIdx, startIdx + pageSize)

  function clearFilters() {
    setSearch("")
    setFilterPriority("")
    setFilterStatus("")
    setPage(1)
  }

  function handleStatusChange(id: string, status: string) {
    setJobs(prev => prev.map(j => j.id === id ? { ...j, status } : j))
    setModalJob(prev => prev?.id === id ? { ...prev, status } : prev)
  }

  const counts = useMemo(() => ({
    all: jobs.length,
    pending: jobs.filter(j => j.status === "pending").length,
    in_progress: jobs.filter(j => j.status === "in_progress").length,
    awaiting_parts: jobs.filter(j => j.status === "awaiting_parts").length,
    done_group: jobs.filter(j => ["ready", "completed", "invoiced"].includes(j.status)).length,
  }), [jobs])

  const pageNumbers = useMemo(() => {
    const maxBtns = 5
    if (totalPages <= maxBtns) return Array.from({ length: totalPages }, (_, i) => i + 1)
    let start = Math.max(1, safePage - 2)
    const end = Math.min(totalPages, start + maxBtns - 1)
    start = Math.max(1, end - maxBtns + 1)
    return Array.from({ length: end - start + 1 }, (_, i) => start + i)
  }, [safePage, totalPages])

  return (
    <div className="jc-viewport-shell">
      <PageBanner
        title="Job Cards"
        crumb="Job Cards"
        badge={`${counts.all} Total`}
        actions={
          <Link href="/dashboard/jobcards/new" className="g-btn g-btn-primary jc-new-btn">
            <Plus size={16} /> New Job Card
          </Link>
        }
      />

      <div className="jc-kpi-strip" role="group" aria-label="Filter by stage">
        {[
          { key: "",               label: "All Job Cards",  val: counts.all },
          { key: "pending",        label: "Intake",         val: counts.pending },
          { key: "in_progress",    label: "In Progress",    val: counts.in_progress },
          { key: "awaiting_parts", label: "Awaiting Parts", val: counts.awaiting_parts },
          { key: "done_group",     label: "Ready & Done",   val: counts.done_group },
        ].map(k => {
          const active = filterStatus === k.key
          return (
            <button
              key={k.key || "all"}
              type="button"
              className={`jc-kpi-pill${active ? " is-active" : ""}`}
              onClick={() => { setFilterStatus(active && k.key !== "" ? "" : k.key); setPage(1) }}
            >
              <span className="jc-kpi-val">{k.val}</span>
              <span className="jc-kpi-label">{k.label}</span>
            </button>
          )
        })}
      </div>

      <div className="g-card jc-list-card">
        <div ref={tableAreaRef} className="jc-table-area">
          {pageItems.length === 0 ? (
            <div className="g-empty" style={{ height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center" }}>
              <ClipboardList size={38} className="g-empty-icon" />
              <div className="g-empty-title">No job cards match</div>
              <div className="g-empty-desc">Adjust your search or stage filter</div>
              {(search || filterPriority || filterStatus) && (
                <button type="button" onClick={clearFilters} className="g-btn g-btn-outline g-btn-sm" style={{ marginTop: 10 }}>
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <table className="jc-list-table">
              <colgroup>
                <col style={{ width: "11%" }} />
                <col style={{ width: "19%" }} />
                <col style={{ width: "15%" }} />
                <col style={{ width: "15%" }} />
                <col style={{ width: "8%" }} />
                <col style={{ width: "10%" }} />
                <col style={{ width: "9%" }} />
                <col style={{ width: "9%" }} />
                <col style={{ width: "4%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th>Job #</th>
                  <th>{words.One}</th>
                  <th>Customer</th>
                  <th>Work</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th>Check-in</th>
                  <th>Next service</th>
                  <th style={{ textAlign: "right" }}><span className="g-sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map(job => {
                  const logo = job.make ? CAR_LOGO_MAP[job.make] : null
                  return (
                    <tr key={job.id}>
                      <td>
                        <Link href={`/dashboard/jobcards/${job.id}`} className="jc-number-link">
                          {job.number}
                        </Link>
                        {job.invoiceId && (
                          <Link href={`/dashboard/invoices/${job.invoiceId}`} className="jc-mech-link" title="Open linked invoice">
                            Invoice
                          </Link>
                        )}
                      </td>
                      <td>
                        {job.vehicleId ? (
                          <Link href={`/dashboard/vehicles/${job.vehicleId}`} className="jc-vehicle-cell jc-entity-link" title={`Open ${job.plate ?? unitWords(job.industry).one}`}>
                            <div className="jc-vehicle-logo-wrap">
                              {logo
                                ? <img src={logo} alt={job.make ?? ""} className="jc-vehicle-logo" />
                                : <div className="jc-vehicle-logo-init">{isRoadVehicle(job.industry) ? (job.make ?? "?")[0] : <UnitIcon industry={job.industry} size={18} />}</div>}
                            </div>
                            <div className="jc-vehicle-text">
                              <span className="jc-plate">{job.plate ?? "—"}</span>
                              <span className="jc-makemodel">
                                {[job.make, job.model].filter(Boolean).join(" ") || "—"}
                                {job.mileageIn != null ? ` · ${formatMeter(job.mileageIn, job.industry, job.meterType)}` : ""}
                              </span>
                              <IndustryTag industry={job.industry} />
                            </div>
                          </Link>
                        ) : (
                          <div className="jc-vehicle-cell">
                            <div className="jc-vehicle-logo-wrap">
                              {logo
                                ? <img src={logo} alt={job.make ?? ""} className="jc-vehicle-logo" />
                                : <div className="jc-vehicle-logo-init">{isRoadVehicle(job.industry) ? (job.make ?? "?")[0] : <UnitIcon industry={job.industry} size={18} />}</div>}
                            </div>
                            <div className="jc-vehicle-text">
                              <span className="jc-plate">{job.plate ?? "—"}</span>
                              <span className="jc-makemodel">
                                {[job.make, job.model].filter(Boolean).join(" ") || "—"}
                                {job.mileageIn != null ? ` · ${formatMeter(job.mileageIn, job.industry, job.meterType)}` : ""}
                              </span>
                              <IndustryTag industry={job.industry} />
                            </div>
                          </div>
                        )}
                      </td>
                      <td>
                        {job.customerId && job.customerName ? (
                          <Link href={`/dashboard/customers/${job.customerId}`} className="jc-customer jc-entity-link" title={`View customer ${job.customerName}`}>
                            {job.customerName}
                          </Link>
                        ) : (
                          <div className="jc-customer" title={job.customerName ?? ""}>{job.customerName ?? "Walk-in"}</div>
                        )}
                        {job.mechanicName ? (
                          <Link href="/dashboard/team" className="jc-mech-sub jc-mech-link">Tech: {job.mechanicName}</Link>
                        ) : job.customerPhone && (
                          <a href={`tel:${job.customerPhone}`} className="jc-mech-sub jc-mech-link">{job.customerPhone}</a>
                        )}
                      </td>
                      <td className="jc-desc" title={job.description ?? ""}>
                        <Link href={`/dashboard/jobcards/${job.id}`} className="jc-entity-link jc-desc-link">
                          {job.description ?? "—"}
                        </Link>
                      </td>
                      <td>
                        <span className={`g-badge ${PRIORITY_BADGE[job.priority] ?? "g-badge-gray"}`}>{job.priority}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={`g-badge jc-status-trigger ${STATUS_BADGE[job.status] ?? "g-badge-gray"}`}
                          onClick={() => setModalJob(job)}
                          title="Click to change stage"
                        >
                          {job.status.replace(/_/g, " ")}
                        </button>
                      </td>
                      <td className="jc-date">{fmtDate(job.checkinAt || job.createdAt)}</td>
                      <td className="jc-date">
                        {job.nextServiceDate ? (() => {
                          const due = dueIn(job.nextServiceDate)
                          return (
                            <span className="jc-next">
                              <span className="jc-next-day">{fmtDate(job.nextServiceDate)}</span>
                              <span className={`jc-next-sub${due.late ? " is-late" : ""}`}>{due.text}{job.nextServiceKm != null ? ` · ${formatMeter(job.nextServiceKm, job.industry, job.meterType)}` : ""}</span>
                            </span>
                          )
                        })() : job.nextServiceKm != null ? (
                          <span className="jc-next"><span className="jc-next-day">{formatMeter(job.nextServiceKm, job.industry, job.meterType)}</span></span>
                        ) : (
                          <Link href={`/dashboard/jobcards/${job.id}/edit`} className="jc-next-set">Set date</Link>
                        )}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <JobCardActions jobId={job.id} jobNumber={job.number} status={job.status} onCancelled={id => handleStatusChange(id, "cancelled")} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="jc-pagination">
          <div className="jc-pag-info">
            {filtered.length === 0
              ? "Showing 0 job cards"
              : `Showing ${startIdx + 1}–${Math.min(startIdx + pageSize, filtered.length)} of ${filtered.length} job cards`}
            {search && (
              <button type="button" className="jc-active-q-chip" onClick={() => setSearch("")} title="Clear search filter">
                &ldquo;{search}&rdquo; <X size={11} />
              </button>
            )}
          </div>
          <div className="jc-pag-controls" role="navigation" aria-label="Job cards pagination">
            <button
              type="button"
              className="jc-pag-btn"
              disabled={safePage <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
            >
              <ChevronLeft size={14} /> Prev
            </button>
            {pageNumbers.map(n => (
              <button
                key={n}
                type="button"
                className={`jc-pag-num${n === safePage ? " is-active" : ""}`}
                onClick={() => setPage(n)}
                aria-current={n === safePage ? "page" : undefined}
              >
                {n}
              </button>
            ))}
            <button
              type="button"
              className="jc-pag-btn"
              disabled={safePage >= totalPages}
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {modalJob && (
        <CardModal job={modalJob} onClose={() => setModalJob(null)} onStatusChange={handleStatusChange} />
      )}
    </div>
  )
}
