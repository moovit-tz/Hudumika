import { publicRequest } from "@/lib/hudumika/public"
import { HudumikaError } from "@/lib/hudumika/client"
import { GulaxWordmark } from "@/components/ui/gulax-wordmark"
import { ContractorReport } from "./contractor-report"
import { JobReport, type ReportData } from "@/components/job-report"
import { PrintButton } from "@/components/print-button"
import type { Workflow } from "@/lib/job-workflow"
import { unitWords } from "@/lib/units"

import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Shared from the workshop",
  description: "Read-only service record or contractor job, shared securely from Gulax.",
  index: false,
})

type Work = { description: string; kind: string; amount?: number; charged?: boolean }
type Passport = {
  asset: { code: string; class: string; name: string; registration: string | null; serial_or_vin: string | null; make: string | null; model: string | null; year: number | null; meter: { type: string; current: number }; status: string; current_owner: string | null }
  history: { at: string; event: string; from: string | null; to: string | null; notes: string | null }[]
  components: { component_name: string; position_code: string; serial_number: string; installed_at: string; removed_at: string | null; hours_since_new: number }[]
  service: { reference: string; date: string; meter_in: number | null; reported: string; status: string; work: Work[]; total?: number }[]
  privacy: { owners_before_current_redacted: boolean; costs_shown: boolean }
}
type SharedReport = {
  job_id: string; reference: string; status: string; priority: string | null; opened_at: string
  vehicle: { registration: string | null; make: string | null; model: string | null; year: number | null; industry?: string }; customer_name: string | null
  reported_fault: string | null; diagnosis: string | null; mileage_in: number | null; mileage_out: number | null; fuel_level: number | null
  checkin_items: Record<string, boolean> | null; scratch_map: string | null; workflow: Workflow; inspection?: Record<string, unknown>
  items: { id: string; type: string; description: string; quantity: number; unit_price?: number; total?: number }[]
  currency?: string; total?: number; costs_shown: boolean
}
type Shared = { kind: "passport" | "contractor_job" | "job_report"; shared_by: string; recipient: string; purpose: string; expires_at: string; passport?: Passport; report?: SharedReport
  job?: { reference: string; status: string; vehicle: { registration: string | null; make: string | null; model: string | null; year: number | null }; reported_fault: string; diagnosis: string | null; work_requested: string }
  reports?: { at: string; summary: string; charge: number; hours: number | null }[] }

const d = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
const EVENT: Record<string, string> = { owner_change: "Ownership changed", custody_change: "Holder changed", plate_change: "Registration changed", meter_reading: "Meter reading",
  meter_replacement: "Meter replaced", transfer: "Moved branch", status_change: "Status changed", inspection: "Inspection", overhaul: "Overhaul", recall: "Recall work", component_installed: "Component fitted", component_removed: "Component removed", disposal: "Disposed" }

export default async function SharedPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  let data: Shared | null = null
  let problem = ""
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) problem = "This link is not valid."
  else {
    try { data = await publicRequest<Shared>("GET", `/v1/gulax-share/${token}`) }
    catch (e) { problem = e instanceof HudumikaError && e.status < 500 ? e.message : "We couldn't load this just now. Please try again shortly." }
  }
  return (
    <div style={{ minHeight: "100vh", background: "var(--g-bg)" }}>
      <header className="g-header" style={{ marginLeft: 0, gap: 8 }}>
        <GulaxWordmark height={26} />
        <span style={{ fontSize: 13, color: "var(--g-text-muted)" }}>{data ? `Shared by ${data.shared_by}` : "Shared link"}</span>
      </header>
      <main style={{ padding: "24px max(16px, env(safe-area-inset-left, 0px))", maxWidth: 1000, margin: "0 auto", display: "grid", gap: 16 }}>
        {!data ? <div className="g-card g-empty"><h1 className="g-empty-title">Link unavailable</h1><p className="g-empty-desc">{problem}</p></div> : (
          <>
            <p className="g-td-sm" style={{ margin: 0 }}>For {data.recipient} · {data.purpose} · available until {d(data.expires_at)}. Each visit is recorded.</p>
            {data.passport && <PassportView p={data.passport} />}
            {data.report && (
              <div className="jrp-print-root">
                <div className="jrp-toolbar"><PrintButton label="Save as PDF" /></div>
                <JobReport data={sharedToReport(data.report, data.shared_by)} fileUrl={f => `/api/shared/${token}/evidence/${f}`} />
              </div>
            )}
            {data.job && (
              <>
                <section className="g-card" style={{ padding: 16, display: "grid", gap: 8 }}>
                  <h1 className="jc-page-title" style={{ margin: 0 }}>{data.job.vehicle.registration} · {[data.job.vehicle.make, data.job.vehicle.model, data.job.vehicle.year].filter(Boolean).join(" ")}</h1>
                  <span className="g-td-sm">Job {data.job.reference} · {data.job.status.replace("_", " ")}</span>
                  <div><strong>Work requested</strong><div>{data.job.work_requested}</div></div>
                  <div><strong>Reported</strong><div>{data.job.reported_fault}</div></div>
                  {data.job.diagnosis && <div><strong>Diagnosis so far</strong><div>{data.job.diagnosis}</div></div>}
                </section>
                {data.reports && data.reports.length > 0 && (
                  <section className="g-card" style={{ padding: 16 }}><strong>Your reports</strong>
                    <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>{data.reports.map((r, i) => <li key={i}>{d(r.at)}: {r.summary} · charge {r.charge.toLocaleString()}{r.hours != null ? ` · ${r.hours} h` : ""}</li>)}</ul>
                    <p className="g-td-sm" style={{ margin: "8px 0 0" }}>The workshop approves each report before it is billed.</p>
                  </section>)}
                <ContractorReport token={token} />
              </>)}
          </>)}
      </main>
    </div>
  )
}

function PassportView({ p }: { p: Passport }) {
  const a = p.asset
  return (
    <>
      <section className="g-card" style={{ padding: 16, display: "grid", gap: 6 }}>
        <h1 className="jc-page-title" style={{ margin: 0 }}>{a.name}</h1>
        <span className="g-td-sm"><span className="g-mono">{a.code}</span>{a.registration ? ` · ${a.registration}` : ""}{a.serial_or_vin ? ` · ${a.serial_or_vin}` : ""} · {[a.make, a.model, a.year].filter(Boolean).join(" ")}</span>
        <span>Meter {a.meter.current.toLocaleString("en-GB")} {a.meter.type.replace("_", " ")} · {a.status}{a.current_owner ? ` · owned by ${a.current_owner}` : ""}</span>
        {p.privacy.owners_before_current_redacted && <span className="g-td-sm">Earlier owners and holders are not named, and work from before the current owner is shown without prices.</span>}
      </section>
      <section className="g-card g-table-wrap" style={{ padding: 0 }} aria-label="Work history">
        <table className="g-table">
          <thead><tr><th>Date</th><th>Job</th><th>Work</th>{p.privacy.costs_shown && <th style={{ textAlign: "right" }}>Billed</th>}</tr></thead>
          <tbody>{p.service.map(s => (
            <tr key={s.reference}><td className="g-td-sm">{d(s.date)}{s.meter_in != null ? <div>{s.meter_in.toLocaleString("en-GB")}</div> : null}</td>
              <td className="g-mono g-td-sm">{s.reference}</td>
              <td>{s.reported}<ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 13 }}>{s.work.map((w, i) => <li key={i}>{w.description}{w.amount != null ? ` · ${w.amount.toLocaleString()}${w.charged === false ? " (not charged)" : ""}` : ""}</li>)}</ul></td>
              {p.privacy.costs_shown && <td style={{ textAlign: "right" }}>{s.total != null ? s.total.toLocaleString() : <span className="g-td-sm">Not shared</span>}</td>}</tr>))}</tbody>
        </table>
      </section>
      {p.components.length > 0 && (
        <section className="g-card g-table-wrap" style={{ padding: 0 }} aria-label="Components">
          <table className="g-table"><thead><tr><th>Position</th><th>Component</th><th>Serial</th><th>Fitted</th><th style={{ textAlign: "right" }}>Hours</th></tr></thead>
            <tbody>{p.components.map(c => <tr key={c.serial_number + c.installed_at}><td className="g-mono">{c.position_code}</td><td>{c.component_name}</td><td className="g-mono">{c.serial_number}</td>
              <td className="g-td-sm">{d(c.installed_at)}{c.removed_at ? ` → ${d(c.removed_at)}` : ""}</td><td style={{ textAlign: "right" }}>{c.hours_since_new}</td></tr>)}</tbody></table>
        </section>)}
      <section className="g-card" style={{ padding: 16 }} aria-label="Service history"><strong>Service history</strong>
        <ol style={{ margin: "8px 0 0", paddingLeft: 18, display: "grid", gap: 4 }}>
          {p.history.map((h, i) => <li key={i}>{d(h.at)} · {EVENT[h.event] ?? h.event}{h.from || h.to ? `: ${h.from ?? "—"} → ${h.to ?? "—"}` : ""}{h.notes ? <span className="g-td-sm"> · {h.notes}</span> : null}</li>)}
        </ol>
      </section>
    </>
  )
}

/** The customer link's report payload (Hudumika sharedJobReport) as the shared report component's data. */
function sharedToReport(r: SharedReport, workshop: string): ReportData {
  return {
    reference: r.reference, status: r.status, priority: r.priority, openedAt: r.opened_at, workshop,
    vehicle: { ...r.vehicle, label: unitWords(r.vehicle.industry ?? "cars").One }, customerName: r.customer_name, complaint: r.reported_fault, diagnosis: r.diagnosis,
    mileageIn: r.mileage_in, mileageOut: r.mileage_out, fuelLevel: r.fuel_level, checkin: r.checkin_items, scratchMap: r.scratch_map,
    workflow: r.workflow ?? {}, inspection: r.inspection ?? null,
    items: r.items.map(i => ({ id: i.id, type: i.type, description: i.description, quantity: i.quantity, unitPrice: i.unit_price, total: i.total })),
    showPrices: r.costs_shown, currency: r.currency ?? null, total: r.total ?? null,
  }
}
