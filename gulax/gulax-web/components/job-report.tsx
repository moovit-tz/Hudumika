/**
 * The job card report: what was asked, what was found, every step with when it was done, the
 * notes and proof (photos, videos, OBD reports), the work, and the check-in condition.
 *
 * One component for both the workshop's printable report (/dashboard/jobcards/[id]/report) and the
 * customer's link (/shared/[token]); `fileUrl` points proof at the right, access-checked route.
 * Print or "Save as PDF" from the browser produces the PDF. No staff names: the workflow never
 * stores who ticked a check.
 */
import { checkName, type Evidence, type Workflow } from "@/lib/job-workflow"
import { workKind, workPlace } from "@/lib/industry-work"
import { inspectionResults } from "@/lib/inspection-sheets"
import "./job-report.css"

export type ReportData = {
  reference: string
  status: string
  priority?: string | null
  openedAt: string
  workshop: string
  vehicle: { registration: string | null; make: string | null; model: string | null; year: number | null; /** "Aircon unit", "Generator"… */ label?: string; industry?: string | null }
  customerName: string | null
  complaint: string | null
  diagnosis: string | null
  mileageIn: number | null
  mileageOut: number | null
  fuelLevel: number | null
  checkin: Record<string, boolean> | null
  scratchMap: string | null
  workflow: Workflow
  /** The inspection sheet as saved (points, measurements), without the workflow. */
  inspection?: Record<string, unknown> | null
  items: { id: string; type: string; description: string; quantity: number; unitPrice?: number; total?: number }[]
  showPrices: boolean
  currency?: string | null
  total?: number | null
}

const STAGES: [string, string][] = [
  ["received", "Received"], ["diagnosing", "Diagnosing"], ["awaiting_parts", "Awaiting parts"], ["in_progress", "In progress"],
  ["quality_check", "Quality check"], ["ready", "Ready"], ["delivered", "Delivered"],
]
const STATUS_LABEL: Record<string, string> = Object.fromEntries([...STAGES, ["cancelled", "Cancelled"]])
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })

function money(n: number, currency?: string | null) {
  try { return new Intl.NumberFormat("en-GB", { style: "currency", currency: currency || "TZS", maximumFractionDigits: 0 }).format(n) }
  catch { return `${currency ?? ""} ${n.toLocaleString("en-GB")}` }
}

function Proof({ items, fileUrl }: { items: Evidence[]; fileUrl: (f: string) => string }) {
  if (!items.length) return null
  const photos = items.filter(e => e.kind === "photo")
  const others = items.filter(e => e.kind !== "photo")
  return (
    <div className="jrp-proof">
      {photos.length > 0 && (
        <div className="jrp-photos">
          {photos.map(e => (
            <figure key={e.id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={fileUrl(e.file)} alt={e.caption || e.name} />
              <figcaption>{e.caption || e.name} · {when(e.at)}</figcaption>
            </figure>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <ul className="jrp-files">
          {others.map(e => (
            <li key={e.id}>
              <a href={fileUrl(e.file)} target="_blank" rel="noreferrer">{e.kind === "video" ? "Video" : "Report"}: {e.caption || e.name}</a>
              <span> · {when(e.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function JobReport({ data: r, fileUrl }: { data: ReportData; fileUrl: (file: string) => string }) {
  const wf = r.workflow
  const lineName = Object.fromEntries(r.items.map(i => [i.id, i.description]))
  const reachedIdx = Math.max(STAGES.findIndex(([k]) => k === r.status), 0)
  const evidence = wf.evidence ?? []
  const found = inspectionResults(r.inspection ?? {})
  const vehicle = [r.vehicle.make, r.vehicle.model, r.vehicle.year].filter(Boolean).join(" ")

  return (
    <article className="jrp" aria-label={`Job report ${r.reference}`}>
      <header className="jrp-head">
        <div>
          <div className="jrp-eyebrow">{r.workshop}</div>
          <h1>Job report {r.reference}</h1>
          <div className="jrp-sub">Opened {day(r.openedAt)} · Status: <strong>{STATUS_LABEL[r.status] ?? r.status}</strong></div>
        </div>
        <dl className="jrp-facts">
          <div><dt>{r.vehicle.label ?? "Vehicle"}</dt><dd>{r.vehicle.registration ?? "—"}<small>{vehicle || ""}</small></dd></div>
          {r.customerName && <div><dt>Customer</dt><dd>{r.customerName}</dd></div>}
          {wf.kind && <div><dt>Type of work</dt><dd>{workKind(r.vehicle.industry, wf.kind).label}<small>{workPlace(r.vehicle.industry, wf.kind, wf.place) === "site" ? "At the customer's place" : "In the workshop"}</small></dd></div>}
          <div><dt>Meter in / out</dt><dd>{r.mileageIn != null ? r.mileageIn.toLocaleString("en-GB") : "—"} / {r.mileageOut != null ? r.mileageOut.toLocaleString("en-GB") : "—"}</dd></div>
        </dl>
      </header>

      <section className="jrp-sec jrp-two">
        <div><h2>What the customer reported</h2><p>{r.complaint || "Not recorded."}</p></div>
        <div><h2>What we found</h2><p>{r.diagnosis || "Not recorded."}</p></div>
      </section>

      <section className="jrp-sec">
        <h2>Step by step</h2>
        <ol className="jrp-steps">
          {STAGES.map(([key, label], i) => {
            const ticks = Object.entries(wf.checks?.[key] ?? {}).sort((a, b) => a[1].localeCompare(b[1]))
            const notes = (wf.notes ?? []).filter(n => n.stage === key)
            const proof = evidence.filter(e => e.stage === key)
            const reached = r.status !== "cancelled" && i <= reachedIdx
            if (!reached && ticks.length === 0 && notes.length === 0 && proof.length === 0) {
              return <li key={key} className="jrp-step is-future"><div className="jrp-step-head"><span className="jrp-step-no">{i + 1}</span><strong>{label}</strong><span className="jrp-muted">Not reached</span></div></li>
            }
            return (
              <li key={key} className={`jrp-step${i < reachedIdx || r.status === "delivered" ? " is-done" : i === reachedIdx ? " is-current" : ""}`}>
                <div className="jrp-step-head">
                  <span className="jrp-step-no">{i + 1}</span><strong>{label}</strong>
                  {i === reachedIdx && r.status !== "delivered" && <span className="jrp-tag">Current step</span>}
                </div>
                {key === "diagnosing" && wf.parts_on_order != null && <p className="jrp-line">Parts on order: {wf.parts_on_order ? "yes" : "no"}</p>}
                {ticks.length > 0 && (
                  <ul className="jrp-ticks">
                    {ticks.map(([id, at]) => (
                      <li key={id}>✓ {id.startsWith("line:") ? `Done: ${lineName[id.slice(5)] ?? "work line"}` : checkName(key, id, r.vehicle.industry)}<span> · {when(at)}</span></li>
                    ))}
                  </ul>
                )}
                {notes.map(n => <p key={n.id} className="jrp-note">“{n.text}” <span>· {when(n.at)}</span></p>)}
                <Proof items={proof} fileUrl={fileUrl} />
              </li>
            )
          })}
        </ol>
      </section>

      {(found.total > 0 || found.readings.length > 0) && (
        <section className="jrp-sec jrp-two">
          <div>
            <h2>Inspection</h2>
            <p className="jrp-line">{found.ok} OK · {found.attention} need attention · {found.critical} critical</p>
            {found.findings.length > 0 && (
              <ul className="jrp-checkin">
                {found.findings.map(f => <li key={f.item} className={f.status === "critical" ? "is-fail" : ""}>{f.status === "critical" ? "Critical" : "Attention"}: {f.item}</li>)}
              </ul>
            )}
          </div>
          {found.readings.length > 0 && (
            <div>
              <h2>Measurements</h2>
              <ul className="jrp-checkin">{found.readings.map(([name, v]) => <li key={name}>{name}: <strong>{v}</strong></li>)}</ul>
            </div>
          )}
        </section>
      )}

      <section className="jrp-sec">
        <h2>Work</h2>
        {r.items.length === 0 ? <p className="jrp-muted">No work lines.</p> : (
          <table className="jrp-table">
            <thead><tr><th>Work</th><th>Type</th><th className="num">Qty</th>{r.showPrices && <><th className="num">Unit price</th><th className="num">Total</th></>}<th>Status</th></tr></thead>
            <tbody>
              {r.items.map(it => {
                const doneAt = wf.checks?.in_progress?.[`line:${it.id}`]
                return (
                  <tr key={it.id}>
                    <td>{it.description}</td><td>{it.type}</td><td className="num">{it.quantity}</td>
                    {r.showPrices && <><td className="num">{it.unitPrice != null ? money(it.unitPrice, r.currency) : "—"}</td><td className="num">{it.total != null ? money(it.total, r.currency) : "—"}</td></>}
                    <td>{doneAt ? `Done ${when(doneAt)}` : "—"}</td>
                  </tr>
                )
              })}
            </tbody>
            {r.showPrices && r.total != null && <tfoot><tr><td colSpan={4}>Total (before tax)</td><td className="num"><strong>{money(r.total, r.currency)}</strong></td><td /></tr></tfoot>}
          </table>
        )}
      </section>

      {(r.checkin || r.fuelLevel != null || r.scratchMap) && (
        <section className="jrp-sec jrp-two">
          <div>
            <h2>Condition at check-in</h2>
            {r.fuelLevel != null && <p className="jrp-line">Fuel: {r.fuelLevel}%</p>}
            {r.checkin && (
              <ul className="jrp-checkin">
                {Object.entries(r.checkin).map(([k, ok]) => <li key={k} className={ok ? "" : "is-fail"}>{ok ? "✓" : "✗"} {k}</li>)}
              </ul>
            )}
          </div>
          {r.scratchMap && (
            <div>
              <h2>Damage marked at check-in</h2>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="jrp-map" src={r.scratchMap} alt="Damage map" />
            </div>
          )}
        </section>
      )}

      <footer className="jrp-foot">
        <div className="jrp-sign"><span>Workshop</span></div>
        <div className="jrp-sign"><span>Customer</span></div>
        <p className="jrp-muted">Report produced {when(new Date().toISOString())} with Gulax. Times are when each check was ticked on the job card.</p>
      </footer>
    </article>
  )
}
