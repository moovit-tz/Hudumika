"use client"

/**
 * Job card — one screen, no page scroll.
 *
 * One joined card: header band (who / what / total + next stage + actions), the stage track,
 * tabs (Work · Parts · Inspection · Notes), a body that pages its rows to fit, and a totals
 * footer that never moves. Adding a line, issuing a part and the documents/actions all open
 * as popups over the card. Every action calls the same routes the old rail did.
 */
import { JobYard } from "./job-yard"
import { useModules } from "@/lib/module-context"
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import {
  ArrowUpRight, Check, ChevronLeft, ChevronRight, ClipboardCheck, ClipboardList, FileText, Fuel, ListChecks, MoreHorizontal,
  Package, PackageMinus, Pencil, Plus, Printer, Receipt, Search, Share2, Shield, StickyNote, Undo2, User, Wrench, X,
  ParkingSquare,
} from "lucide-react"
import { NEXT_STAGES, STAGE_LABEL, type HudumikaStage } from "@/lib/data/job-status"
import type { IssuedPart, JobItem } from "@/lib/data/job-cards"
import { useCurrency } from "@/lib/currency-context"
import "./job-card-workspace.css"
import { JobSteps } from "./job-steps"
import type { StepAction } from "@/lib/job-plan"
import { useJobWorkflow } from "./use-job-workflow"
import { LineStatus, LineProof, PartsStatus, QualityPanel, ActivityTimeline, BodyDamagePanel, summarizeMpi } from "./job-tabs"
import "./job-tabs.css"
import "./job-steps.css"
import { NumberInput } from "@/components/ui/number-input"
import { UnitIcon } from "@/components/industry/unit-art"
import { formatMeter, hasFuelGauge, isRoadVehicle, unitWords } from "@/lib/units"

const LIFECYCLE: HudumikaStage[] = ["received", "diagnosing", "awaiting_parts", "in_progress", "quality_check", "ready", "delivered"]
const PRIORITY: Record<string, string> = { low: "g-badge-gray", normal: "g-badge-blue", high: "g-badge-orange", urgent: "g-badge-red" }
const ROW_H = 52
const HEAD_H = 48 // header row (32px) + the tables' 8px row gaps above and below it

type Tab = "step" | "work" | "parts" | "inspection" | "yard" | "notes"
type PartHit = { id: string; name: string; sku: string | null; sellPrice: number; quantity: number; unit: string }
type ServiceHit = {
  id: string; industry_key: string; service_code: string; category: string; name: string
  line_type: "labour" | "sublet" | "other"; unit_label: string; currency: string; default_price: number
}

export type WorkspaceProps = {
  job: {
    id: string; number: string; stage: HudumikaStage; priority: string; checkinAt: string; mileageIn: number | null
    description: string | null; diagnosis: string | null; checkinItems: string | null; fuelLevel: number | null; scratchMap: string | null
    /** The job card's inspection JSON; the step checklist is saved in its "workflow" key. */
    inspection?: string | null
    vehicleId?: string
  }
  vehicle: { id: string; plate: string; make: string; model: string; year: number | null; industry: string; meterType: string | null } | null
  equipment: { id: string; code: string; name: string } | null
  customer: { id: string; name: string; phone: string | null; email: string | null } | null
  items: JobItem[]
  totals: { labour: number; parts: number }
  invoice: { number: string; status: string } | null
  issued: IssuedPart[]
  claims: { id: string; label: string }[]
  components: { id: string; label: string }[]
  warnings: string[]
  /** Contractor share links (server component), shown in the Actions popup. */
  shareSlot?: ReactNode
  /** Customer job-report share links (server component), shown in the Actions popup. */
  reportShareSlot?: ReactNode
  /** Can change the job (tick, attach proof, add notes). */
  canEdit?: boolean
}

/** Rows that fit in the measured body, so a list pages instead of scrolling. */
function useFitRows() {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [h, setH] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return [ref, Math.max(1, Math.floor((h - HEAD_H) / ROW_H)), h > 0] as const
}

function Modal({ title, icon, onClose, children, footer, wide }: { title: string; icon?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [onClose])
  return (
    <div className="g-modal-backdrop jcx-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`g-modal jcx-modal${wide ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="g-modal-header jcx-modal-head">
          <div className="g-modal-title jcx-modal-title">{icon}{title}</div>
          <button type="button" className="jcx-icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="g-modal-body jcx-modal-body">{children}</div>
        {footer && <div className="g-modal-footer jcx-modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

function Pager({ page, pages, onPage, label }: { page: number; pages: number; onPage: (p: number) => void; label: string }) {
  if (pages <= 1) return <span className="jcx-pager-info">{label}</span>
  return (
    <div className="jcx-pager">
      <button type="button" className="jcx-pager-btn" onClick={() => onPage(page - 1)} disabled={page === 0} aria-label="Previous page"><ChevronLeft size={15} /></button>
      <span className="jcx-pager-info">{label}</span>
      <button type="button" className="jcx-pager-btn" onClick={() => onPage(page + 1)} disabled={page >= pages - 1} aria-label="Next page"><ChevronRight size={15} /></button>
    </div>
  )
}

export function JobCardWorkspace(p: WorkspaceProps) {
  const { job, vehicle: v, equipment, customer: c, items, totals, invoice, claims, components } = p
  const industry = v?.industry ?? "cars", words = unitWords(industry)
  const router = useRouter()
  const { format } = useCurrency()
  const [tab, setTab] = useState<Tab>("step")
  const [busy, setBusy] = useState<string | null>(null)
  const missed = Number(useSearchParams().get("missed")) || 0
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(missed ? { err: true, text: `The job card is open, but ${missed} service${missed === 1 ? "" : "s"} couldn't be added. Add them under Work items.` } : null)
  const [modal, setModal] = useState<null | "item" | "part" | "actions">(null)
  const [workPage, setWorkPage] = useState(0)
  const [partPage, setPartPage] = useState(0)
  const [panelRef, per, fitMeasured] = useFitRows()
  const closeModal = useCallback(() => setModal(null), [])

  const closed = job.stage === "delivered" || job.stage === "cancelled"
  const forward = NEXT_STAGES[job.stage].filter(s => s !== "cancelled")
  const canCancel = NEXT_STAGES[job.stage].includes("cancelled") && !invoice
  const partsOpen = !invoice && ["received", "diagnosing", "awaiting_parts", "in_progress", "quality_check"].includes(job.stage)
  const stageIdx = LIFECYCLE.indexOf(job.stage)
  const jobUrl = `/dashboard/jobcards/${job.id}`

  useEffect(() => {
    if (!toast || toast.err) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toast])

  async function call(key: string, url: string, init: RequestInit, ok?: string): Promise<boolean> {
    setBusy(key); setToast(null)
    try {
      const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init })
      if (!res.ok) {
        setToast({ err: true, text: await res.json().then((b: { error?: string }) => b.error ?? null).catch(() => null) ?? "That didn't work. Try again." })
        return false
      }
      if (ok) setToast({ text: ok })
      router.refresh()
      return true
    } finally {
      setBusy(null)
    }
  }

  const moveTo = (stage: HudumikaStage) =>
    call(stage, `/api/jobcards/${job.id}`, { method: "PATCH", body: JSON.stringify({ status: stage }) }, `Moved to ${STAGE_LABEL[stage]}.`)

  async function cancelJob() {
    if (!confirm(`Cancel this job card? It stays in the ${words.one}'s history.`)) return
    if (await moveTo("cancelled")) setModal(null)
  }

  // Lines not yet on an invoice. With none, a delivered card has nothing to bill (it can't take new
  // lines); an open one can still bill a linked yard visit's parking and washes, so it may try.
  const unbilled = items.filter(it => it.billable && !it.invoiced).length
  const nothingToBill = !invoice && unbilled === 0 && closed
  // Mirrors the API's rule: delivery waits for the invoice, unless every line is warranty / goodwill.
  const awaitingInvoice = unbilled > 0 || (!invoice && !items.some(it => !it.billable))

  async function createInvoice() {
    if (nothingToBill) {
      setToast({ text: "Nothing to invoice: this job was delivered with no labour or parts lines.", err: true })
      return
    }
    if (await call("bill", `/api/jobcards/${job.id}/bill`, { method: "POST" }, "Invoice created.")) setModal(null)
  }

  const removeItem = (it: JobItem) => {
    if (!confirm(`Remove “${it.description}” from this job?`)) return
    void call(`rm-${it.id}`, `/api/jobcards/${job.id}/items?lineId=${encodeURIComponent(it.id)}`, { method: "DELETE" }, "Line removed.")
  }

  // ── Parts issued (kept client-side so issue/return show at once) ──
  const flow = useJobWorkflow(job.id, job.inspection ?? null)
  const canEdit = p.canEdit !== false
  const [parts, setParts] = useState(p.issued)
  const [prevIssued, setPrevIssued] = useState(p.issued)
  if (p.issued !== prevIssued) {
    setPrevIssued(p.issued)
    setParts(p.issued)
  }

  async function giveBack(part: IssuedPart) {
    if (!confirm(`Return ${part.quantity} × ${part.name} to stock? Its charge comes off the job.`)) return
    setBusy(`ret-${part.id}`); setToast(null)
    const res = await fetch(`/api/jobcards/${job.id}/parts/${part.id}/return`, { method: "POST" })
    setBusy(null)
    const d = await res.json().catch(() => ({}))
    if (!res.ok) return setToast({ err: true, text: d.error ?? "Couldn't return the part" })
    setParts(r => r.map(x => (x.id === part.id ? d : x)))
    setToast({ text: `${part.name} returned to stock.` })
    router.refresh()
  }

  const { yard: yardOn } = useModules()

  // ── Paging ──
  const workPages = Math.max(1, Math.ceil(items.length / per))
  const wp = Math.min(workPage, workPages - 1)
  const workRows = items.slice(wp * per, wp * per + per)
  const partPages = Math.max(1, Math.ceil(parts.length / per))
  const pp = Math.min(partPage, partPages - 1)
  const partRows = parts.slice(pp * per, pp * per + per)
  const liveParts = parts.filter(x => !x.returnedAt).length

  let checklist: [string, boolean][] = []
  try { checklist = job.checkinItems ? Object.entries(JSON.parse(job.checkinItems) as Record<string, boolean>) : [] } catch { checklist = [] }
  const checklistOk = checklist.filter(([, ok]) => ok).length
  const mpiSummary = summarizeMpi(job.inspection)
  const hasInspection = checklist.length > 0 || job.fuelLevel !== null || Boolean(job.scratchMap) || mpiSummary.total > 0

  const tabs: { id: Tab; label: string; icon: ReactNode; count?: number }[] = [
    { id: "step", label: "This step", icon: <ListChecks size={14} /> },
    { id: "work", label: "Work items", icon: <Wrench size={14} />, count: items.length },
    { id: "parts", label: "Parts issued", icon: <Package size={14} />, count: liveParts },
    { id: "inspection", label: "Inspection", icon: <ClipboardCheck size={14} /> },
    ...(yardOn ? [{ id: "yard" as const, label: "Yard", icon: <ParkingSquare size={14} /> }] : []),
    { id: "notes", label: "Notes", icon: <StickyNote size={14} /> },
  ]

  return (
    <section className="g-card jcx" aria-label={`Job card ${job.number}`}>
      {p.warnings.length > 0 && (
        <div className="jcx-warn" role="alert">
          <span><strong>Some linked lookups failed:</strong> {p.warnings.join(" · ")}</span>
          <Link href={jobUrl} className="g-btn g-btn-sm g-btn-ghost">Retry</Link>
        </div>
      )}

      {/* ── Header band ─────────────────────────────────────────────── */}
      <header className="jcx-head">
        <div className="jcx-id">
          <div className="jcx-id-top">
            <h2 className="jcx-number">{job.number}</h2>
            <span className={`g-badge ${PRIORITY[job.priority] ?? "g-badge-gray"}`}>{job.priority}</span>
          </div>
          <div className="jcx-id-sub">
            Opened {new Date(job.checkinAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
            {invoice && <> · Invoice <strong>{invoice.number}</strong> ({invoice.status})</>}
          </div>
        </div>

        <div className="jcx-facts">
          <Link className="jcx-fact" href={equipment ? `/dashboard/assets/${equipment.id}` : v ? `/dashboard/vehicles/${v.id}` : jobUrl}>
            <span className="jcx-fact-k"><UnitIcon industry={industry} size={12} /> {words.One} <ArrowUpRight size={11} style={{ marginLeft: "auto", opacity: 0.7 }} /></span>
            <span className="jcx-fact-v">{v?.plate ?? equipment?.code ?? "Unassigned"}</span>
            <span className="jcx-fact-s">{v ? `${v.make} ${v.model}${v.year ? ` ${v.year}` : ""}` : equipment?.name ?? "—"}{equipment && v ? ` · ${equipment.code}` : ""}{job.mileageIn ? ` · ${formatMeter(job.mileageIn, industry, v?.meterType)}` : ""}</span>
          </Link>
          <Link className="jcx-fact" href={c ? `/dashboard/customers/${c.id}` : jobUrl}>
            <span className="jcx-fact-k"><User size={12} /> Customer {c ? <ArrowUpRight size={11} style={{ marginLeft: "auto", opacity: 0.7 }} /> : null}</span>
            <span className="jcx-fact-v">{c?.name ?? "Walk-in"}</span>
            <span className="jcx-fact-s">{[c?.phone, c?.email].filter(Boolean).join(" · ") || "No contact details"}</span>
          </Link>
          <div className="jcx-fact is-total">
            <span className="jcx-fact-k"><Receipt size={12} /> Job total</span>
            <span className="jcx-fact-v">{format(totals.labour + totals.parts)}</span>
            <span className="jcx-fact-s">{items.length} line{items.length === 1 ? "" : "s"} · {liveParts} stock part{liveParts === 1 ? "" : "s"}</span>
          </div>
        </div>

        {/* Stage moves live on the stage track below (no duplicate buttons here). */}
        <div className="jcx-acts">
          <button type="button" className="g-btn g-btn-sm g-btn-outline" onClick={() => setModal("actions")} aria-haspopup="dialog">
            <MoreHorizontal size={15} /> Actions
          </button>
        </div>
      </header>

      {/* ── Connected Stage Stepper & Explicit Next-Stage Action ────── */}
      <div className="jcx-pipeline">
        {job.stage === "cancelled" ? (
          <div className="jcx-cancelled-pill">
            <X size={13} aria-hidden="true" /> Job Card Cancelled
          </div>
        ) : (
          <ol className="jcx-stepper" aria-label="Job stage">
            {LIFECYCLE.map((st, i) => {
              const isDone = i < stageIdx
              const isCurr = i === stageIdx
              const canMove = forward.some(f => f === st)
              // Handover waits for the invoice; the server enforces it, this says so up front.
              const locked = canMove && st === "delivered" && awaitingInvoice
              const cls = `jcx-node${isCurr ? " is-current" : isDone ? " is-done" : ""}${canMove ? " can-move" : ""}${locked ? " is-locked" : ""}`
              const content = (
                <>
                  <span className="jcx-node-dot">{isDone ? <Check size={11} /> : i + 1}</span>
                  <span className="jcx-node-lbl">{busy === st ? "Moving…" : STAGE_LABEL[st]}</span>
                </>
              )
              return (
                <li key={st} className={cls} aria-current={isCurr ? "step" : undefined}>
                  {canMove ? (
                    <button
                      type="button"
                      className="jcx-node-btn"
                      onClick={() => { if (locked) { setTab("step"); setToast({ err: true, text: "Create the invoice before delivery. Use Create invoice under This step or Actions." }) } else void moveTo(st) }}
                      disabled={busy !== null}
                      title={locked ? "Create the invoice before delivery" : `Move to ${STAGE_LABEL[st]}`}
                      aria-label={locked ? `${STAGE_LABEL[st]}: create the invoice first` : `Move job to ${STAGE_LABEL[st]}`}
                    >
                      {content}
                    </button>
                  ) : (
                    <div className="jcx-node-stat">{content}</div>
                  )}
                </li>
              )
            })}
          </ol>
        )}

        {/* Stage moves: click a highlighted stage on the track, or let "This step" move on when its checks are done. */}
      </div>

      {/* ── Flush Full-Width Underline Tab Bar & Far-Right Section CTA ─ */}
      <div className="jcx-tabbar">
        <div className="jcx-tabs" role="tablist" aria-label="Job card sections">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls="jcx-panel"
              className={tab === t.id ? "is-on" : ""}
              onClick={() => setTab(t.id)}
            >
              {t.icon}
              <span className="jcx-tab-label">{t.label}</span>
              {t.count ? <span className="jcx-count">{t.count}</span> : null}
            </button>
          ))}
        </div>
        <div className="jcx-tab-cta">
          {tab === "work" && !closed && (
            <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => setModal("item")}>
              <Plus size={14} /> Add item
            </button>
          )}
          {tab === "parts" && <PartsStatus wf={flow.wf} />}
          {tab === "parts" && partsOpen && (
            <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => setModal("part")}>
              <PackageMinus size={14} /> Issue part
            </button>
          )}
          {tab === "notes" && !closed && (
            <Link href={`${jobUrl}/edit`} className="g-btn g-btn-sm g-btn-outline">
              <Pencil size={13} /> Edit notes
            </Link>
          )}
        </div>
      </div>

      {/* ── Body ────────────────────────────────────────────────────── */}
      <div id="jcx-panel" role="tabpanel" ref={panelRef} className="jcx-body">
        {tab === "step" && (
          <JobSteps
            jobId={job.id}
            stage={job.stage}
            flow={flow}
            canEdit={canEdit}
            forward={forward}
            busy={busy !== null}
            onMove={moveTo}
            onAction={(a: StepAction) => {
              if (a === "item" || a === "part" || a === "actions") setModal(a)
              else if (a === "invoice") void createInvoice()
              else router.push(`${jobUrl}/edit`)
            }}
            facts={{
              industry, graded: mpiSummary.total,
              hasVehicle: Boolean(v || equipment), hasCustomer: Boolean(c), isEquipment: !isRoadVehicle(industry), unitName: words.One, fuelGauge: hasFuelGauge(industry),
              description: job.description, diagnosis: job.diagnosis, hasInspection,
              items: items.map(it => ({ id: it.id, description: it.description })),
              liveParts, invoiced: Boolean(invoice),
            }}
          />
        )}

        {tab === "work" && (
          items.length === 0 ? (
            <div className="jcx-empty">
              <span>No labour or work lines yet.</span>
              {!closed && <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => setModal("item")}><Plus size={14} /> Add the first item</button>}
            </div>
          ) : fitMeasured && (
            <table className="g-table jcx-table">
              <thead><tr><th>Type</th><th>Description</th><th className="jtb-col-status">Status</th><th className="num">Qty</th><th className="num">Unit price</th><th className="num">Total</th><th aria-label="Proof and actions" /></tr></thead>
              <tbody>
                {workRows.map(it => (
                  <tr key={it.id}>
                    <td><span className={`g-badge ${it.type === "labour" ? "g-badge-blue" : "g-badge-gray"}`}>{it.type}</span></td>
                    <td className="jcx-desc">{it.description}{it.invoiced && <span className="g-td-sm"> · invoiced</span>}</td>
                    <td className="jtb-col-status"><LineStatus wf={flow.wf} lineId={it.id} /></td>
                    <td className="num">{it.quantity}</td>
                    <td className="num">{format(it.unitPrice)}</td>
                    <td className="num"><strong>{format(it.total)}</strong></td>
                    <td className="num jtb-row-acts">
                      <LineProof jobId={job.id} flow={flow} lineId={it.id} label={it.description} canEdit={canEdit && !closed} />
                      {!closed && !it.approved && !it.invoiced && (
                        <button type="button" className="jcx-icon-btn" onClick={() => removeItem(it)} disabled={busy !== null} aria-label={`Remove ${it.description}`}><X size={14} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === "parts" && (
          parts.length === 0 ? (
            <div className="jcx-empty">
              <span>{partsOpen ? "Nothing issued from stock yet. Issued parts are charged at the catalogue price." : "No parts were issued from stock."}</span>
              {partsOpen && <button type="button" className="g-btn g-btn-sm g-btn-primary" onClick={() => setModal("part")}><PackageMinus size={14} /> Issue a part</button>}
            </div>
          ) : fitMeasured && (
            <table className="g-table jcx-table">
              <thead><tr><th>Part</th><th className="num">Qty</th><th className="num">Charged</th><th>Batch</th><th>Issued</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {partRows.map(pt => (
                  <tr key={pt.id} className={pt.returnedAt ? "is-returned" : undefined}>
                    <td className="jcx-desc"><strong>{pt.name}</strong>{pt.partNumber && <span className="g-td-sm"> · {pt.partNumber}</span>}</td>
                    <td className="num">{pt.quantity} {pt.uom}</td>
                    <td className="num">{format(pt.unitPrice * pt.quantity)}</td>
                    <td className="g-td-muted">{pt.batchNo ?? "—"}</td>
                    <td className="g-td-muted">{pt.returnedAt ? <span className="g-badge g-badge-gray">Returned</span> : new Date(pt.createdAt).toLocaleDateString("en-GB")}</td>
                    <td className="num">
                      {partsOpen && !pt.returnedAt && (
                        <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => giveBack(pt)} disabled={busy !== null} aria-label={`Return ${pt.name} to stock`}><Undo2 size={14} /> Return</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === "inspection" && (
          <div className="jcx-inspect">
            {/* Column 1: Structured Check-In Checklist + Fuel & Multi-Point Strip */}
            <div className="jcx-inspect-left">
              <div className="jcx-panel jcx-checklist-panel">
                <div className="jcx-panel-head">
                  <span><ClipboardCheck size={14} /> Check-in checklist</span>
                  <span className={`jtb-qc-badge${checklist.length > 0 && checklistOk === checklist.length ? " is-done" : ""}`}>
                    {checklist.length > 0 ? `${checklistOk} / ${checklist.length} OK` : "Not recorded"}
                  </span>
                </div>
                {checklist.length > 0 ? (
                  <div className="jcx-chk-grid">
                    {checklist.map(([name, ok]) => (
                      <div key={name} className={`jcx-chk-item${ok ? "" : " is-fail"}`}>
                        <span className="jcx-chk-ic" aria-hidden="true">
                          {ok ? <Check size={11} /> : <X size={11} />}
                        </span>
                        <span className="jcx-chk-lbl" title={name}>{name}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="g-td-muted" style={{ margin: 0, fontSize: 13 }}>
                    No intake checklist items recorded yet.{" "}
                    {!closed && canEdit && <Link href={`${jobUrl}/edit`} className="jtb-map-link">Record check-in</Link>}
                  </p>
                )}
              </div>

              <div className="jcx-intake-strip">
                {hasFuelGauge(industry) && <div className="jcx-panel jcx-compact-panel">
                  <div className="jcx-panel-head">
                    <span><Fuel size={13} /> Fuel at check-in</span>
                    <span className="jcx-fuel-inline-val">{job.fuelLevel !== null ? `${job.fuelLevel}%` : "—"}</span>
                  </div>
                  <div
                    className="jcx-fuel-track"
                    role="meter"
                    aria-valuenow={job.fuelLevel ?? 0}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="Fuel level"
                  >
                    <div
                      className={`jcx-fuel-fill${job.fuelLevel == null ? "" : job.fuelLevel > 50 ? " is-ok" : job.fuelLevel > 25 ? " is-mid" : " is-low"}`}
                      style={{ width: `${job.fuelLevel ?? 0}%` }}
                    />
                  </div>
                  <div className="jcx-fuel-scale"><span>E</span><span>¼</span><span>½</span><span>¾</span><span>F</span></div>
                </div>}

                <div className="jcx-panel jcx-compact-panel">
                  <div className="jcx-panel-head">
                    <span><Wrench size={13} /> {words.One} inspection</span>
                    {!closed && canEdit && (
                      <Link href={`${jobUrl}/edit`} className="jtb-map-link">
                        {mpiSummary.total > 0 ? "Edit" : "Inspect"}
                      </Link>
                    )}
                  </div>
                  {mpiSummary.total > 0 ? (
                    <div className="jcx-mpi-pills">
                      <span className="jcx-mpi-pill is-ok">{mpiSummary.ok} OK</span>
                      {mpiSummary.attention > 0 && <span className="jcx-mpi-pill is-attn">{mpiSummary.attention} Attention</span>}
                      {mpiSummary.critical > 0 && <span className="jcx-mpi-pill is-crit">{mpiSummary.critical} Critical</span>}
                    </div>
                  ) : (
                    <p className="jtb-proof-empty">Nothing graded yet.</p>
                  )}
                </div>
              </div>
            </div>

            {/* Column 2: Body Damage Diagram */}
            <BodyDamagePanel industry={industry} scratchMap={job.scratchMap} editHref={!closed && canEdit ? `${jobUrl}/edit` : undefined} />

            {/* Column 3: Quality Check & Evidence */}
            <QualityPanel industry={industry} graded={mpiSummary.total} jobId={job.id} wf={flow.wf} flow={flow} canEdit={!closed && canEdit} />
          </div>
        )}

        {tab === "yard" && yardOn && <JobYard jobId={job.id} plate={v?.plate} vehicleId={v?.id} closed={closed} invoiced={!!invoice} onToast={setToast} />}

        {tab === "notes" && (
          <div className="jcx-notes">
            <div className="jcx-panel">
              <div className="jcx-panel-head"><span><ClipboardList size={14} /> Customer complaint</span></div>
              <p className="jcx-note">{job.description || "Nothing recorded."}</p>
            </div>
            <div className="jcx-panel">
              <div className="jcx-panel-head">
                <span><Wrench size={14} /> Technician diagnosis</span>
                {!closed && <Link href={`${jobUrl}/edit`} className="g-btn g-btn-ghost g-btn-sm"><Pencil size={13} /> Edit</Link>}
              </div>
              <p className="jcx-note">{job.diagnosis || "Not diagnosed yet."}</p>
            </div>
            <ActivityTimeline industry={industry} jobId={job.id} flow={flow} stage={job.stage} canEdit={canEdit}
              lineNames={Object.fromEntries(items.map(it => [it.id, it.description]))} />
          </div>
        )}

        {toast && (
          <div className={`jcx-toast${toast.err ? " is-err" : ""}`} role={toast.err ? "alert" : "status"}>
            {toast.text}
            <button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
          </div>
        )}
      </div>

      {/* ── Footer: pager + totals (always visible) ────────────────────── */}
      <footer className="jcx-foot">
        <div className="jcx-foot-left">
          {tab === "work" && items.length > 0 && <Pager page={wp} pages={workPages} onPage={setWorkPage} label={`${wp * per + 1}–${Math.min(items.length, wp * per + per)} of ${items.length}`} />}
          {tab === "parts" && parts.length > 0 && <Pager page={pp} pages={partPages} onPage={setPartPage} label={`${pp * per + 1}–${Math.min(parts.length, pp * per + per)} of ${parts.length}`} />}
        </div>
        <dl className="jcx-totals">
          <div><dt>Labour</dt><dd>{format(totals.labour)}</dd></div>
          <div><dt>Parts</dt><dd>{format(totals.parts)}</dd></div>
          <div className="is-grand"><dt>Subtotal</dt><dd>{format(totals.labour + totals.parts)}</dd></div>
        </dl>
      </footer>

      {modal === "item" && <AddItemModal jobId={job.id} claims={claims} components={components} onClose={closeModal} busy={busy} call={call} />}
      {modal === "part" && <IssuePartModal jobId={job.id} onClose={closeModal} onIssued={part => { setParts(r => [part, ...r]); setPartPage(0); setToast({ text: `${part.name} issued to the job.` }); router.refresh() }} />}
      {modal === "actions" && (
        <Modal title="Actions & documents" icon={<FileText size={17} />} onClose={closeModal} wide={Boolean(p.shareSlot || p.reportShareSlot)}>
          <div className="jcx-action-grid">
            {!closed && <Link href={`${jobUrl}/edit`} className="jcx-action"><Pencil size={16} /><span><strong>Edit job card</strong><small>Complaint, diagnosis, priority, check-in</small></span></Link>}
            <Link href={`${jobUrl}/booking`} className="jcx-action"><Printer size={16} /><span><strong>Booking form</strong><small>Printable check-in sheet</small></span></Link>
            <a href={`${jobUrl}/report`} target="_blank" rel="noreferrer" className="jcx-action"><FileText size={16} /><span><strong>Job report (PDF)</strong><small>Every step, proof and note; print or save as PDF</small></span></a>
            {!invoice && job.stage !== "cancelled" && (
              <button type="button" className="jcx-action" onClick={createInvoice} disabled={busy !== null || nothingToBill}>
                <Receipt size={16} /><span>
                  <strong>{busy === "bill" ? "Creating invoice…" : nothingToBill ? "Nothing to invoice" : "Create invoice"}</strong>
                  <small>{nothingToBill
                    ? "Delivered with no labour or parts lines. Raise a quote for any extra work."
                    : unbilled === 0 ? "No labour or parts yet; bills linked yard charges only" : `Bills ${unbilled} open line${unbilled === 1 ? "" : "s"} and any yard charges`}</small>
                </span>
              </button>
            )}
            <Link href={`/dashboard/estimates/new?jobCardId=${job.id}&vehicleId=${job.vehicleId ?? ""}`} className="jcx-action">
              <FileText size={16} /><span><strong>{!closed && !invoice && job.vehicleId ? "Supplementary estimate" : "Create quote"}</strong><small>Extra work for the customer to approve</small></span>
            </Link>
            {(equipment || v) && (
              <Link href={equipment ? `/dashboard/assets/${equipment.id}` : `/dashboard/vehicles/${v!.id}`} className="jcx-action">
                <ArrowUpRight size={16} /><span><strong>{equipment ? "Service record" : `${words.One} profile`}</strong><small>History, due items and service cards</small></span>
              </Link>
            )}
            {canCancel && (
              <button type="button" className="jcx-action is-danger" onClick={cancelJob} disabled={busy !== null}>
                <X size={16} /><span><strong>Cancel job card</strong><small>It stays in the {words.one}&apos;s history</small></span>
              </button>
            )}
          </div>
          {p.reportShareSlot && (
            <div className="jcx-share">
              <div className="jcx-panel-head"><span><Share2 size={14} /> Share the job report with the customer</span></div>
              {p.reportShareSlot}
            </div>
          )}
          {p.shareSlot && (
            <div className="jcx-share">
              <div className="jcx-panel-head"><span><Share2 size={14} /> Send to an outside contractor</span></div>
              {p.shareSlot}
            </div>
          )}
        </Modal>
      )}
    </section>
  )
}

function AddItemModal({ jobId, claims, components, onClose, busy, call }: {
  jobId: string; claims: { id: string; label: string }[]; components: { id: string; label: string }[]; onClose: () => void
  busy: string | null; call: (key: string, url: string, init: RequestInit, ok?: string) => Promise<boolean>
}) {
  const { format } = useCurrency()
  const [type, setType] = useState("labour")
  const [desc, setDesc] = useState("")
  const [qty, setQty] = useState("1")
  const [price, setPrice] = useState("")
  const [chargeTo, setChargeTo] = useState("customer")
  const [claimId, setClaimId] = useState("")
  const [componentId, setComponentId] = useState("")
  const [again, setAgain] = useState(false)
  const [services, setServices] = useState<ServiceHit[]>([])
  const [svcQ, setSvcQ] = useState("")
  const [svcOpen, setSvcOpen] = useState(false)

  useEffect(() => {
    let active = true
    fetch("/api/gulax-v2/services?active_only=true")
      .then(r => (r.ok ? r.json() : { services: [] }))
      .then((d: { services?: ServiceHit[] }) => { if (active) setServices(d.services ?? []) })
      .catch(() => {})
    return () => { active = false }
  }, [])

  const svcMatches = services
    .filter(s => {
      const q = svcQ.trim().toLowerCase()
      if (!q) return true
      return (
        s.name.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.service_code.toLowerCase().includes(q) ||
        s.industry_key.toLowerCase().includes(q)
      )
    })
    .slice(0, 8)

  function applyService(s: ServiceHit) {
    setType(s.line_type)
    setDesc(s.name)
    setPrice(String(s.default_price))
    setSvcQ("")
    setSvcOpen(false)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const ok = await call("item", `/api/jobcards/${jobId}/items`, {
      method: "POST",
      body: JSON.stringify({
        type, description: desc, quantity: Number(qty), unitPrice: Number(price), chargeTo,
        warrantyClaimId: chargeTo === "warranty" ? claimId || undefined : undefined, componentId: componentId || undefined,
      }),
    }, `Added “${desc}”.`)
    if (!ok) return
    if (again) { setDesc(""); setPrice(""); setQty("1") } else onClose()
  }

  return (
    <Modal title="Add work item" icon={<Wrench size={17} />} onClose={onClose}
      footer={<>
        <label className="jcx-check"><input type="checkbox" checked={again} onChange={e => setAgain(e.target.checked)} /> Add another after this</label>
        <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose}>Cancel</button>
        <button type="submit" form="jcx-item-form" className="g-btn g-btn-primary g-btn-sm" disabled={busy !== null}>{busy === "item" ? "Adding…" : "Add item"}</button>
      </>}>
      <form id="jcx-item-form" onSubmit={submit} className="jcx-form">
        {services.length > 0 && (
          <div className="g-form-group jcx-full" style={{ position: "relative" }}>
            <label className="g-label" htmlFor="jcx-svc-pick">Quick-fill from priced service catalog</label>
            <div className="jcx-search-row">
              <Search size={14} aria-hidden="true" />
              <input
                id="jcx-svc-pick"
                className="g-input"
                value={svcQ}
                onFocus={() => setSvcOpen(true)}
                onBlur={() => setTimeout(() => setSvcOpen(false), 180)}
                onChange={e => { setSvcQ(e.target.value); setSvcOpen(true) }}
                placeholder="Search e.g. Oil service, OBD scan, Paint, Ceramic tint, Car audio…"
              />
            </div>
            {svcOpen && svcMatches.length > 0 && (
              <div className="g-dropdown" role="listbox" style={{ position: "absolute", zIndex: 40, left: 0, right: 0, top: "calc(100% + 4px)", maxHeight: 220, overflowY: "auto" }}>
                {svcMatches.map(s => (
                  <button
                    key={s.id}
                    type="button"
                    role="option"
                    aria-selected="false"
                    className="g-dropdown-item"
                    onMouseDown={e => { e.preventDefault(); applyService(s) }}
                    style={{ display: "flex", width: "100%", justifyContent: "space-between", gap: 10, alignItems: "center", textAlign: "left", background: "none", border: 0, cursor: "pointer" }}
                  >
                    <span style={{ minWidth: 0 }}>
                      <strong style={{ display: "block" }}>{s.name}</strong>
                      <span className="g-td-muted" style={{ fontSize: 12 }}>{s.category} · {s.service_code} · per {s.unit_label}</span>
                    </span>
                    <strong>{format(s.default_price)}</strong>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="g-form-group">
          <label className="g-label" htmlFor="jcx-type">Type</label>
          <select id="jcx-type" className="g-select" value={type} onChange={e => setType(e.target.value)}>
            <option value="labour">Labour</option><option value="part">Part</option><option value="sublet">Sublet</option><option value="other">Other</option>
          </select>
        </div>
        <div className="g-form-group">
          <label className="g-label" htmlFor="jcx-charge">Charged to</label>
          <select id="jcx-charge" className="g-select" value={chargeTo} onChange={e => setChargeTo(e.target.value)}>
            <option value="customer">The customer</option>
            <option value="warranty" disabled={claims.length === 0}>Warranty{claims.length === 0 ? " (raise a claim first)" : ""}</option>
            <option value="goodwill">Goodwill (no charge)</option>
            <option value="internal">Internal</option>
          </select>
        </div>
        <div className="g-form-group jcx-full">
          <label className="g-label" htmlFor="jcx-desc">Description</label>
          <input id="jcx-desc" className="g-input" required autoFocus value={desc} onChange={e => setDesc(e.target.value)} placeholder="e.g. Replace front brake pads" />
        </div>
        <div className="g-form-group">
          <label className="g-label" htmlFor="jcx-qty">Quantity</label>
          <NumberInput id="jcx-qty" className="g-input" min="0.1" step="0.1" value={qty} onChange={e => setQty(e.target.value)} />
        </div>
        <div className="g-form-group">
          <label className="g-label" htmlFor="jcx-price">Unit price</label>
          <NumberInput id="jcx-price" className="g-input" min="0" step="0.01" required value={price} onChange={e => setPrice(e.target.value)} />
        </div>
        {chargeTo === "warranty" && (
          <div className="g-form-group jcx-full">
            <label className="g-label" htmlFor="jcx-claim">Warranty claim</label>
            <select id="jcx-claim" className="g-select" required value={claimId} onChange={e => setClaimId(e.target.value)}>
              <option value="">Which claim…</option>{claims.map(cl => <option key={cl.id} value={cl.id}>{cl.label}</option>)}
            </select>
          </div>
        )}
        {components.length > 0 && (
          <div className="g-form-group jcx-full">
            <label className="g-label" htmlFor="jcx-comp">Done on</label>
            <select id="jcx-comp" className="g-select" value={componentId} onChange={e => setComponentId(e.target.value)}>
              <option value="">All of it</option>{components.map(cm => <option key={cm.id} value={cm.id}>{cm.label}</option>)}
            </select>
          </div>
        )}
        {chargeTo !== "customer" && <p className="g-td-sm jcx-full" style={{ margin: 0 }}>Kept off the customer&apos;s invoice.</p>}
      </form>
    </Modal>
  )
}

function IssuePartModal({ jobId, onClose, onIssued }: { jobId: string; onClose: () => void; onIssued: (p: IssuedPart) => void }) {
  const { format } = useCurrency()
  const [q, setQ] = useState("")
  const [hits, setHits] = useState<PartHit[]>([])
  const [pick, setPick] = useState<PartHit | null>(null)
  const [qty, setQty] = useState("1")
  const [batch, setBatch] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const key = useRef(crypto.randomUUID())

  useEffect(() => {
    if (q.trim().length < 2) return
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/parts?q=${encodeURIComponent(q.trim())}`)
        if (r.ok) { setHits((await r.json() as PartHit[]).slice(0, 6)); setError("") }
        else setError("Parts lookup failed. Try the search again.")
      } catch {
        setError("Network error during the parts lookup. Try again.")
      }
    }, 250)
    return () => clearTimeout(t)
  }, [q])

  async function issue() {
    if (!pick) return
    setBusy(true); setError("")
    const res = await fetch(`/api/jobcards/${jobId}/parts`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: pick.id, quantity: Number(qty), batchNo: batch.trim() || undefined, requestKey: key.current }),
    })
    setBusy(false)
    const d = await res.json().catch(() => ({}))
    if (!res.ok) return setError(d.error ?? "Couldn't issue the part")
    key.current = crypto.randomUUID()
    if (!d.replayed) onIssued(d.part)
    onClose()
  }

  return (
    <Modal title="Issue a part from stock" icon={<PackageMinus size={17} />} onClose={onClose}
      footer={pick ? <>
        <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setPick(null)}>Choose another</button>
        <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={issue} disabled={busy || !(Number(qty) > 0)}><PackageMinus size={14} /> {busy ? "Issuing…" : "Issue to job"}</button>
      </> : undefined}>
      {error && <p role="alert" className="jcx-err">{error}</p>}
      {!pick ? (
        <div style={{ display: "grid", gap: 8 }}>
          <label className="jcx-search">
            <Search size={15} aria-hidden="true" />
            <input value={q} autoFocus onChange={e => { setQ(e.target.value); if (e.target.value.trim().length < 2) setHits([]) }}
              placeholder="Part name or part number" aria-label="Find a part to issue" />
          </label>
          <div className="jcx-hits" role="listbox" aria-label="Matching parts">
            {q.trim().length < 2 ? <p className="g-td-muted" style={{ margin: 0 }}>Type at least two letters to search stock.</p>
              : hits.length === 0 ? <p className="g-td-muted" style={{ margin: 0 }}>No matching parts in stock.</p>
              : hits.map(h => (
                <button key={h.id} type="button" role="option" aria-selected={false} className="jcx-hit" disabled={h.quantity <= 0} onClick={() => setPick(h)}>
                  <Package size={16} aria-hidden="true" />
                  <span className="jcx-hit-main"><strong>{h.name}</strong><small>{h.sku ?? "no part number"} · {h.quantity > 0 ? `${h.quantity} ${h.unit} in stock` : "out of stock"}</small></span>
                  <strong>{format(h.sellPrice)}</strong>
                </button>
              ))}
          </div>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="jcx-picked"><strong>{pick.name}</strong><small>{pick.sku ?? ""} · {pick.quantity} {pick.unit} in stock · {format(pick.sellPrice)} each</small></div>
          <div className="jcx-form">
            <div className="g-form-group"><label className="g-label" htmlFor="jcx-iqty">Quantity</label>
              <NumberInput id="jcx-iqty" className="g-input" min="0.01" step="0.01" value={qty} onChange={e => setQty(e.target.value)} autoFocus /></div>
            <div className="g-form-group"><label className="g-label" htmlFor="jcx-batch">Batch / lot (if marked)</label>
              <input id="jcx-batch" className="g-input" value={batch} onChange={e => setBatch(e.target.value)} /></div>
          </div>
          <p className="g-td-sm" style={{ margin: 0 }}>Stock goes down and a billable line is added to this job at the catalogue price.</p>
        </div>
      )}
    </Modal>
  )
}
