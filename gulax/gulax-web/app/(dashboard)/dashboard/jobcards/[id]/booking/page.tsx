import { getJobCard } from "@/lib/data/job-cards"
import { getWorkspace } from "@/lib/data/workspace"
import { notFound } from "next/navigation"
import { formatDate } from "@/lib/utils"
import { PrintButton } from "@/components/print-button"
import { buildPageMetadata } from "@/lib/seo"
import { equipmentType } from "@/lib/equipment-types"
import { formatMeter, hasFuelGauge, unitMeter, unitWords } from "@/lib/units"

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const detail = await getJobCard(id).catch(() => null)
  const title = detail?.job?.number
    ? `Booking Form ${detail.job.number}${detail.vehicle?.plate ? ` · ${detail.vehicle.plate}` : ""}`
    : "Vehicle Booking Form"
  return buildPageMetadata({
    title,
    description: "Printable vehicle check-in and intake booking checklist for workshop job cards.",
    index: false,
  })
}

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [detail, ws] = await Promise.all([getJobCard(id), getWorkspace()])
  if (!detail) notFound()
  const { job, vehicle: v, customer: c } = detail
  const words = unitWords(v?.industry ?? "cars"), type = equipmentType(v?.industry ?? "cars")
  const company = ws.company ? { name: ws.company.name, phone: null as string | null, email: null as string | null } : null // contact details live in Hudumika's company settings

  let checkinItems: Record<string, boolean> = {}
  try { if (job.checkinItems) checkinItems = JSON.parse(job.checkinItems) } catch { /* empty */ }

  return (
    <div style={{ background: "var(--g-bg)", minHeight: "100vh" }}>
      <div className="no-print" style={{ background: "white", padding: "12px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", boxShadow: "0 1px 3px rgba(0,0,0,0.08)", marginBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <a href={`/dashboard/jobcards/${id}`} style={{ color: "var(--g-text-muted)", textDecoration: "none", fontSize: 14 }}>← Job Card {job.number}</a>
        </div>
        <PrintButton label="Print" />
      </div>

      <div id="invoice-print" style={{ maxWidth: 760, margin: "0 auto 40px", background: "white", borderRadius: 12, boxShadow: "0 0 0 1px rgba(0,0,0,0.08)" }}>
        {/* Header */}
        <div style={{ background: "var(--g-blue)", color: "white", padding: "28px 40px", display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <div style={{ fontSize: 24, fontWeight: 800, fontFamily: "var(--font-heading)" }}>{company?.name}</div>
            {company?.phone && <div style={{ opacity: 0.85, fontSize: 13, marginTop: 4 }}>{company.phone}</div>}
            {company?.email && <div style={{ opacity: 0.85, fontSize: 13 }}>{company.email}</div>}
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 11, opacity: 0.7, textTransform: "uppercase", letterSpacing: 1 }}>{words.One} booking</div>
            <h1 style={{ fontSize: 22, fontWeight: 800, fontFamily: "var(--font-heading)", margin: 0 }}>{job.number}</h1>
            <div style={{ fontSize: 13, opacity: 0.85 }}>{formatDate(job.checkinAt!)}</div>
          </div>
        </div>

        {/* Client & Vehicle */}
        <div style={{ padding: "24px 40px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 32, borderBottom: "1px solid rgba(0,0,0,0.06)" }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "var(--g-text-muted)", marginBottom: 8 }}>Client Details</div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{c?.name ?? "Walk-in"}</div>
            {c?.phone && <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>{c.phone}</div>}
            {c?.email && <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>{c.email}</div>}
            {job.insuranceCompany && <div style={{ fontSize: 13, marginTop: 8 }}><strong>Insurance:</strong> {job.insuranceCompany}</div>}
            {job.insuranceExpiry && <div style={{ fontSize: 13 }}><strong>Expiry:</strong> {formatDate(new Date(job.insuranceExpiry * 1000))}</div>}
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "var(--g-text-muted)", marginBottom: 8 }}>{words.One} details</div>
            <div style={{ fontWeight: 700, fontSize: 18, fontFamily: "var(--font-heading)", letterSpacing: 1 }}>{v?.plate}</div>
            <div style={{ fontSize: 14 }}>{[v?.make, v?.model].filter(Boolean).join(" ") || v?.assetName} {v?.year ?? ""}</div>
            {v?.color && <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>Color: {v.color}</div>}
            {v?.vin && v.vin !== v.plate && <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>{type.secondIdentifierLabel ?? "Serial number"}: {v.vin}</div>}
            {v?.site && <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>{type.locationLabel}: {v.site}</div>}
            {job.mileageIn && <div style={{ fontSize: 13 }}>{unitMeter(v?.industry, v?.meterType).label} in: <strong>{formatMeter(job.mileageIn, v?.industry, v?.meterType)}</strong></div>}
          </div>
        </div>

        {/* Fuel Level */}
        {job.fuelLevel !== null && hasFuelGauge(v?.industry) && (
          <div style={{ padding: "20px 40px", borderBottom: "1px solid rgba(0,0,0,0.06)" }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "var(--g-text-muted)", marginBottom: 12 }}>Fuel Level — {job.fuelLevel}%</div>
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              <div style={{ flex: 1, height: 20, background: "var(--g-hover)", borderRadius: 10, overflow: "hidden", border: "1px solid rgba(0,0,0,0.08)" }}>
                <div style={{ height: "100%", width: `${job.fuelLevel}%`, background: (job.fuelLevel ?? 0) > 50 ? "#3f434b" : (job.fuelLevel ?? 0) > 25 ? "#ca8a04" : "#dc2626", borderRadius: 10 }} />
              </div>
              <span style={{ fontWeight: 700, fontFamily: "var(--font-heading)", minWidth: 40 }}>{job.fuelLevel}%</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--g-text-muted)", marginTop: 4, paddingLeft: 4, paddingRight: 52 }}>
              <span>E</span><span>1/4</span><span>1/2</span><span>3/4</span><span>F</span>
            </div>
          </div>
        )}

        {/* Check-in Items */}
        {Object.keys(checkinItems).length > 0 && (
          <div style={{ padding: "20px 40px", borderBottom: "1px solid rgba(0,0,0,0.06)" }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "var(--g-text-muted)", marginBottom: 12 }}>Check-in items</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
              {Object.entries(checkinItems).map(([item, ok]) => (
                <div key={item} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                  <span style={{ color: ok ? "#3f434b" : "#dc2626", fontWeight: 700, fontSize: 15 }}>{ok ? "✓" : "✗"}</span>
                  <span style={{ color: ok ? "#1a1a1a" : "#9ca3af" }}>{item}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Vehicle Damage Map */}
        {job.scratchMap && (
          <div style={{ padding: "20px 40px", borderBottom: "1px solid rgba(0,0,0,0.06)" }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "var(--g-text-muted)", marginBottom: 12 }}>Condition (dents and scratches)</div>
            <div style={{ display: "flex", gap: 24, alignItems: "flex-start" }}>
              <img src={job.scratchMap} alt="Damage map" style={{ width: 160, borderRadius: 8, border: "1px solid rgba(0,0,0,0.08)" }} />
              <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>
                <div style={{ marginBottom: 6 }}><span style={{ color: "var(--st-red)" }}>● Red</span> = Dents</div>
                <div><span style={{ color: "var(--g-brand-text)" }}>— Blue</span> = Scratches</div>
              </div>
            </div>
          </div>
        )}

        {/* Description */}
        {job.description && (
          <div style={{ padding: "20px 40px", borderBottom: "1px solid rgba(0,0,0,0.06)" }}>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "var(--g-text-muted)", marginBottom: 8 }}>Customer Complaint</div>
            <div style={{ fontSize: 14 }}>{job.description}</div>
          </div>
        )}

        {/* Signature */}
        <div style={{ padding: "24px 40px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 40 }}>
          <div>
            <div style={{ fontSize: 12, color: "var(--g-text-muted)", marginBottom: 32 }}>Customer Signature</div>
            <div style={{ borderBottom: "1px solid #ccc", paddingBottom: 4 }}>&nbsp;</div>
            <div style={{ fontSize: 11, color: "var(--g-text-muted)", marginTop: 4 }}>Date: ____________________</div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: "var(--g-text-muted)", marginBottom: 32 }}>Received by</div>
            <div style={{ borderBottom: "1px solid #ccc", paddingBottom: 4 }}>&nbsp;</div>
            <div style={{ fontSize: 11, color: "var(--g-text-muted)", marginTop: 4 }}>Date: ____________________</div>
          </div>
        </div>

        <div style={{ background: "var(--g-hover)", padding: "16px 40px", borderTop: "1px solid rgba(0,0,0,0.06)", textAlign: "center", fontSize: 12, color: "var(--g-text-muted)" }}>
          {[company?.name, company?.phone].filter(Boolean).join(" · ")}
        </div>
      </div>

      <style>{`
        @media print {
          .no-print { display: none !important; }
          body { background: white; }
          #invoice-print { box-shadow: none; border-radius: 0; margin: 0; max-width: 100%; }
        }
      `}</style>
    </div>
  )
}
