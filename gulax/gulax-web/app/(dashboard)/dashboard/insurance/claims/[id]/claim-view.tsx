"use client"

/**
 * Insurance claim detail: single joined card filling the desktop viewport,
 * zero duplicate details, zero sliding/scrolling:
 *   Header banner (once) -> 3-cell facts & action strip -> 4-step pipeline ->
 *   tabs (Overview · Repair work · Other claims · Notes) -> footer.
 */

import { Fragment, useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowLeft, ArrowRight, Car, Check, ChevronLeft, ChevronRight, ClipboardList, FileText,
  Shield, ShieldAlert, Wallet, Wrench, X,
} from "lucide-react"
import { Header } from "@/components/layout/header"
import { NumberInput } from "@/components/ui/number-input"
import { formatCurrency } from "@/lib/utils"
import "./claim.css"

type Claim = {
  id: string; claimNo: string; status: string; incidentType: string; incidentDate: string | null; description: string | null
  estimatedCost: number | null; approvedAmount: number | null; inspectedAt: string | null; settledAt: string | null
  adjustorName: string | null; notes: string | null; denialReason: string | null; createdAt: string | null
}
type Job = {
  id: string; number: string; status: string; description: string | null
  items: { id: string; type: string; description: string; quantity: number; unitPrice: number; total: number; approved: boolean }[]
  totals: { labour: number; parts: number; total: number } | null
}
type Past = { id: string; claimNo: string; status: string; incidentType: string; incidentDate: string | null; estimatedCost: number | null; approvedAmount: number | null }
type Tab = "overview" | "repair" | "history" | "notes"
type Popup = "advance" | "reject" | "withdraw" | null

const STEPS = [
  { id: "lodged", label: "Lodged" },
  { id: "inspecting", label: "Being inspected" },
  { id: "approved", label: "Approved" },
  { id: "settled", label: "Settled" },
] as const

const NEXT: Record<string, { to: string; label: string; done: string }> = {
  lodged: { to: "inspecting", label: "Start inspection", done: "Inspection started." },
  inspecting: { to: "approved", label: "Approve claim", done: "Claim approved." },
  approved: { to: "settled", label: "Mark settled", done: "Claim settled." },
}

const STATUS_LABEL: Record<string, string> = {
  lodged: "Lodged", inspecting: "Being inspected", approved: "Approved", settled: "Settled", rejected: "Rejected", closed: "Withdrawn",
}
const STATUS_BADGE: Record<string, string> = {
  lodged: "g-badge-yellow", inspecting: "g-badge-blue", approved: "g-badge-blue", settled: "g-badge-gray", rejected: "g-badge-red", closed: "g-badge-gray",
}
const INCIDENT: Record<string, string> = {
  accident: "Accident", theft: "Theft", fire: "Fire", vandalism: "Vandalism", flood: "Flood", other: "Other",
}
const COVER: Record<string, string> = {
  comprehensive: "Comprehensive", tpft: "Third party, fire & theft", tpo: "Third party only", act_only: "Act only",
}
const LINE: Record<string, string> = { labour: "Labour", part: "Part", sublet: "Sublet", other: "Other" }

const ROW_H = 56
const HEAD_H = 40
const DAY = 86_400_000

const fmtDay = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—")
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s)

function useFitRows(): [(n: HTMLDivElement | null) => void, number, boolean] {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const bodyRef = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [h, setH] = useState(0)
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return [bodyRef, Math.max(1, Math.floor((h - HEAD_H) / ROW_H)), h > 0]
}

function Pager({ total, per, page, setPage, noun }: { total: number; per: number; page: number; setPage: (n: number) => void; noun: string }) {
  const pages = Math.max(1, Math.ceil(total / per))
  const pg = Math.min(page, pages - 1)
  return (
    <>
      <span>{total === 0 ? `0 ${noun}` : `${pg * per + 1}–${Math.min(total, pg * per + per)} of ${total} ${noun}`}</span>
      {pages > 1 && (
        <div className="clm-pager">
          <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous page"><ChevronLeft size={16} /></button>
          <span>{pg + 1} / {pages}</span>
          <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={16} /></button>
        </div>
      )}
    </>
  )
}

export default function ClaimView({ claim, policy, vehicle, customer, job, history, currency }: {
  claim: Claim
  policy: { id: string; policyNo: string; insurer: string; coverType: string } | null
  vehicle: { id: string; plate: string; make: string; model: string; year: number | null } | null
  customer: { id: string; name: string; phone: string | null; email?: string | null } | null
  job: Job | null
  history: Past[]
  currency: string
}) {
  const router = useRouter()
  const money = (n: number) => formatCurrency(n, currency)
  const [tab, setTab] = useState<Tab>("overview")
  const [popup, setPopup] = useState<Popup>(null)
  const [page, setPage] = useState(0)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const [panelRef, fitRows, fitMeasured] = useFitRows()

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(t)
  }, [toast])

  const closed = ["settled", "rejected", "closed"].includes(claim.status)
  const next = NEXT[claim.status]
  const stepIdx = STEPS.findIndex(s => s.id === claim.status)
  const est = claim.estimatedCost ?? 0
  const approved = claim.approvedAmount
  const share = approved != null && est > 0 ? Math.round((approved / est) * 100) : null
  const start = claim.incidentDate ?? claim.createdAt
  const end = claim.settledAt ?? (closed ? null : new Date().toISOString())
  const daysOpen = start && end ? Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / DAY)) : null

  const items = job?.items ?? []
  const per = fitRows
  const list = tab === "repair" ? items.length : history.length
  const pg = Math.min(page, Math.max(0, Math.ceil(list / per) - 1))
  const from = pg * per

  const TABS: { v: Tab; l: string; n?: number }[] = [
    { v: "overview", l: "Overview" },
    { v: "repair", l: "Repair work", n: job ? items.length : undefined },
    { v: "history", l: "Other claims on vehicle", n: history.length },
    { v: "notes", l: "Notes" },
  ]

  async function send(body: Record<string, unknown>, done: string) {
    const res = await fetch(`/api/insurance/claims/${claim.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (!res.ok) {
      const d = await res.json().catch(() => ({}))
      return d.error ?? "That didn't work. Try again."
    }
    setPopup(null)
    setToast({ text: done })
    router.refresh()
    return null
  }

  const coverLabel = policy?.coverType ? (COVER[policy.coverType] ?? cap(policy.coverType)) : "Not specified"

  return (
    <>
      <Header
        title={`Claim ${claim.claimNo}`}
        badge={STATUS_LABEL[claim.status] ?? cap(claim.status)}
        actions={
          <Link href="/dashboard/insurance/claims" className="g-btn g-btn-outline">
            <ArrowLeft size={14} /> All Claims
          </Link>
        }
      />

      <main className="g-main clm-main">
        <section className="g-card clm" aria-label={`Claim ${claim.claimNo}`}>
          {/* Top Joined Facts Strip + Workflow Actions */}
          <div className="clm-top">
            <div className="clm-facts">
              <div className="clm-fact">
                <span className="clm-fact-lbl"><span><Car size={12} aria-hidden="true" /> Vehicle &amp; Owner</span></span>
                <span className="clm-fact-val">
                  {vehicle ? (
                    <Link href={`/dashboard/vehicles/${vehicle.id}`}>
                      {vehicle.plate} · {[vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" ")}
                    </Link>
                  ) : "No vehicle linked"}
                </span>
                <span className="clm-fact-sub">
                  {customer ? (
                    <>
                      <Link href={`/dashboard/customers/${customer.id}`}>{customer.name}</Link>
                      {customer.phone ? <> · <a href={`tel:${customer.phone}`}>{customer.phone}</a></> : ""}
                    </>
                  ) : "No customer on record"}
                </span>
              </div>

              <div className="clm-fact">
                <span className="clm-fact-lbl"><span><Shield size={12} aria-hidden="true" /> Insurance Policy</span></span>
                <span className="clm-fact-val">
                  {policy ? <Link href={`/dashboard/insurance/policies/${policy.id}`}>{policy.policyNo}</Link> : "No policy linked"}
                </span>
                <span className="clm-fact-sub">
                  {policy ? `${policy.insurer || "Insurer not set"} · ${coverLabel}` : "Link an active policy"}
                </span>
              </div>

              <div className="clm-fact">
                <span className="clm-fact-lbl"><span><Wallet size={12} aria-hidden="true" /> Estimate vs Approved</span></span>
                <span className="clm-fact-val">
                  {claim.estimatedCost != null ? money(claim.estimatedCost) : "—"}
                  <span style={{ color: "var(--g-text-muted)", fontWeight: 600 }}> / </span>
                  {approved != null ? money(approved) : "Pending"}
                </span>
                <span className="clm-fact-sub">
                  {share != null ? `${share}% approved` : "Awaiting insurer approval"}
                  {daysOpen != null ? ` · ${daysOpen} day${daysOpen === 1 ? "" : "s"} ${claim.settledAt ? "to settle" : closed ? "" : "open"}` : ""}
                </span>
              </div>
            </div>

            <div className="clm-acts">
              {["lodged", "inspecting"].includes(claim.status) && (
                <>
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setPopup("withdraw")}>Withdraw</button>
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setPopup("reject")}>Reject</button>
                </>
              )}
              {next && (
                <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setPopup("advance")}>
                  {next.label} <ArrowRight size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Slim Workflow Progress Pipeline */}
          <div className="clm-pipeline">
            {claim.status === "rejected" || claim.status === "closed" ? (
              <div className="clm-ended" role="status">
                <ShieldAlert size={15} aria-hidden="true" />
                {claim.status === "rejected"
                  ? `Rejected${claim.denialReason ? `: ${claim.denialReason}` : "."}`
                  : "Withdrawn. The claim is closed and nothing will be paid."}
              </div>
            ) : (
              <ol className="clm-stepper" aria-label="Claim progress">
                {STEPS.map((s, i) => {
                  const dateTxt =
                    s.id === "lodged" ? fmtDay(claim.createdAt)
                      : s.id === "inspecting" && claim.inspectedAt ? fmtDay(claim.inspectedAt)
                        : s.id === "settled" && claim.settledAt ? fmtDay(claim.settledAt)
                          : ""
                  return (
                    <Fragment key={s.id}>
                      {i > 0 && <li className={`clm-wire${i <= stepIdx ? " is-done" : ""}`} aria-hidden="true" />}
                      <li
                        className={`clm-node${i < stepIdx ? " is-done" : i === stepIdx ? " is-on" : ""}`}
                        aria-current={i === stepIdx ? "step" : undefined}
                      >
                        <span className="clm-node-no">{i < stepIdx ? <Check size={12} /> : i + 1}</span>
                        <span className="clm-node-lbl">{s.label}</span>
                        {dateTxt && dateTxt !== "—" && <span className="clm-node-dt">· {dateTxt}</span>}
                      </li>
                    </Fragment>
                  )
                })}
              </ol>
            )}
          </div>

          {/* Tabs */}
          <div className="clm-tabs" role="tablist" aria-label="Claim sections">
            {TABS.map(t => (
              <button
                key={t.v}
                type="button"
                role="tab"
                aria-selected={tab === t.v}
                className={tab === t.v ? "is-on" : ""}
                onClick={() => { setTab(t.v); setPage(0) }}
              >
                {t.l}{t.n !== undefined && <span className="clm-count">{t.n}</span>}
              </button>
            ))}
          </div>

          {/* Body: Overview uses crisp non-scrolling 2-column split inside the single card */}
          {tab === "overview" && (
            <div className="clm-body" role="tabpanel">
              <div className="clm-overview">
                <div className="clm-col">
                  <div className="clm-sec-head">
                    <h2 className="clm-sec-title"><ClipboardList size={14} aria-hidden="true" /> Incident &amp; Assessment</h2>
                    <span className="clm-pill">{INCIDENT[claim.incidentType] ?? cap(claim.incidentType)} · {fmtDay(claim.incidentDate)}</span>
                  </div>

                  <div className="clm-desc-box">
                    {claim.description || "No incident description was recorded."}
                  </div>

                  <dl className="clm-kv-grid">
                    <div>
                      <dt>Loss adjustor</dt>
                      <dd>{claim.adjustorName || "Pending assignment"}</dd>
                    </div>
                    <div>
                      <dt>Inspection date</dt>
                      <dd>{fmtDay(claim.inspectedAt)}</dd>
                    </div>
                    <div>
                      <dt>Settlement</dt>
                      <dd>{claim.settledAt ? `Paid ${fmtDay(claim.settledAt)}` : approved != null ? "Approved, unpaid" : "Pending review"}</dd>
                    </div>
                  </dl>

                  <div className="clm-meter" aria-label={share != null ? `${share}% of estimate approved` : "Awaiting insurer assessment"}>
                    <div className="clm-meter-track"><i style={{ width: `${Math.min(100, share ?? 0)}%` }} /></div>
                    <div className="clm-meter-legend">
                      <span>{approved != null ? `Insurer share ${share ?? 0}%` : "Awaiting insurer assessment"}</span>
                      <span>
                        {approved != null && claim.estimatedCost != null
                          ? approved >= claim.estimatedCost
                            ? "Full quote covered"
                            : `${money(claim.estimatedCost - approved)} shortfall / excess`
                          : claim.settledAt
                            ? `Closed ${fmtDay(claim.settledAt)}`
                            : "Assessment in queue"}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="clm-col">
                  <div className="clm-sec-head">
                    <h2 className="clm-sec-title"><Wrench size={14} aria-hidden="true" /> Workshop Repair</h2>
                    {job && <span className="clm-pill">{cap(job.status)}</span>}
                  </div>

                  {job ? (
                    <dl className="clm-kv-grid is-2">
                      <div>
                        <dt>Job card</dt>
                        <dd><Link href={`/dashboard/jobcards/${job.id}`}>{job.number}</Link></dd>
                      </div>
                      <div>
                        <dt>Repair total</dt>
                        <dd>{job.totals ? money(job.totals.total) : "—"}</dd>
                      </div>
                      {job.totals && (
                        <>
                          <div>
                            <dt>Labour</dt>
                            <dd>{money(job.totals.labour)}</dd>
                          </div>
                          <div>
                            <dt>Parts</dt>
                            <dd>{money(job.totals.parts)}</dd>
                          </div>
                        </>
                      )}
                    </dl>
                  ) : (
                    <div className="clm-desc-box" style={{ color: "var(--g-text-muted)", fontSize: 13.5 }}>
                      No workshop job card is linked yet. Link this claim from an active job card so labour, parts, and repair lines track against insurer approval automatically.
                    </div>
                  )}

                  <div className="clm-link-row">
                    <span>{claim.notes ? "Claim notes attached" : "No additional notes recorded"}</span>
                    {claim.notes && (
                      <button type="button" className="clm-inline-link" onClick={() => setTab("notes")}>
                        Read notes →
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === "repair" && (
            <div ref={panelRef} className="clm-body" role="tabpanel">
              {!job ? (
                <div className="clm-empty"><Wrench size={28} aria-hidden="true" /><strong>No job card linked</strong><span>Open the repair job card and link this claim to it.</span></div>
              ) : items.length === 0 ? (
                <div className="clm-empty"><Wrench size={28} aria-hidden="true" /><strong>No work on {job.number} yet</strong><Link href={`/dashboard/jobcards/${job.id}`} className="g-btn g-btn-outline g-btn-sm">Open job card</Link></div>
              ) : fitMeasured && (
                <table className="clm-table">
                  <thead><tr><th>Work</th><th>Type</th><th className="num">Qty</th><th className="num">Price</th><th className="num">Amount</th><th>Approved</th></tr></thead>
                  <tbody>
                    {items.slice(from, from + per).map(i => (
                      <tr key={i.id}>
                        <td><span className="clm-clip">{i.description}</span></td>
                        <td>{LINE[i.type] ?? cap(i.type)}</td>
                        <td className="num">{i.quantity}</td>
                        <td className="num">{money(i.unitPrice)}</td>
                        <td className="num"><strong>{money(i.total)}</strong></td>
                        <td>{i.approved ? <span className="clm-yes"><Check size={13} /> Yes</span> : <span className="clm-muted">Not yet</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {tab === "history" && (
            <div ref={panelRef} className="clm-body" role="tabpanel">
              {history.length === 0 ? (
                <div className="clm-empty"><Shield size={28} aria-hidden="true" /><strong>No other claims on this vehicle</strong><span>This is its first recorded claim.</span></div>
              ) : fitMeasured && (
                <table className="clm-table">
                  <thead><tr><th>Claim</th><th>Incident</th><th className="num">Estimate</th><th className="num">Approved</th><th>Status</th></tr></thead>
                  <tbody>
                    {history.slice(from, from + per).map(h => (
                      <tr key={h.id} className="clm-row" tabIndex={0} onClick={() => router.push(`/dashboard/insurance/claims/${h.id}`)} onKeyDown={e => { if (e.key === "Enter") router.push(`/dashboard/insurance/claims/${h.id}`) }} aria-label={`Open claim ${h.claimNo}`}>
                        <td><strong className="g-mono">{h.claimNo}</strong></td>
                        <td>{INCIDENT[h.incidentType] ?? cap(h.incidentType)} · {fmtDay(h.incidentDate)}</td>
                        <td className="num">{h.estimatedCost != null ? money(h.estimatedCost) : "—"}</td>
                        <td className="num">{h.approvedAmount != null ? money(h.approvedAmount) : "—"}</td>
                        <td><span className={`g-badge ${STATUS_BADGE[h.status] ?? "g-badge-gray"}`}>{STATUS_LABEL[h.status] ?? cap(h.status)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {tab === "notes" && (
            <div className="clm-body" role="tabpanel">
              {claim.denialReason && (
                <div className="clm-ended is-inline">
                  <ShieldAlert size={15} aria-hidden="true" /> Reason given: {claim.denialReason}
                </div>
              )}
              {claim.notes ? (
                <p className="clm-notes">{claim.notes}</p>
              ) : (
                <div className="clm-empty">
                  <FileText size={28} aria-hidden="true" />
                  <strong>No notes yet</strong>
                  <span>Notes added as the claim advances appear here.</span>
                </div>
              )}
            </div>
          )}

          <footer className="clm-foot">
            {tab === "repair" ? <Pager total={items.length} per={per} page={pg} setPage={setPage} noun="lines" />
              : tab === "history" ? <Pager total={history.length} per={per} page={pg} setPage={setPage} noun="claims" />
              : <span>{closed ? `This claim is ${(STATUS_LABEL[claim.status] ?? claim.status).toLowerCase()}.` : next ? `Next: ${next.label.toLowerCase()}.` : ""}</span>}
          </footer>

          {toast && (
            <div className={`clm-toast${toast.err ? " is-err" : ""}`} role="status">
              <span>{toast.text}</span>
              <button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
            </div>
          )}
        </section>
      </main>

      {popup && <ClaimPopup kind={popup} claim={claim} currency={currency} onClose={() => setPopup(null)} send={send} />}
    </>
  )
}

function ClaimPopup({ kind, claim, currency, onClose, send }: {
  kind: Exclude<Popup, null>; claim: Claim; currency: string; onClose: () => void
  send: (body: Record<string, unknown>, done: string) => Promise<string | null>
}) {
  const next = NEXT[claim.status]
  const [adjustor, setAdjustor] = useState(claim.adjustorName ?? "")
  const [amount, setAmount] = useState(claim.approvedAmount != null ? String(claim.approvedAmount) : claim.estimatedCost != null ? String(claim.estimatedCost) : "")
  const [notes, setNotes] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [onClose])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr("")
    let body: Record<string, unknown>
    let done: string
    if (kind === "advance") {
      if (!next) return
      body = { status: next.to }
      if (next.to === "inspecting") {
        body.inspectedAt = new Date().toISOString()
        if (adjustor.trim()) body.adjustorName = adjustor.trim()
      }
      if (next.to === "approved") {
        if (!(Number(amount) > 0)) { setErr("Enter the amount the insurer approved."); return }
        body.approvedAmount = Number(amount)
      }
      if (next.to === "settled") body.settledAt = new Date().toISOString()
      if (notes.trim()) body.notes = notes.trim()
      done = next.done
    } else if (kind === "reject") {
      if (!notes.trim()) { setErr("Say why the insurer rejected it."); return }
      body = { status: "rejected", notes: notes.trim() }; done = "Claim marked rejected."
    } else {
      if (!notes.trim()) { setErr("Say why it's being withdrawn."); return }
      body = { status: "closed", reason: notes.trim() }; done = "Claim withdrawn."
    }
    setBusy(true)
    const problem = await send(body, done)
    setBusy(false)
    if (problem) setErr(problem)
  }

  const title = kind === "advance" ? next?.label ?? "Update claim" : kind === "reject" ? "Mark claim rejected" : "Withdraw claim"

  return (
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="g-modal clm-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="g-modal-header">
          <div className="g-modal-title">{title} · {claim.claimNo}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        <form onSubmit={submit} className="clm-form">
          {kind === "advance" && next?.to === "inspecting" && (
            <div className="g-form-group">
              <label className="g-label" htmlFor="clm-adj">Loss adjustor</label>
              <input id="clm-adj" className="g-input" value={adjustor} onChange={e => setAdjustor(e.target.value)} placeholder="Who inspects it" autoFocus />
            </div>
          )}
          {kind === "advance" && next?.to === "approved" && (
            <div className="g-form-group">
              <label className="g-label" htmlFor="clm-amt">Amount approved ({currency})</label>
              <NumberInput id="clm-amt" className="g-input" min={0} value={amount} onChange={e => setAmount(e.target.value)} autoFocus />
              {claim.estimatedCost != null && <small className="clm-hint">Estimate was {formatCurrency(claim.estimatedCost, currency)}.</small>}
            </div>
          )}
          {kind === "advance" && next?.to === "settled" && (
            <p className="clm-hint">The insurer has paid {claim.approvedAmount != null ? formatCurrency(claim.approvedAmount, currency) : "the approved amount"}. This closes the claim.</p>
          )}
          {kind === "withdraw" && <p className="clm-hint">Withdrawing closes the claim; nothing will be paid on it.</p>}
          <div className="g-form-group">
            <label className="g-label" htmlFor="clm-notes">{kind === "advance" ? "Notes (optional)" : "Reason"}</label>
            <textarea id="clm-notes" className="g-textarea" rows={3} value={notes} onChange={e => setNotes(e.target.value)}
              placeholder={kind === "reject" ? "What the insurer said" : kind === "withdraw" ? "Customer decided to pay themselves" : "Anything worth recording"} autoFocus={kind !== "advance"} />
          </div>
          {err && <div className="clm-err" role="alert">{err}</div>}
          <div className="clm-form-foot">
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose}>Cancel</button>
            <button type="submit" className={`g-btn g-btn-sm ${kind === "advance" ? "g-btn-primary" : "g-btn-danger"}`} disabled={busy}>{busy ? "Saving…" : title}</button>
          </div>
        </form>
      </div>
    </div>
  )
}
