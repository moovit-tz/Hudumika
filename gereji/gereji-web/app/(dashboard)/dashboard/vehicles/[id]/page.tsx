import { getVehicle } from "@/lib/data/vehicles"
import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { ArrowLeft, ClipboardList, Pencil } from "lucide-react"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import Link from "next/link"
import { formatDate } from "@/lib/utils"

const statusBadge: Record<string, string> = {
  pending: "g-badge-yellow", in_progress: "g-badge-blue", awaiting_parts: "g-badge-yellow", completed: "g-badge-green",
  invoiced: "g-badge-gray", cancelled: "g-badge-red",
}

export default async function VehicleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const detail = await getVehicle(id)
  if (!detail) notFound()
  const { vehicle: v, customer: c, jobs } = detail

  return (
    <>
      <Header title={`${v.plate} · ${v.make} ${v.model}`} />
      <main className="g-main">
        <Link href="/dashboard/vehicles" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 20, display: "inline-flex" }}>
          <ArrowLeft size={14} /> Back to Vehicles
        </Link>

        <div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 20, alignItems: "start" }}>
          <div className="g-card">
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontFamily: "monospace", fontSize: 22, fontWeight: 800, letterSpacing: 2, color: "var(--g-brand-text)", marginBottom: 4 }}>{v.plate}</div>
              <div style={{ fontWeight: 600, fontSize: 16 }}>{v.make} {v.model}</div>
              <div style={{ color: "var(--g-text-muted)", fontSize: 13 }}>{v.year} · {v.color}</div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 14 }}>
              <div><span style={{ color: "var(--g-text-muted)" }}>Fuel: </span><span className="g-badge g-badge-gray">{v.fuelType}</span></div>
              {v.engineSize && <div><span style={{ color: "var(--g-text-muted)" }}>Engine: </span>{v.engineSize}</div>}
              {v.mileage && <div><span style={{ color: "var(--g-text-muted)" }}>Mileage: </span>{v.mileage.toLocaleString()} km</div>}
              {v.vin && <div><span style={{ color: "var(--g-text-muted)" }}>VIN: </span><span style={{ fontFamily: "monospace", fontSize: 12 }}>{v.vin}</span></div>}
              {c && (
                <div style={{ paddingTop: 10, borderTop: "1px solid rgba(0,0,0,0.06)" }}>
                  <div style={{ color: "var(--g-text-muted)", marginBottom: 4 }}>Owner</div>
                  <Link href={`/dashboard/customers/${c.id}`} style={{ fontWeight: 600, color: "var(--g-brand-text)" }}>{c.name}</Link>
                  {c.phone && <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>{c.phone}</div>}
                </div>
              )}
            </div>
            <div style={{ marginTop: 16 }}>
              <Link href={`/dashboard/jobcards/new`} className="g-btn g-btn-primary" style={{ width: "100%", justifyContent: "center" }}>
                + Open Job Card
              </Link>
              <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                <Link href={`/dashboard/vehicles/${v.id}/edit`} className="g-btn g-btn-ghost g-btn-sm"><Pencil size={13} /> Edit</Link>
                <DeleteRecordButton endpoint={`/api/vehicles/${v.id}`} doneHref="/dashboard/vehicles" confirmText="Delete this vehicle?" />
              </div>
            </div>
          </div>

          <div className="g-card">
            <div className="g-card-header">
              <span className="g-card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}><ClipboardList size={15} /> Service History ({jobs.length})</span>
            </div>
            {jobs.length === 0 ? (
              <div style={{ color: "var(--g-text-muted)", fontSize: 14, padding: "20px 0", textAlign: "center" }}>
                No service history yet
              </div>
            ) : (
              <table className="g-table">
                <thead><tr><th>Job #</th><th>Description</th><th>Status</th><th>Mileage In</th><th>Date</th></tr></thead>
                <tbody>
                  {jobs.map(job => (
                    <tr key={job.id}>
                      <td><Link href={`/dashboard/jobcards/${job.id}`} style={{ color: "var(--g-brand-text)", fontWeight: 600 }}>{job.number}</Link></td>
                      <td style={{ color: "var(--g-text-muted)", maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{job.description ?? "—"}</td>
                      <td><span className={`g-badge ${statusBadge[job.status]}`}>{job.stage.replace("_", " ")}</span></td>
                      <td>{job.mileageIn ? `${job.mileageIn.toLocaleString()} km` : "—"}</td>
                      <td style={{ fontSize: 12, color: "var(--g-text-muted)" }}>{formatDate(new Date(job.checkinAt))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </main>
    </>
  )
}
