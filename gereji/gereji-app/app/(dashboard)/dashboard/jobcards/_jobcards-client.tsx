"use client"

import { useState, useRef, useEffect } from "react"
import { useRouter } from "next/navigation"
import { createPortal } from "react-dom"
import Link from "next/link"
import {
  X, ClipboardList, Search, ArrowLeftRight,
  Gauge, LayoutGrid, List, Plus, AlignLeft, MessageSquare,
  Car, User, ExternalLink, Clock, ChevronRight,
} from "lucide-react"
import { CAR_LOGO_MAP } from "@/lib/car-images"
import { JobCardActions } from "./job-card-list-actions"

export type JobItem = {
  id: string; number: string; status: string; priority: string
  description: string | null; mileageIn: number | null
  checkinAt: string | null; createdAt: string | null
  plate: string | null; make: string | null; model: string | null
  customerName: string | null; customerPhone: string | null
  mechanicName: string | null
}

/* ── Constants ─────────────────────────────────────────────────────────────── */
const COLUMNS = [
  { id: "pending",        label: "Intake"         },
  { id: "in_progress",    label: "In Progress"    },
  { id: "awaiting_parts", label: "Awaiting Parts" },
  { id: "ready",          label: "Ready"          },
  { id: "completed",      label: "Completed"      },
]

const PRIORITIES = ["low", "normal", "high", "urgent"] as const
type Priority = typeof PRIORITIES[number]

const STATUS_BADGE: Record<string, string> = {
  pending: "g-badge-yellow", in_progress: "g-badge-blue",
  completed: "g-badge-green", invoiced: "g-badge-gray",
  cancelled: "g-badge-red", awaiting_parts: "g-badge-orange", ready: "g-badge-green",
}
const PRIORITY_BADGE: Record<string, string> = {
  low: "g-badge-gray", normal: "g-badge-blue", high: "g-badge-orange", urgent: "g-badge-red",
}

/* ── Helpers ──────────────────────────────────────────────────────────────── */
function elapsed(d: string | null) {
  if (!d) return ""
  const mins = Math.floor((Date.now() - new Date(d).getTime()) / 60000)
  if (mins < 60)   return `${mins}m ago`
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`
  return `${Math.floor(mins / 1440)}d ago`
}

function fmtDate(d: string | null) {
  if (!d) return "—"
  return new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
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

/* ── Card modal ───────────────────────────────────────────────────────────── */
function CardModal({ job, onClose, onStatusChange }: {
  job: JobItem
  onClose: () => void
  onStatusChange: (id: string, status: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeRef.current() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  async function handleStatus(colId: string) {
    if (job.status === colId) return
    setBusy(true)
    await patchStatus(job.id, colId)
    onStatusChange(job.id, colId)
    setBusy(false)
  }

  const vehicleTitle = [job.make, job.model].filter(Boolean).join(" ") || "Job Card"
  const currentCol   = COLUMNS.find(c => c.id === job.status)

  const overlay = (
    <div className="kb-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="kb-modal" role="dialog" aria-modal="true">

        <div className="kb-modal-head">
          <div className="kb-modal-head-left">
            <span className="kb-modal-col-badge">
              <span className="kb-col-dot" data-col={job.status} />
              {currentCol?.label ?? job.status}
            </span>
            <span className="kb-modal-sep">·</span>
            <span className="kb-modal-num">#{job.number}</span>
          </div>
          <button type="button" className="kb-modal-close" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="kb-modal-title-row">
          <h2 className="kb-modal-title">
            {vehicleTitle}
            {job.plate && <span className="kb-modal-plate"> — {job.plate}</span>}
          </h2>
          <div className="kb-modal-chips">
            <span className="kb-priority" data-p={job.priority}>{job.priority}</span>
            {job.createdAt && (
              <span className="kb-modal-chip-time"><Clock size={11} /> {elapsed(job.createdAt)}</span>
            )}
          </div>
        </div>

        <div className="kb-modal-body">
          <div className="kb-modal-main">
            {job.mechanicName && (
              <div className="kb-modal-section">
                <div className="kb-modal-sec-label"><User size={12} /> Assigned Mechanic</div>
                <div className="kb-modal-member">
                  <div className="kb-mechanic-av">{initials(job.mechanicName)}</div>
                  <span>{job.mechanicName}</span>
                </div>
              </div>
            )}
            <div className="kb-modal-section">
              <div className="kb-modal-sec-label"><AlignLeft size={12} /> Description / Notes</div>
              {job.description
                ? <p className="kb-modal-desc">{job.description}</p>
                : <p className="kb-modal-desc-ph">No description added.</p>}
            </div>
            <div className="kb-modal-section">
              <div className="kb-modal-sec-label"><MessageSquare size={12} /> Activity</div>
              <div className="kb-modal-activity-input-wrap">
                <textarea className="kb-modal-activity-input" placeholder="Write a comment or status update…" rows={2} />
              </div>
              <p className="kb-modal-activity-ph">No activity yet. Status changes and comments will appear here.</p>
            </div>
          </div>

          <aside className="kb-modal-side">
            <div className="kb-modal-side-card">
              <div className="kb-modal-side-label">Move to column</div>
              <div className="kb-status-btns-v">
                {COLUMNS.map(c => (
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
              <div className="kb-modal-side-label"><Car size={11} /> Vehicle</div>
              {job.make && CAR_LOGO_MAP[job.make] && (
                <div className="kb-modal-car-logo-row">
                  <img src={CAR_LOGO_MAP[job.make]} alt={job.make} className="kb-modal-car-logo" />
                  <span className="kb-modal-car-make">{job.make}</span>
                </div>
              )}
              <dl className="kb-modal-dl">
                {job.plate  && <><dt>Plate</dt><dd>{job.plate}</dd></>}
                {job.model  && <><dt>Model</dt><dd>{job.model}</dd></>}
                {job.mileageIn != null && <><dt>Mileage</dt><dd>{job.mileageIn.toLocaleString()} km</dd></>}
              </dl>
            </div>

            {(job.customerName || job.customerPhone) && (
              <div className="kb-modal-side-card">
                <div className="kb-modal-side-label"><User size={11} /> Customer</div>
                <dl className="kb-modal-dl">
                  {job.customerName  && <><dt>Name</dt><dd>{job.customerName}</dd></>}
                  {job.customerPhone && <><dt>Phone</dt><dd>{job.customerPhone}</dd></>}
                </dl>
              </div>
            )}

            {job.createdAt && (
              <div className="kb-modal-side-card">
                <div className="kb-modal-side-label"><Clock size={11} /> Dates</div>
                <dl className="kb-modal-dl">
                  <dt>Opened</dt><dd>{fmtDate(job.createdAt)}</dd>
                  {job.checkinAt && <><dt>Check-in</dt><dd>{fmtDate(job.checkinAt)}</dd></>}
                </dl>
              </div>
            )}

            <div className="kb-modal-side-card">
              <div className="kb-modal-side-label">Actions</div>
              <Link href={`/dashboard/jobcards/${job.id}`} className="kb-modal-open-btn">
                <ExternalLink size={13} /> Open Full Job Card
              </Link>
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

/* ── Main client ──────────────────────────────────────────────────────────── */
export function JobCardsClient({ jobs: initialJobs }: { jobs: JobItem[] }) {
  const [view, setView]               = useState<"board" | "list">("board")
  const [jobs, setJobs]               = useState<JobItem[]>(initialJobs)
  const [search, setSearch]           = useState("")
  const [filterPriority, setFPri]     = useState<Priority | null>(null)
  const [filterStatus, setFStatus]    = useState("")
  const [dragOverCol, setDragOverCol] = useState<string | null>(null)
  const [modalJob, setModalJob]       = useState<JobItem | null>(null)
  const draggingId                    = useRef<string | null>(null)
  const didDrag                       = useRef(false)
  const router                        = useRouter()

  const nonCancelled = jobs.filter(j => j.status !== "cancelled")

  const filtered = (view === "board" ? nonCancelled : jobs).filter(j => {
    if (search) {
      const q = search.toLowerCase()
      if (
        !j.plate?.toLowerCase().includes(q) &&
        !j.make?.toLowerCase().includes(q) &&
        !j.model?.toLowerCase().includes(q) &&
        !j.customerName?.toLowerCase().includes(q) &&
        !j.number.toLowerCase().includes(q)
      ) return false
    }
    if (filterPriority && j.priority !== filterPriority) return false
    if (view === "list" && filterStatus && j.status !== filterStatus) return false
    return true
  })

  function clearFilters() { setSearch(""); setFPri(null); setFStatus("") }

  function handleDragStart(e: React.DragEvent, id: string) {
    didDrag.current = true
    draggingId.current = id
    e.dataTransfer.effectAllowed = "move"
  }
  function handleDragOver(e: React.DragEvent, colId: string) {
    e.preventDefault()
    e.dataTransfer.dropEffect = "move"
    setDragOverCol(colId)
  }
  function handleDragLeave() { setDragOverCol(null) }
  async function handleDrop(e: React.DragEvent, colId: string) {
    e.preventDefault()
    setDragOverCol(null)
    const id = draggingId.current
    if (!id) return
    const job = jobs.find(j => j.id === id)
    if (!job || job.status === colId) return
    setJobs(prev => prev.map(j => j.id === id ? { ...j, status: colId } : j))
    if (modalJob?.id === id) setModalJob(prev => prev ? { ...prev, status: colId } : null)
    await patchStatus(id, colId)
    draggingId.current = null
  }
  function handleStatusChange(id: string, status: string) {
    setJobs(prev => prev.map(j => j.id === id ? { ...j, status } : j))
    setModalJob(prev => prev?.id === id ? { ...prev, status } : prev)
  }

  const pending    = jobs.filter(j => j.status === "pending").length
  const inProgress = jobs.filter(j => j.status === "in_progress").length
  const completed  = jobs.filter(j => j.status === "completed").length

  return (
    <>
      {/* ── Page header ─────────────────────────────────────────────────── */}
      <div className="jc-page-head">
        <div className="jc-page-head-inner">
          <h1 className="jc-page-title">Job <span className="jc-page-title-accent">Cards</span>.</h1>
          <p className="jc-page-sub">
            {jobs.length} Total · {pending} Pending · {inProgress} In Progress · {completed} Completed
          </p>
        </div>
        <div className="jc-page-actions">
          {/* View toggle */}
          <div className="jc-view-toggle">
            <button type="button" onClick={() => setView("board")} title="Board view" className={`jc-vt-btn${view === "board" ? " active" : ""}`}>
              <LayoutGrid size={16} /> Board
            </button>
            <button type="button" onClick={() => setView("list")} title="List view" className={`jc-vt-btn${view === "list" ? " active" : ""}`}>
              <List size={16} /> List
            </button>
          </div>
          <a href="/dashboard/jobcards/new" className="g-btn g-btn-primary jc-new-btn">
            <Plus size={16} /> New Job Card
          </a>
        </div>
      </div>

      {/* ── Toolbar ─────────────────────────────────────────────────────── */}
      <div className="kb-toolbar">
        <div className="kb-search">
          <Search size={14} className="kb-search-icon" />
          <input type="search" className="kb-search-input"
            placeholder="Search plate, customer, make…"
            value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        {PRIORITIES.map(p => (
          <button key={p} type="button"
            className={`kb-filter-chip${filterPriority === p ? ` active-${p}` : ""}`}
            onClick={() => setFPri(prev => prev === p ? null : p)}>
            {p.charAt(0).toUpperCase() + p.slice(1)}
          </button>
        ))}
        {view === "list" && (
          <>
            {["pending", "in_progress", "completed", "cancelled"].map(s => (
              <button key={s} type="button"
                className={`kb-filter-chip${filterStatus === s ? " active-normal" : ""}`}
                onClick={() => setFStatus(prev => prev === s ? "" : s)}>
                {s.replace("_", " ")}
              </button>
            ))}
          </>
        )}
        {(search || filterPriority || filterStatus) && (
          <button type="button" className="kb-filter-chip" onClick={clearFilters}>
            <X size={12} /> Clear
          </button>
        )}
      </div>

      {/* ── Board view ──────────────────────────────────────────────────── */}
      {view === "board" && (
        <div className="kb-board">
          {COLUMNS.map(col => {
            const colJobs = filtered.filter(j => j.status === col.id)
            const isOver  = dragOverCol === col.id
            return (
              <div key={col.id} className={`kb-col${isOver ? " drag-over" : ""}`}>
                <div className="kb-col-header">
                  <div className="kb-col-title">
                    <span className="kb-col-dot" data-col={col.id} />
                    <span className="kb-col-label">{col.label}</span>
                  </div>
                  <span className="kb-col-count" data-col={col.id}>{colJobs.length}</span>
                </div>

                <div className="kb-col-body"
                  onDragOver={e => handleDragOver(e, col.id)}
                  onDragLeave={handleDragLeave}
                  onDrop={e => handleDrop(e, col.id)}>
                  {colJobs.map(job => (
                    <div key={job.id} className="kb-card" data-col={col.id}
                      draggable
                      onDragStart={e => handleDragStart(e, job.id)}
                      onDragEnd={() => { setTimeout(() => { didDrag.current = false }, 50) }}
                      onClick={() => { if (!didDrag.current) router.push(`/dashboard/jobcards/${job.id}`) }}>
                      <button type="button" className="kb-open-btn" aria-label="Quick preview"
                        onClick={e => { e.stopPropagation(); setModalJob(job) }}>
                        <ArrowLeftRight size={13} />
                      </button>

                      {job.make && CAR_LOGO_MAP[job.make] && (
                        <div className="kb-card-brand-row">
                          <img src={CAR_LOGO_MAP[job.make]} alt={job.make} className="kb-card-brand-logo" />
                          <span className="kb-card-brand-name">{job.make}</span>
                        </div>
                      )}

                      <div className="kb-card-top">
                        <div>
                          <div className="kb-card-plate">{job.plate ?? "No plate"}</div>
                          {(job.make || job.model) && (
                            <div className="kb-card-model">{[job.make, job.model].filter(Boolean).join(" ")}</div>
                          )}
                        </div>
                        <span className="kb-priority" data-p={job.priority}>{job.priority}</span>
                      </div>

                      {job.mileageIn != null && (
                        <div className="kb-mileage"><Gauge size={12} />{job.mileageIn.toLocaleString()} km</div>
                      )}
                      {job.description && <div className="kb-card-desc">{job.description}</div>}

                      <div className="kb-card-footer">
                        <span className="kb-customer">{job.customerName ?? "Walk-in"}</span>
                        <div className="kb-card-meta">
                          {job.mechanicName && (
                            <div className="kb-mechanic-av" title={job.mechanicName}>{initials(job.mechanicName)}</div>
                          )}
                          <span className="kb-elapsed">{elapsed(job.createdAt)}</span>
                          <span className="kb-job-link">#{job.number}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                  {colJobs.length === 0 && (
                    <div className="kb-empty">
                      <LayoutGrid size={22} className="kb-empty-icon" />
                      Drop cards here
                    </div>
                  )}
                </div>

                <Link href="/dashboard/jobcards/new" className="kb-add-btn">
                  <Plus size={13} /> New Job
                </Link>
              </div>
            )
          })}
        </div>
      )}

      {/* ── List view ───────────────────────────────────────────────────── */}
      {view === "list" && (
        <div className="g-card" style={{ padding: 0 }}>
          {filtered.length === 0 ? (
            <div className="g-empty">
              <ClipboardList size={40} className="g-empty-icon" />
              <div className="g-empty-title">No job cards match</div>
              <div className="g-empty-desc">Adjust search or filters</div>
              <button type="button" onClick={clearFilters} className="g-btn g-btn-outline g-btn-sm" style={{ marginTop: 12 }}>
                Clear filters
              </button>
            </div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead>
                  <tr>
                    <th>Job #</th>
                    <th>Vehicle</th>
                    <th>Customer</th>
                    <th>Description</th>
                    <th>Priority</th>
                    <th>Status</th>
                    <th>Check-in</th>
                    <th><span className="g-sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(job => {
                    const logo = job.make ? CAR_LOGO_MAP[job.make] : null
                    return (
                      <tr key={job.id}>
                        <td>
                          <a href={`/dashboard/jobcards/${job.id}`} className="jc-number-link">{job.number}</a>
                        </td>
                        <td>
                          <div className="jc-vehicle-cell">
                            <div className="jc-vehicle-logo-wrap">
                              {logo
                                ? <img src={logo} alt={job.make ?? ""} className="jc-vehicle-logo" />
                                : <div className="jc-vehicle-logo-init">{(job.make ?? "?")[0]}</div>}
                            </div>
                            <div>
                              <div className="jc-plate">{job.plate ?? "—"}</div>
                              <div className="jc-makemodel">{job.make} {job.model}</div>
                            </div>
                          </div>
                        </td>
                        <td className="jc-customer">{job.customerName ?? "Walk-in"}</td>
                        <td className="jc-desc">{job.description ?? "—"}</td>
                        <td>
                          <span className={`g-badge ${PRIORITY_BADGE[job.priority]}`}>{job.priority}</span>
                        </td>
                        <td>
                          <span className={`g-badge ${STATUS_BADGE[job.status] ?? "g-badge-gray"}`}>
                            {job.status.replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="jc-date">{fmtDate(job.checkinAt)}</td>
                        <td><JobCardActions jobId={job.id} jobNumber={job.number} /></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Card modal ──────────────────────────────────────────────────── */}
      {modalJob && (
        <CardModal job={modalJob} onClose={() => setModalJob(null)} onStatusChange={handleStatusChange} />
      )}
    </>
  )
}
