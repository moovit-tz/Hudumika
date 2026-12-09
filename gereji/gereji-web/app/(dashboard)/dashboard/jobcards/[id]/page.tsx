import { getJobCard, listIssuedParts } from "@/lib/data/job-cards"
import { listWarrantyClaims } from "@/lib/data/warranty"
import { listAssets, getPassport } from "@/lib/data/assets"
import { auth } from "@/lib/auth"
import { ShareLinks } from "@/components/share-links"
import { IssuedParts } from "./issued-parts"
import { STAGE_LABEL } from "@/lib/data/job-status"
import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { JobCardActions } from "./job-card-actions"
import { formatCurrency, formatDate } from "@/lib/utils"
import { getCurrency } from "@/lib/get-currency"
import Link from "next/link"
import { ArrowLeft, Car, User, Wrench, ClipboardCheck, Fuel } from "lucide-react"

const statusBadge: Record<string, string> = {
  pending: "g-badge-yellow", in_progress: "g-badge-blue", awaiting_parts: "g-badge-yellow", completed: "g-badge-green",
  invoiced: "g-badge-gray", cancelled: "g-badge-red",
}
const priorityBadge: Record<string, string> = {
  low: "g-badge-gray", normal: "g-badge-blue", high: "g-badge-orange", urgent: "g-badge-red",
}

function CheckinPanel({ raw }: { raw: string }) {
  let items: Record<string, boolean> = {}
  try { items = JSON.parse(raw) } catch { return null }
  const entries = Object.entries(items)
  if (entries.length === 0) return null
  const checkedCount = entries.filter(([, v]) => v).length
  return (
    <div className="g-card">
      <div className="g-card-header">
        <span className="g-card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <ClipboardCheck size={15} /> Vehicle Check-in
        </span>
        <span style={{ fontSize: 13, color: "var(--g-text-muted)" }}>{checkedCount} / {entries.length} OK</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 8 }}>
        {entries.map(([item, ok]) => (
          <div key={item} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, padding: "5px 8px", borderRadius: 6, background: ok ? "#f0fdf4" : "#fef2f2" }}>
            <span style={{ color: ok ? "#16a34a" : "#dc2626", fontWeight: 700 }}>{ok ? "✓" : "✗"}</span>
            <span style={{ color: ok ? "#16a34a" : "#dc2626" }}>{item}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export default async function JobCardDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const currency = await getCurrency()
  const detail = await getJobCard(id)
  if (!detail) notFound()
  const { job, vehicle: v, customer: c, items: workItems, totals, invoice } = detail
  const labour = totals.labour
  const parts  = totals.parts
  const lookupWarnings: string[] = []
  const issued = await listIssuedParts(job.id).catch((err) => {
    lookupWarnings.push(`Issued parts lookup failed: ${err instanceof Error ? err.message : "unknown error"}`)
    return []
  })
  const role = (await auth())?.user.role
  const canShare = role === "owner" || role === "admin" || role === "super_admin"
  // For "who pays" and "which component": this vehicle's open warranty claims and its passport's fitted components.
  const [claims, passport] = await Promise.all([
    listWarrantyClaims()
      .then(cs => cs.filter(cl => cl.vehicle_id === job.vehicleId && !["rejected", "settled"].includes(cl.status)))
      .catch((err) => {
        lookupWarnings.push(`Warranty lookup failed: ${err instanceof Error ? err.message : "unknown error"}`)
        return []
      }),
    job.vehicleId
      ? listAssets()
          .then(as => as.find(a => a.vehicle_record_id === job.vehicleId))
          .then(a => (a ? getPassport(a.id) : null))
          .catch((err) => {
            lookupWarnings.push(`Asset passport lookup failed: ${err instanceof Error ? err.message : "unknown error"}`)
            return null
          })
      : Promise.resolve(null),
  ])

  return (
    <>
      <Header title={`Job Card ${job.number}`} />
      <main className="g-main">
        <Link href="/dashboard/jobcards" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 20, display: "inline-flex" }}>
          <ArrowLeft size={14} /> Back to Job Cards
        </Link>

        {lookupWarnings.length > 0 && (
          <div className="g-alert" role="alert" style={{ background: "rgba(255, 153, 0, 0.14)", border: "1px solid rgba(255, 153, 0, 0.42)", color: "#7c4700", marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div>
              <strong>Some linked job-card lookups failed:</strong>{" "}
              {lookupWarnings.join(" · ")}
            </div>
            <Link href={`/dashboard/jobcards/${job.id}`} className="g-btn g-btn-sm g-btn-ghost">
              Retry Lookups
            </Link>
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 300px", gap: 20, alignItems: "start" }}>
          {/* Main content column */}
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>

            {/* Job header */}
            <div className="g-card">
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 20 }}>
                <div>
                  <div style={{ fontSize: 22, fontWeight: 700, fontFamily: "var(--font-heading)" }}>{job.number}</div>
                  <div style={{ fontSize: 13, color: "var(--g-text-muted)", marginTop: 4 }}>Opened {formatDate(job.checkinAt)}</div>
                  {invoice && (
                    <div style={{ fontSize: 13, marginTop: 4 }}>
                      Invoiced in FinOps: <strong>{invoice.number}</strong> · {invoice.status}
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <span className={`g-badge ${priorityBadge[job.priority]}`}>{job.priority}</span>
                  <span className={`g-badge ${statusBadge[job.status]}`}>{STAGE_LABEL[job.stage] ?? job.stage}</span>
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
                <div style={{ display: "flex", gap: 10 }}>
                  <Car size={18} style={{ color: "var(--g-brand-text)", marginTop: 2, flexShrink: 0 }} />
                  <div>
                    <div style={{ fontSize: 12, color: "var(--g-text-muted)", marginBottom: 3 }}>VEHICLE</div>
                    <div style={{ fontWeight: 700, fontFamily: "monospace", fontSize: 15 }}>{v?.plate}</div>
                    <div style={{ fontSize: 13, color: "var(--g-text-muted)" }}>{v?.make} {v?.model} {v?.year && `(${v.year})`}</div>
                    {job.mileageIn && <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>In: {job.mileageIn.toLocaleString()} km</div>}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 10 }}>
                  <User size={18} style={{ color: "var(--g-brand-text)", marginTop: 2, flexShrink: 0 }} />
                  <div>
                    <div style={{ fontSize: 12, color: "var(--g-text-muted)", marginBottom: 3 }}>CUSTOMER</div>
                    <div style={{ fontWeight: 600 }}>{c?.name ?? "Walk-in"}</div>
                    {c?.phone && <div style={{ fontSize: 13, color: "var(--g-text-muted)" }}>{c.phone}</div>}
                    {c?.email && <div style={{ fontSize: 13, color: "var(--g-text-muted)" }}>{c.email}</div>}
                  </div>
                </div>
              </div>

              {job.description && (
                <div style={{ marginTop: 20, paddingTop: 16, borderTop: "1px solid rgba(0,0,0,0.06)" }}>
                  <div style={{ fontSize: 12, color: "var(--g-text-muted)", marginBottom: 6, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px" }}>Customer Complaint</div>
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>{job.description}</p>
                </div>
              )}
              {job.diagnosis && (
                <div style={{ marginTop: 16 }}>
                  <div style={{ fontSize: 12, color: "var(--g-text-muted)", marginBottom: 6, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px" }}>Diagnosis</div>
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>{job.diagnosis}</p>
                </div>
              )}
            </div>

            {/* Work items */}
            <div className="g-card">
              <div className="g-card-header">
                <span className="g-card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}><Wrench size={15} /> Work Items</span>
              </div>
              {workItems.length === 0 ? (
                <div style={{ color: "var(--g-text-muted)", fontSize: 14, padding: "20px 0", textAlign: "center" }}>No items added yet</div>
              ) : (
                <div className="g-table-wrap">
                  <table className="g-table">
                    <thead><tr><th>Type</th><th>Description</th><th>Qty</th><th>Unit Price</th><th>Total</th></tr></thead>
                    <tbody>
                      {workItems.map(item => (
                        <tr key={item.id}>
                          <td><span className={`g-badge ${item.type === "labour" ? "g-badge-blue" : "g-badge-gray"}`}>{item.type}</span></td>
                          <td>{item.description}</td>
                          <td>{item.quantity}</td>
                          <td>{formatCurrency(item.unitPrice, currency)}</td>
                          <td style={{ fontWeight: 600 }}>{formatCurrency(item.total, currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div style={{ borderTop: "1px solid rgba(0,0,0,0.06)", marginTop: 12, paddingTop: 12, display: "flex", justifyContent: "flex-end", gap: 32 }}>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>Labour</div>
                  <div style={{ fontWeight: 600 }}>{formatCurrency(labour, currency)}</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>Parts</div>
                  <div style={{ fontWeight: 600 }}>{formatCurrency(parts, currency)}</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>Subtotal</div>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>{formatCurrency(labour + parts, currency)}</div>
                </div>
              </div>
            </div>

            <IssuedParts jobCardId={job.id} open={!invoice && ["received", "diagnosing", "awaiting_parts", "in_progress", "quality_check"].includes(job.stage)} initial={issued} />

            {/* Check-in items */}
            {job.checkinItems && <CheckinPanel raw={job.checkinItems} />}

            {/* Fuel level & Scratch map */}
            {(job.fuelLevel !== null || job.scratchMap) && (
              <div style={{ display: "grid", gridTemplateColumns: job.scratchMap ? "1fr 1fr" : "1fr", gap: 20 }}>
                {job.fuelLevel !== null && (
                  <div className="g-card">
                    <div className="g-card-header">
                      <span className="g-card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <Fuel size={15} /> Fuel Level at Check-in
                      </span>
                    </div>
                    <div style={{ fontSize: 28, fontWeight: 700, fontFamily: "var(--font-heading)", marginBottom: 8 }}>{job.fuelLevel}%</div>
                    <div style={{ height: 16, background: "var(--g-hover)", borderRadius: 8, overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${job.fuelLevel}%`, background: (job.fuelLevel ?? 0) > 50 ? "#16a34a" : (job.fuelLevel ?? 0) > 25 ? "#ca8a04" : "#dc2626", borderRadius: 8 }} />
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--g-text-muted)", marginTop: 4 }}>
                      <span>E</span><span>1/4</span><span>1/2</span><span>3/4</span><span>F</span>
                    </div>
                  </div>
                )}
                {job.scratchMap && (
                  <div className="g-card">
                    <div className="g-card-header">
                      <span className="g-card-title">Dents &amp; Scratches</span>
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={job.scratchMap} alt="Vehicle damage map" style={{ maxWidth: "100%", borderRadius: 8, border: "1px solid rgba(0,0,0,0.08)" }} />
                    <div style={{ fontSize: 11, color: "var(--g-text-muted)", marginTop: 6 }}>
                      <span style={{ color: "var(--st-red)" }}>●</span> Dent &nbsp; <span style={{ color: "var(--g-brand-text)" }}>—</span> Scratch
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Sidebar actions */}
          <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
          <JobCardActions
            job={{ id: job.id, stage: job.stage, invoiced: !!invoice, vehicleId: job.vehicleId }}
            openLines={workItems.filter(i => !i.approved && !i.invoiced).map(i => ({ id: i.id, description: i.description }))}
            claims={claims.map(cl => ({ id: cl.id, label: `${cl.claim_number} · ${cl.description}` }))}
            components={(passport?.components ?? []).filter(cm => !cm.removed_at).map(cm => ({ id: cm.id, label: `${cm.position_code} · ${cm.component_name} (${cm.serial_number})` }))}
          />
          {canShare && job.stage !== "delivered" && job.stage !== "cancelled" && <ShareLinks kind="contractor_job" targetId={job.id} />}
          </div>
        </div>
      </main>
    </>
  )
}
