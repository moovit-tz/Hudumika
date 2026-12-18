"use client"

import { useState } from "react"
import Link from "next/link"
import { ClipboardList, Gauge, Pencil, Plus, Calendar, Phone, Mail, Wrench, CalendarClock, MapPin, StickyNote } from "lucide-react"
import { ProfileHero, ProfileTabbedCard, ProfileSection, ProfileField } from "@/components/ui/entity-profile"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { getCarLogo } from "@/lib/car-images"
import { BODY_TYPES } from "@/lib/car-data"
import { UnitIcon } from "@/components/industry/unit-art"
import { equipmentType, formatSpec } from "@/lib/equipment-types"
import { formatMeter, isRoadVehicle, unitMeter, unitWords } from "@/lib/units"
import { formatDate } from "@/lib/utils"
import { DueNextPanel, ServiceCardsPanel } from "@/components/equipment/service-panels"
import type { ScheduleItem, ServiceCard } from "@/lib/data/equipment-service"
import type { YardVisitSummary, SyncedCustomerNote } from "@/lib/data/vehicles"

/** The vehicle's service record in Fleet & Equipment: undefined = couldn't be checked, null = none started yet. */
type ServiceRecordInfo = { assetId: string; industryKey: string; schedule: ScheduleItem[] | null; cards: ServiceCard[] | null } | null | undefined

type VehicleInfo = {
  id: string; plate: string; make: string; model: string; year: number | null; color: string | null
  vin: string | null; engineSize: string | null; fuelType: string; mileage: number | null; notes: string | null
  modelCode?: string | null; bodyType?: string | null; transmission?: string | null; steering?: string | null
  driveType?: string | null; manufactureMonth?: number | null; originCountry?: string | null
  industry: string; assetName: string | null; site: string | null; meterType: string | null; meter: number | null; specs: Record<string, unknown>
}
type OwnerInfo = { id: string; name: string; phone: string | null; email: string | null } | null
type VehicleJob = {
  id: string; number: string; status: string; stage: string; description: string | null
  mileageIn: number | null; checkinAt: string
}

const statusBadge: Record<string, string> = {
  pending: "g-badge-yellow", in_progress: "g-badge-blue", awaiting_parts: "g-badge-orange",
  completed: "g-badge-green", invoiced: "g-badge-gray", cancelled: "g-badge-red",
}

export function VehicleProfile({
  vehicle: v,
  customer: c,
  jobs,
  yardVisits = [],
  syncedNotes = [],
  serviceRecord,
  canManage = false,
}: {
  vehicle: VehicleInfo
  customer: OwnerInfo
  jobs: VehicleJob[]
  yardVisits?: YardVisitSummary[]
  syncedNotes?: SyncedCustomerNote[]
  serviceRecord?: ServiceRecordInfo
  canManage?: boolean
}) {
  const attention = serviceRecord?.schedule?.filter(i => ["overdue", "due"].includes(i.evaluated?.status)).length ?? 0
  const [tab, setTab] = useState("overview")
  const logo = getCarLogo(v.make)
  const bodyIcon = v.bodyType ? BODY_TYPES.find(b => b.id.toLowerCase() === v.bodyType?.toLowerCase())?.icon : null
  const type = equipmentType(v.industry), words = unitWords(v.industry), road = isRoadVehicle(v.industry), meter = unitMeter(v.industry, v.meterType)
  const newJob = `/dashboard/jobcards/new?vehicleId=${v.id}`
  const activeJob = jobs.find(j => ["pending", "in_progress", "awaiting_parts"].includes(j.status))
  const lastJob = jobs[0]

  return (
    <div className="g-prof-root">
      {/* One head card: back · breadcrumbs · search, identity + owner contact, live figures.
          Specs live only in the Specifications panel below, so nothing is shown twice. */}
      <ProfileHero
        crumb={v.plate}
        backHref="/dashboard/vehicles"
        backLabel={`All ${words.many}`}
        avatarIsLogo={Boolean(logo)}
        avatar={logo ? <img src={logo} alt={v.make} /> : <span>{road && v.make ? v.make[0] : <UnitIcon industry={v.industry} size={26} />}</span>}
        statusDot={activeJob ? "warn" : "active"}
        title={`${v.make} ${v.model}`.trim() || v.assetName || v.plate}
        status={{ label: activeJob ? activeJob.stage.replaceAll("_", " ") : "Ready", tone: activeJob ? "amber" : "green" }}
        tags={[v.plate]}
        subtitle={
          c ? (
            <span>Owner: <Link href={`/dashboard/customers/${c.id}`} className="g-link">{c.name}</Link></span>
          ) : (
            <span>No owner linked</span>
          )
        }
        meta={[
          ...(c?.phone ? [{ icon: <Phone size={13} />, label: c.phone, href: `tel:${c.phone}` }] : []),
          ...(c?.email ? [{ icon: <Mail size={13} />, label: c.email, href: `mailto:${c.email}` }] : []),
        ]}
        actions={
          <>
            <Link href={`/dashboard/vehicles/${v.id}/edit`} className="g-prof-act-btn">
              <Pencil size={13} /> Edit
            </Link>
            <DeleteRecordButton endpoint={`/api/vehicles/${v.id}`} doneHref="/dashboard/vehicles" confirmText={`Delete this ${words.one}?`} />
            <Link href={newJob} className="g-prof-act-btn is-primary">
              <Plus size={14} /> Open Job Card
            </Link>
          </>
        }
        kpis={[
          { label: meter.label, value: formatMeter(v.meter, v.industry, v.meterType), sub: "Last reading", icon: <Gauge size={14} /> },
          { label: "Service Visits", value: jobs.length, sub: jobs.length === 0 ? "No visits yet" : "All time", icon: <ClipboardList size={14} /> },
          { label: "Last Service", value: lastJob ? formatDate(new Date(lastJob.checkinAt)) : "None", sub: lastJob?.number ?? "No visit recorded", icon: <Calendar size={14} /> },
          { label: "Open Work", value: activeJob ? activeJob.number : "None", sub: activeJob ? activeJob.stage.replaceAll("_", " ") : "Nothing in the workshop", tone: activeJob ? "amber" : "default", icon: <Wrench size={14} /> },
        ]}
      />

      <ProfileTabbedCard
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "overview", label: "Overview & Specs", icon: <UnitIcon industry={v.industry} size={14} /> },
          { id: "history", label: "Service & Yard History", count: jobs.length + yardVisits.length, icon: <ClipboardList size={14} /> },
          { id: "plan", label: "Service Plan & Cards", ...(attention ? { count: attention } : {}), icon: <CalendarClock size={14} /> },
        ]}
      >
        {tab === "overview" && (
          <div className="g-prof-grid-2">
            <ProfileSection flat title="Specifications" icon={<UnitIcon industry={v.industry} size={15} />}>
              <div className="g-prof-fields">
                <ProfileField label="Year" value={v.year ? `${v.year}${v.manufactureMonth ? ` / ${String(v.manufactureMonth).padStart(2, "0")}` : ""}` : null} />
                {road ? <>
                  {v.modelCode && <ProfileField label="Model / Chassis Code" value={v.modelCode} />}
                  {v.bodyType && (
                    <ProfileField
                      label="Body Type"
                      value={
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          {bodyIcon && <img src={bodyIcon} alt="" style={{ width: 34, height: 14, objectFit: "contain" }} />}
                          <span>{v.bodyType}</span>
                        </span>
                      }
                    />
                  )}
                  <ProfileField label="Colour" value={v.color} />
                  <ProfileField label="Fuel Type" value={v.fuelType} />
                  {v.transmission && <ProfileField label="Transmission" value={v.transmission} />}
                  {(v.driveType || v.steering) && <ProfileField label="Drive / Steering" value={[v.driveType, v.steering].filter(Boolean).join(" · ")} />}
                  <ProfileField label="Engine Size" value={v.engineSize} />
                  {v.originCountry && <ProfileField label="Origin Market" value={v.originCountry} />}
                </> : <>
                  <ProfileField label={type.locationLabel} value={v.site} />
                  {type.specs.map(f => <ProfileField key={f.key} label={f.label} value={formatSpec(f, v.specs[f.key])} />)}
                </>}
                <div style={{ gridColumn: "1 / -1" }}>
                  <ProfileField label={type.secondIdentifierLabel ?? "Serial number"} value={v.vin} />
                </div>
                <div style={{ gridColumn: "1 / -1" }}>
                  <ProfileField label="Notes" value={v.notes} />
                </div>
              </div>
            </ProfileSection>

            <ProfileSection flat title="Recent Service Visits" icon={<ClipboardList size={15} />} padded={false}>
              {jobs.length === 0 ? (
                <div className="g-prof-empty">
                  <span>No service history recorded yet.</span>
                  <Link href={newJob} className="g-prof-act-btn is-primary">Open First Job Card</Link>
                </div>
              ) : (
                <div className="g-prof-table-wrap">
                  <table className="g-prof-table">
                    <thead>
                      <tr>
                        <th>Job #</th>
                        <th>Work</th>
                        <th>Status</th>
                        <th>Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {jobs.slice(0, 8).map(job => (
                        <tr key={job.id}>
                          <td><Link href={`/dashboard/jobcards/${job.id}`} className="g-link">{job.number}</Link></td>
                          <td style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{job.description ?? "—"}</td>
                          <td><span className={`g-badge ${statusBadge[job.status] ?? "g-badge-gray"}`}>{job.stage.replaceAll("_", " ")}</span></td>
                          <td className="g-td-sm">{formatDate(new Date(job.checkinAt))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </ProfileSection>
          </div>
        )}

      {tab === "history" && (
        <div style={{ display: "grid", gap: 16 }}>
          <ProfileSection flat title="Workshop Service History" icon={<ClipboardList size={15} />} padded={false}>
            {jobs.length === 0 ? (
              <div className="g-prof-empty">No service history yet.</div>
            ) : (
              <div className="g-prof-table-wrap">
                <table className="g-prof-table">
                  <thead>
                    <tr>
                      <th>Job #</th>
                      <th>Description</th>
                      <th>Status</th>
                      <th>{meter.label}</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.map(job => (
                      <tr key={job.id}>
                        <td><Link href={`/dashboard/jobcards/${job.id}`} className="g-link">{job.number}</Link></td>
                        <td style={{ maxWidth: 300, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{job.description ?? "—"}</td>
                        <td><span className={`g-badge ${statusBadge[job.status] ?? "g-badge-gray"}`}>{job.stage.replaceAll("_", " ")}</span></td>
                        <td>{formatMeter(job.mileageIn, v.industry, v.meterType)}</td>
                        <td className="g-td-sm">{formatDate(new Date(job.checkinAt))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ProfileSection>

          <div className="g-prof-grid-2">
            <ProfileSection flat title="Yard Visits & Movements" icon={<MapPin size={15} />} padded={false}>
              {yardVisits.length === 0 ? (
                <div className="g-prof-empty">No yard placements or washes recorded yet.</div>
              ) : (
                <div style={{ display: "grid", gap: 10, padding: 14 }}>
                  {yardVisits.map(yv => (
                    <div key={yv.id} style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--g-border)", background: "var(--g-field-bg, var(--g-hover))" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <Link href={`/dashboard/yard/visits/${yv.id}`} className="g-link" style={{ fontWeight: 700, fontSize: 13 }}>
                          {yv.visitNumber} · {[yv.branchName, yv.spaceCode ? `${yv.spaceCode}${yv.spaceZone ? ` (${yv.spaceZone})` : ""}` : null].filter(Boolean).join(" · ") || "Yard"}
                        </Link>
                        <span className="g-badge g-badge-blue" style={{ textTransform: "capitalize" }}>{yv.status.replaceAll("_", " ")}</span>
                      </div>
                      <div className="g-td-sm" style={{ marginTop: 4 }}>
                        {yv.arrivedAt ? `Arrived ${formatDate(new Date(yv.arrivedAt))}` : yv.expectedAt ? `Expected ${formatDate(new Date(yv.expectedAt))}` : ""}
                        {yv.sizeClass ? ` · Type: ${yv.sizeClass}` : ""}
                        {yv.jobReference ? <> · Job <Link href={`/dashboard/jobcards/${yv.jobCardId}`} className="g-link">{yv.jobReference}</Link></> : null}
                      </div>
                      {yv.movements.length > 0 && (
                        <ul style={{ margin: "6px 0 0", paddingLeft: 16, display: "grid", gap: 3, fontSize: 12, color: "var(--g-text-muted)" }}>
                          {yv.movements.slice(0, 4).map(m => (
                            <li key={m.id}>
                              <strong style={{ color: "var(--g-text)" }}>{m.fromCode ? `${m.fromCode} → ${m.toCode ?? "Off site"}` : `Placed ${m.toCode ?? ""}`}</strong>
                              {m.notes ? ` · ${m.notes}` : ""}
                              {m.movedByName ? ` (${m.movedByName})` : ""}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </ProfileSection>

            <ProfileSection flat title="Hudumika Customer Notes" icon={<StickyNote size={15} />} padded={false}>
              {syncedNotes.length === 0 ? (
                <div className="g-prof-empty">No synced Hudumika customer or yard notes yet.</div>
              ) : (
                <div style={{ display: "grid", gap: 10, padding: 14 }}>
                  {syncedNotes.map(n => (
                    <div key={n.id} style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--g-border)", background: "var(--g-field-bg, var(--g-hover))" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <strong style={{ fontSize: 13, color: "var(--g-text)" }}>{n.title || "Customer Note"}</strong>
                        <span className="g-td-sm">{formatDate(new Date(n.updatedAt))}</span>
                      </div>
                      {n.content && (
                        <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--g-text-muted)", whiteSpace: "pre-line", lineHeight: 1.4 }}>{n.content}</p>
                      )}
                      {n.authorName && (
                        <div className="g-td-sm" style={{ marginTop: 4 }}>By {n.authorName} · {n.visibility}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </ProfileSection>
          </div>
        </div>
      )}
      {tab === "plan" && (
        serviceRecord === undefined ? (
          <div className="g-prof-empty">The service record couldn&apos;t be loaded right now.</div>
        ) : serviceRecord === null ? (
          <div className="g-prof-empty" style={{ display: "grid", gap: 10, justifyItems: "center", textAlign: "center" }}>
            <span>
              No service record yet. Start one to track what&apos;s due next (oil, brakes, tyres…), signed service cards,
              fitted parts and lifetime cost.
            </span>
            {canManage
              ? <Link href={`/dashboard/assets/new?vehicle=${v.id}`} className="g-prof-act-btn is-primary"><Plus size={14} /> Start service record</Link>
              : <span className="g-td-sm">A workshop owner or admin can start it.</span>}
          </div>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            <div className="g-prof-grid-2">
              <DueNextPanel assetId={serviceRecord.assetId} items={serviceRecord.schedule} canStart={canManage} industryKey={serviceRecord.industryKey} compact />
              <ServiceCardsPanel assetId={serviceRecord.assetId} cards={serviceRecord.cards} compact />
            </div>
            <Link href={`/dashboard/assets/${serviceRecord.assetId}`} className="g-link" style={{ justifySelf: "start", fontSize: 13 }}>
              Open the full service record: components, meter readings, fuel and lifetime cost
            </Link>
          </div>
        )
      )}
      </ProfileTabbedCard>
    </div>
  )
}
