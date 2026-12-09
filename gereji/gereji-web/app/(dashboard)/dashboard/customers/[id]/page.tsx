import "./customer.css"
import { getCustomer } from "@/lib/data/customers"
import { listVehicles } from "@/lib/data/vehicles"
import { listJobCards } from "@/lib/data/job-cards"
import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { ArrowLeft, Mail, Phone, MapPin, FileText, Car, ClipboardList, Plus, Pencil } from "lucide-react"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import Link from "next/link"
import { formatDate } from "@/lib/utils"
import { CAR_LOGO_MAP } from "@/lib/car-images"

const STATUS_LABEL: Record<string, string> = {
  pending:        "Pending",
  in_progress:    "In Progress",
  awaiting_parts: "Awaiting Parts",
  completed:      "Completed",
  invoiced:       "Invoiced",
  cancelled:      "Cancelled",
}
const STATUS_CLASS: Record<string, string> = {
  pending:        "g-badge g-badge-gray",
  in_progress:    "g-badge g-badge-blue",
  awaiting_parts: "g-badge g-badge-orange",
  completed:      "g-badge g-badge-green",
  invoiced:       "g-badge g-badge-gray",
  cancelled:      "g-badge g-badge-red",
}

export default async function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const customer = await getCustomer(id)
  if (!customer) notFound()

  const [customerVehicles, jobs] = await Promise.all([listVehicles({ customerId: id }), listJobCards({ customerId: id })])
  const recentJobs = jobs.slice(0, 20).map(j => ({ job: j, vehicle: { plate: j.plate, make: j.make, model: j.model } }))

  const initials = customer.name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2)

  return (
    <>
      <Header title={customer.name} />
      <main className="g-main">

        {/* ── Back link ──────────────────────────────────────────────── */}
        <Link href="/dashboard/customers" className="g-btn g-btn-ghost g-btn-sm cust-back">
          <ArrowLeft size={14} /> Back to Customers
        </Link>

        {/* ── Hero banner ────────────────────────────────────────────── */}
        <div className="cust-hero">
          <div className="cust-hero-content">
            <div className="cust-avatar">{initials}</div>
            <div className="cust-hero-info">
              <h1 className="cust-hero-name">{customer.name}</h1>
              <p className="cust-hero-since">Customer since {customer.createdAt ? formatDate(customer.createdAt) : "—"}</p>
              <div className="cust-hero-stats">
                <span className="cust-stat">
                  <Car size={13} /> {customerVehicles.length} {customerVehicles.length === 1 ? "Vehicle" : "Vehicles"}
                </span>
                <span className="cust-stat-div" />
                <span className="cust-stat">
                  <ClipboardList size={13} /> {recentJobs.length} Job{recentJobs.length !== 1 ? "s" : ""}
                </span>
                {customer.email && (
                  <>
                    <span className="cust-stat-div" />
                    <span className="cust-stat"><Mail size={13} /> {customer.email}</span>
                  </>
                )}
                {customer.phone && (
                  <>
                    <span className="cust-stat-div" />
                    <span className="cust-stat"><Phone size={13} /> {customer.phone}</span>
                  </>
                )}
              </div>
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <Link href={`/dashboard/customers/${customer.id}/edit`} className="g-btn g-btn-ghost g-btn-sm"><Pencil size={13} /> Edit</Link>
              <DeleteRecordButton endpoint={`/api/customers/${customer.id}`} label="Archive" doneHref="/dashboard/customers"
                confirmText="Archive this customer? Invoices and history are kept." />
              <Link href={`/dashboard/vehicles/new`} className="cust-hero-cta">
                <Plus size={14} /> Add Vehicle
              </Link>
            </div>
          </div>
        </div>

        {/* ── Body grid ──────────────────────────────────────────────── */}
        <div className="cust-body">

          {/* Left: contact + notes */}
          <aside className="cust-sidebar">
            <div className="g-card cust-contact-card">
              <div className="cust-card-title">Contact Details</div>
              <div className="cust-contact-rows">
                {customer.email ? (
                  <div className="cust-contact-row">
                    <span className="cust-contact-icon"><Mail size={14} /></span>
                    <div>
                      <div className="cust-contact-label">Email</div>
                      <a href={`mailto:${customer.email}`} className="cust-contact-val cust-link">{customer.email}</a>
                    </div>
                  </div>
                ) : null}
                {customer.phone ? (
                  <div className="cust-contact-row">
                    <span className="cust-contact-icon"><Phone size={14} /></span>
                    <div>
                      <div className="cust-contact-label">Phone</div>
                      <a href={`tel:${customer.phone}`} className="cust-contact-val cust-link">{customer.phone}</a>
                    </div>
                  </div>
                ) : null}
                {customer.address ? (
                  <div className="cust-contact-row">
                    <span className="cust-contact-icon"><MapPin size={14} /></span>
                    <div>
                      <div className="cust-contact-label">Address</div>
                      <div className="cust-contact-val">{customer.address}</div>
                    </div>
                  </div>
                ) : null}
                {!customer.email && !customer.phone && !customer.address && (
                  <div className="cust-empty-small">No contact details</div>
                )}
              </div>
            </div>

            {customer.notes && (
              <div className="g-card cust-notes-card">
                <div className="cust-card-title"><FileText size={14} /> Notes</div>
                <p className="cust-notes-body">{customer.notes}</p>
              </div>
            )}
          </aside>

          {/* Right: vehicles + jobs */}
          <div className="cust-content">

            {/* Vehicles */}
            <div className="g-card cust-section-card">
              <div className="cust-section-head">
                <span className="cust-card-title"><Car size={15} /> Vehicles <span className="cust-count">{customerVehicles.length}</span></span>
                <Link href="/dashboard/vehicles/new" className="g-btn g-btn-outline g-btn-sm">
                  <Plus size={13} /> Add
                </Link>
              </div>
              {customerVehicles.length === 0 ? (
                <div className="cust-empty">
                  <Car size={32} className="cust-empty-icon" />
                  <div className="cust-empty-text">No vehicles linked to this customer yet.</div>
                  <Link href="/dashboard/vehicles/new" className="g-btn g-btn-primary g-btn-sm">Add First Vehicle</Link>
                </div>
              ) : (
                <div className="cust-vehicle-grid">
                  {customerVehicles.map(v => {
                    const logo = CAR_LOGO_MAP[v.make]
                    return (
                      <Link key={v.id} href={`/dashboard/vehicles/${v.id}`} className="cust-vehicle-card">
                        <div className="cust-vehicle-logo-wrap">
                          {logo
                            ? <img src={logo} alt={v.make} className="cust-vehicle-logo" />
                            : <Car size={28} className="cust-vehicle-icon" />
                          }
                        </div>
                        <div className="cust-vehicle-info">
                          <div className="cust-vehicle-plate">{v.plate}</div>
                          <div className="cust-vehicle-model">{v.make} {v.model}{v.year ? ` · ${v.year}` : ""}</div>
                          {v.color && <div className="cust-vehicle-color">{v.fuelType} · {v.color}</div>}
                        </div>
                        <ArrowLeft size={14} className="cust-vehicle-arrow" />
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Recent Jobs */}
            <div className="g-card cust-section-card">
              <div className="cust-section-head">
                <span className="cust-card-title"><ClipboardList size={15} /> Service History <span className="cust-count">{recentJobs.length}</span></span>
              </div>
              {recentJobs.length === 0 ? (
                <div className="cust-empty">
                  <ClipboardList size={32} className="cust-empty-icon" />
                  <div className="cust-empty-text">No service history yet.</div>
                </div>
              ) : (
                <div className="g-table-wrap">
                  <table className="g-table cust-jobs-table">
                    <thead>
                      <tr>
                        <th>Job #</th>
                        <th>Vehicle</th>
                        <th>Description</th>
                        <th>Status</th>
                        <th>Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentJobs.map(({ job, vehicle: v }) => (
                        <tr key={job.id}>
                          <td>
                            <Link href={`/dashboard/jobcards/${job.id}`} className="cust-job-num">
                              {job.number}
                            </Link>
                          </td>
                          <td>
                            <span className="cust-job-plate">{v?.plate ?? "—"}</span>
                            <span className="cust-job-model">{v?.make} {v?.model}</span>
                          </td>
                          <td className="cust-job-desc">{job.description ? job.description.slice(0, 60) + (job.description.length > 60 ? "…" : "") : <span className="cust-muted">—</span>}</td>
                          <td>
                            <span className={STATUS_CLASS[job.status] ?? "g-badge g-badge-gray"}>
                              {STATUS_LABEL[job.status] ?? job.status}
                            </span>
                          </td>
                          <td className="cust-job-date">{formatDate(job.checkinAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </>
  )
}
