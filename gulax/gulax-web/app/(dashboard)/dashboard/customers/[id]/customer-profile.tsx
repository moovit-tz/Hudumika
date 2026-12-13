"use client"

import { useState } from "react"
import Link from "next/link"
import {
  Mail, Phone, MapPin, Car, ClipboardList, Plus, Pencil, FileText, ArrowUpRight, UserCheck,
} from "lucide-react"
import { ProfileHero, ProfileTabs, ProfileSection, ProfileField } from "@/components/ui/entity-profile"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { CAR_LOGO_MAP } from "@/lib/car-images"
import { formatDate } from "@/lib/utils"

type CustomerInfo = {
  id: string; name: string; email: string | null; phone: string | null
  address: string | null; notes: string | null; createdAt: string | null
}
type VehicleItem = {
  id: string; plate: string; make: string; model: string; year: number | null; color: string | null; fuelType: string
}
type JobRow = {
  id: string; number: string; status: string; description: string | null; checkinAt: string
  plate: string | null; make: string | null; model: string | null
}

const STATUS_LABEL: Record<string, string> = {
  pending: "Pending", in_progress: "In Progress", awaiting_parts: "Awaiting Parts",
  completed: "Completed", invoiced: "Invoiced", cancelled: "Cancelled",
}
const STATUS_CLASS: Record<string, string> = {
  pending: "g-badge g-badge-gray", in_progress: "g-badge g-badge-blue", awaiting_parts: "g-badge g-badge-orange",
  completed: "g-badge g-badge-green", invoiced: "g-badge g-badge-gray", cancelled: "g-badge g-badge-red",
}

export function CustomerProfile({
  customer,
  vehicles,
  jobs,
}: {
  customer: CustomerInfo
  vehicles: VehicleItem[]
  jobs: JobRow[]
}) {
  const [tab, setTab] = useState("overview")
  const initials = customer.name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2) || "C"
  const activeJobs = jobs.filter(j => ["pending", "in_progress", "awaiting_parts"].includes(j.status)).length
  const completedJobs = jobs.filter(j => ["completed", "invoiced"].includes(j.status)).length

  return (
    <div className="g-prof-root">
      <ProfileHero
        backHref="/dashboard/customers"
        backLabel="All Customers"
        avatar={<span>{initials}</span>}
        statusDot="active"
        title={customer.name}
        status={{ label: activeJobs > 0 ? "Active Workshop Visit" : "Active Account", tone: "green" }}
        tags={[`${vehicles.length} Vehicle${vehicles.length === 1 ? "" : "s"}`]}
        subtitle={
          <>
            <span>Customer since <strong>{customer.createdAt ? formatDate(customer.createdAt) : "—"}</strong></span>
            {customer.notes && <><span>·</span><span>Notes recorded</span></>}
          </>
        }
        meta={[
          ...(customer.phone ? [{ icon: <Phone size={13} />, label: customer.phone, href: `tel:${customer.phone}` }] : []),
          ...(customer.email ? [{ icon: <Mail size={13} />, label: customer.email, href: `mailto:${customer.email}` }] : []),
          ...(customer.address ? [{ icon: <MapPin size={13} />, label: customer.address }] : []),
        ]}
        actions={
          <>
            <Link href={`/dashboard/customers/${customer.id}/edit`} className="g-prof-act-btn">
              <Pencil size={13} /> Edit
            </Link>
            <DeleteRecordButton
              endpoint={`/api/customers/${customer.id}`}
              label="Archive"
              doneHref="/dashboard/customers"
              confirmText="Archive this customer? Invoices and history are kept."
            />
            <Link href="/dashboard/vehicles/new" className="g-prof-act-btn is-primary">
              <Plus size={14} /> Add Vehicle
            </Link>
            <Link href={`/dashboard/bookings?action=new&customerId=${customer.id}`} className="g-prof-act-btn">
              <ClipboardList size={14} /> Book for customer
            </Link>
          </>
        }
        kpis={[
          { label: "Registered Vehicles", value: vehicles.length, sub: "Linked fleet", icon: <Car size={14} /> },
          { label: "Total Jobs", value: jobs.length, sub: "Lifetime work orders", icon: <ClipboardList size={14} /> },
          { label: "Active Jobs", value: activeJobs, sub: activeJobs > 0 ? "In workshop" : "None active", tone: activeJobs > 0 ? "amber" : "default", icon: <UserCheck size={14} /> },
          { label: "Completed", value: completedJobs, sub: "Settled / Done", tone: completedJobs > 0 ? "green" : "default" },
        ]}
      />

      <ProfileTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "overview", label: "Overview", icon: <UserCheck size={14} /> },
          { id: "vehicles", label: "Vehicles", count: vehicles.length, icon: <Car size={14} /> },
          { id: "history", label: "Service History", count: jobs.length, icon: <ClipboardList size={14} /> },
        ]}
      />

      {tab === "overview" && (
        <div className="g-prof-grid-2">
          <div style={{ display: "grid", gap: 16 }}>
            <ProfileSection title="Contact & Account Profile" icon={<UserCheck size={15} />}>
              <div className="g-prof-fields">
                <ProfileField label="Full Name" value={customer.name} />
                <ProfileField label="Member Since" value={customer.createdAt ? formatDate(customer.createdAt) : null} />
                <ProfileField
                  label="Phone"
                  value={customer.phone ? <a href={`tel:${customer.phone}`} className="g-link">{customer.phone}</a> : null}
                />
                <ProfileField
                  label="Email"
                  value={customer.email ? <a href={`mailto:${customer.email}`} className="g-link">{customer.email}</a> : null}
                />
                <div style={{ gridColumn: "1 / -1" }}>
                  <ProfileField label="Address" value={customer.address} />
                </div>
              </div>
            </ProfileSection>

            <ProfileSection title="Notes" icon={<FileText size={15} />}>
              <p style={{ margin: 0, fontSize: 13.5, color: customer.notes ? "var(--g-text)" : "var(--g-text-muted)", lineHeight: 1.55 }}>
                {customer.notes || "No internal notes added for this customer."}
              </p>
            </ProfileSection>
          </div>

          <div style={{ display: "grid", gap: 16 }}>
            <ProfileSection
              title={`Vehicles (${vehicles.length})`}
              icon={<Car size={15} />}
              padded={false}
              action={
                <Link href="/dashboard/vehicles/new" className="g-prof-act-btn">
                  <Plus size={13} /> Add
                </Link>
              }
            >
              {vehicles.length === 0 ? (
                <div className="g-prof-empty">
                  <span>No vehicles linked to this customer yet.</span>
                  <Link href="/dashboard/vehicles/new" className="g-prof-act-btn is-primary">Add First Vehicle</Link>
                </div>
              ) : (
                <div className="g-prof-list">
                  {vehicles.map(v => {
                    const logo = CAR_LOGO_MAP[v.make]
                    return (
                      <Link key={v.id} href={`/dashboard/vehicles/${v.id}`} className="g-prof-list-row">
                        <div className="g-prof-list-main">
                          <span className="g-prof-avatar is-logo" style={{ width: 38, height: 38, borderRadius: 10 }}>
                            {logo ? <img src={logo} alt={v.make} style={{ width: 22, height: 22 }} /> : <Car size={18} />}
                          </span>
                          <div className="g-prof-list-text">
                            <span className="g-prof-list-title">{v.plate} · {v.make} {v.model}</span>
                            <span className="g-prof-list-sub">{[v.year, v.fuelType, v.color].filter(Boolean).join(" · ")}</span>
                          </div>
                        </div>
                        <ArrowUpRight size={15} style={{ color: "var(--g-text-muted)", flexShrink: 0 }} />
                      </Link>
                    )
                  })}
                </div>
              )}
            </ProfileSection>
          </div>
        </div>
      )}

      {tab === "vehicles" && (
        <ProfileSection
          title={`Registered Vehicles (${vehicles.length})`}
          icon={<Car size={15} />}
          padded={false}
          action={
            <Link href="/dashboard/vehicles/new" className="g-prof-act-btn is-primary">
              <Plus size={13} /> Add Vehicle
            </Link>
          }
        >
          {vehicles.length === 0 ? (
            <div className="g-prof-empty">
              <span>No vehicles registered for this customer.</span>
            </div>
          ) : (
            <div className="g-prof-list">
              {vehicles.map(v => {
                const logo = CAR_LOGO_MAP[v.make]
                return (
                  <Link key={v.id} href={`/dashboard/vehicles/${v.id}`} className="g-prof-list-row">
                    <div className="g-prof-list-main">
                      <span className="g-prof-avatar is-logo" style={{ width: 40, height: 40, borderRadius: 10 }}>
                        {logo ? <img src={logo} alt={v.make} style={{ width: 24, height: 24 }} /> : <Car size={18} />}
                      </span>
                      <div className="g-prof-list-text">
                        <span className="g-prof-list-title">{v.plate}</span>
                        <span className="g-prof-list-sub">{v.make} {v.model}{v.year ? ` · ${v.year}` : ""}{v.color ? ` · ${v.color}` : ""}</span>
                      </div>
                    </div>
                    <span className="g-prof-tag">{v.fuelType}</span>
                  </Link>
                )
              })}
            </div>
          )}
        </ProfileSection>
      )}

      {tab === "history" && (
        <ProfileSection title={`Service History (${jobs.length})`} icon={<ClipboardList size={15} />} padded={false}>
          {jobs.length === 0 ? (
            <div className="g-prof-empty">No job cards recorded for this customer yet.</div>
          ) : (
            <div className="g-prof-table-wrap">
              <table className="g-prof-table">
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
                  {jobs.map(j => (
                    <tr key={j.id}>
                      <td><Link href={`/dashboard/jobcards/${j.id}`} className="g-link">{j.number}</Link></td>
                      <td><strong>{j.plate ?? "—"}</strong> <span className="g-td-sm">{[j.make, j.model].filter(Boolean).join(" ")}</span></td>
                      <td style={{ maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{j.description ?? "—"}</td>
                      <td><span className={STATUS_CLASS[j.status] ?? "g-badge g-badge-gray"}>{STATUS_LABEL[j.status] ?? j.status}</span></td>
                      <td className="g-td-sm">{formatDate(j.checkinAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ProfileSection>
      )}
    </div>
  )
}
