import "server-only"
import { hudumika } from "@/lib/hudumika/client"
import { uiStatus, ACTIVE_STAGES, type JobStatus } from "./job-status"

/** Hudumika's finance_vehicle_records via /v1/gulax/vehicles. */
type ApiVehicle = {
  id: string; customer_id: string | null; registration: string; make: string | null; model: string | null
  year: number | null; vin: string | null; mileage: number | null; color: string | null; notes: string | null
  fuel_type: string | null; engine_size: string | null;
  model_code?: string | null; body_type?: string | null; transmission?: string | null;
  steering?: string | null; drive_type?: string | null; manufacture_month?: number | null;
  origin_country?: string | null;
  created_at: string; updated_at: string
  customer_name?: string | null; customer_phone?: string | null; job_count?: number; last_visit_at?: string | null
  industry_key?: string; asset_id?: string | null; asset_name?: string | null; permanent_code?: string | null; meter_type?: string | null
  current_meter?: number | null; station_name?: string | null; specialist_meta?: { specs?: Record<string, unknown> } | null
}

export type Vehicle = {
  id: string; plate: string; make: string; model: string; year: number | null; color: string | null
  vin: string | null; engineSize: string | null; fuelType: string; mileage: number | null; notes: string | null
  modelCode: string | null; bodyType: string | null; transmission: string | null; steering: string | null
  driveType: string | null; manufactureMonth: number | null; originCountry: string | null
  customerId: string | null; createdAt: string
  /** Which industry it belongs to; the rest comes from its equipment record, when it has one. */
  industry: string; assetId: string | null; assetName: string | null; code: string | null; site: string | null
  meterType: string | null; meter: number | null; specs: Record<string, unknown>
}

export const toVehicle = (v: ApiVehicle): Vehicle => ({
  industry: v.industry_key ?? "cars", assetId: v.asset_id ?? null, assetName: v.asset_name ?? null, code: v.permanent_code ?? null, site: v.station_name ?? null,
  meterType: v.meter_type ?? null, meter: v.current_meter ?? v.mileage, specs: v.specialist_meta?.specs ?? {},
  id: v.id, plate: v.registration, make: v.make ?? "", model: v.model ?? "", year: v.year, color: v.color,
  vin: v.vin, engineSize: v.engine_size, fuelType: v.fuel_type ?? "Petrol", mileage: v.mileage, notes: v.notes,
  modelCode: v.model_code ?? null, bodyType: v.body_type ?? null, transmission: v.transmission ?? null,
  steering: v.steering ?? null, driveType: v.drive_type ?? null, manufactureMonth: v.manufacture_month ?? null,
  originCountry: v.origin_country ?? null,
  customerId: v.customer_id, createdAt: v.created_at,
})

export type VehicleListItem = Vehicle & {
  customerName: string | null; customerPhone: string | null
  jobCount: number; lastServiceSec: number | null; activeJobStatus: JobStatus | null
}

/** One thing the workshop services. Equipment that has never had a job has no vehicle record yet: `recordId` is null and `id` is its equipment id. */
export type UnitListItem = VehicleListItem & { recordId: string | null; href: string; newJobHref: string }

/** Vehicles and registered equipment together, for screens that list everything the workshop services. */
export async function listUnits(opts: { q?: string; customerId?: string; industry?: string } = {}): Promise<UnitListItem[]> {
  const rows = await fetchVehicles(opts, true)
  return rows.map(v => {
    const recordId = v.id || null
    const id = recordId ?? v.assetId!
    return { ...v, id, recordId, href: recordId ? `/dashboard/vehicles/${id}` : `/dashboard/assets/${id}`, newJobHref: `/dashboard/jobcards/new?${recordId ? "vehicleId" : "assetId"}=${id}` }
  })
}

export const listVehicles = (opts: { q?: string; customerId?: string; industry?: string } = {}) => fetchVehicles(opts, false)

async function fetchVehicles(opts: { q?: string; customerId?: string; industry?: string }, equipment: boolean): Promise<VehicleListItem[]> {
  const [{ vehicles }, active] = await Promise.all([
    hudumika.get<{ vehicles: ApiVehicle[] }>("/v1/gulax/vehicles", { q: opts.q, customer_id: opts.customerId, industry: opts.industry, include_equipment: equipment ? "true" : undefined, limit: 500 }),
    hudumika.get<{ jobCards: { vehicle_id: string; status: string; invoice_id: string | null }[] }>("/v1/gulax/job-cards", { status: ACTIVE_STAGES.join(","), limit: 500 }),
  ])
  const activeByVehicle = new Map(active.jobCards.map(j => [j.vehicle_id, uiStatus(j.status, !!j.invoice_id)]))
  return vehicles.map(v => ({
    ...toVehicle(v),
    customerName: v.customer_name ?? null,
    customerPhone: v.customer_phone ?? null,
    jobCount: v.job_count ?? 0,
    lastServiceSec: v.last_visit_at ? Math.floor(new Date(v.last_visit_at).getTime() / 1000) : null,
    activeJobStatus: activeByVehicle.get(v.id) ?? null,
  }))
}

export type YardMovement = {
  id: string
  movedAt: string
  fromCode: string | null
  toCode: string | null
  toZone: string | null
  movedByName: string | null
  notes: string | null
}

export type YardVisitSummary = {
  id: string
  visitNumber: string
  branchId: string
  branchName: string | null
  spaceCode: string | null
  spaceZone: string | null
  spaceType: string | null
  status: string
  sizeClass: string | null
  nextAction: string | null
  arrivedAt: string | null
  collectedAt: string | null
  expectedAt: string | null
  jobCardId: string | null
  jobReference: string | null
  washesTotal: number
  movements: YardMovement[]
}

export type SyncedCustomerNote = {
  id: string
  title: string | null
  content: string | null
  visibility: string
  authorName: string | null
  createdAt: string
  updatedAt: string
}

export type VehicleDetail = {
  vehicle: Vehicle
  customer: { id: string; name: string; phone: string | null; email: string | null } | null
  jobs: { id: string; number: string; status: JobStatus; stage: string; description: string | null; mileageIn: number | null; checkinAt: string }[]
  yardVisits: YardVisitSummary[]
  syncedNotes: SyncedCustomerNote[]
}

export async function getVehicle(id: string): Promise<VehicleDetail | null> {
  try {
    const res = await hudumika.get<{
      vehicle: ApiVehicle
      asset?: { id: string; name: string; permanent_code: string; meter_type: string; current_meter: number; station_name: string | null; specialist_meta: { specs?: Record<string, unknown> } | null } | null
      customer: { id: string; name: string; phone: string | null; email: string | null } | null
      jobCards: { id: string; number: string; status: string; reported_fault: string; received_at: string; invoice_id: string | null; mileage_in?: number | null }[]
      yardVisits?: {
        id: string; visit_number: string; branch_id: string; branch_name: string | null
        space_code: string | null; space_zone: string | null; space_type: string | null
        status: string; size_class: string | null; next_action: string | null
        arrived_at: string | null; collected_at: string | null; expected_at: string | null
        job_card_id: string | null; job_reference: string | null; washes_total?: number
        movements?: { id: string; moved_at: string; from_code: string | null; to_code: string | null; to_zone: string | null; moved_by_name: string | null; notes: string | null }[]
      }[]
      syncedNotes?: {
        id: string; title: string | null; content: string | null; visibility: string
        author_name: string | null; created_at: string; updated_at: string
      }[]
    }>(`/v1/gulax/vehicles/${encodeURIComponent(id)}`)
    return {
      vehicle: toVehicle({ ...res.vehicle, ...(res.asset ? { asset_id: res.asset.id, asset_name: res.asset.name, permanent_code: res.asset.permanent_code, meter_type: res.asset.meter_type, current_meter: res.asset.current_meter, station_name: res.asset.station_name, specialist_meta: res.asset.specialist_meta } : {}) }),
      customer: res.customer,
      jobs: res.jobCards.map(j => ({
        id: j.id, number: j.number, status: uiStatus(j.status, !!j.invoice_id), stage: j.status,
        description: j.reported_fault, mileageIn: j.mileage_in ?? null, checkinAt: j.received_at,
      })),
      yardVisits: (res.yardVisits ?? []).map(yv => ({
        id: yv.id,
        visitNumber: yv.visit_number,
        branchId: yv.branch_id,
        branchName: yv.branch_name,
        spaceCode: yv.space_code,
        spaceZone: yv.space_zone,
        spaceType: yv.space_type,
        status: yv.status,
        sizeClass: yv.size_class,
        nextAction: yv.next_action,
        arrivedAt: yv.arrived_at,
        collectedAt: yv.collected_at,
        expectedAt: yv.expected_at,
        jobCardId: yv.job_card_id,
        jobReference: yv.job_reference,
        washesTotal: Number(yv.washes_total ?? 0),
        movements: (yv.movements ?? []).map(m => ({
          id: m.id,
          movedAt: m.moved_at,
          fromCode: m.from_code,
          toCode: m.to_code,
          toZone: m.to_zone,
          movedByName: m.moved_by_name,
          notes: m.notes,
        })),
      })),
      syncedNotes: (res.syncedNotes ?? []).map(n => ({
        id: n.id,
        title: n.title,
        content: n.content,
        visibility: n.visibility,
        authorName: n.author_name,
        createdAt: n.created_at,
        updatedAt: n.updated_at,
      })),
    }
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null
    throw e
  }
}

export type VehicleInput = {
  plate: string; make?: string; model?: string; year?: number | null; color?: string | null; vin?: string | null
  engineSize?: string | null; fuelType?: string | null; mileage?: number | null; notes?: string | null; customerId?: string | null; industry?: string
  modelCode?: string | null; bodyType?: string | null; transmission?: string | null; steering?: string | null
  driveType?: string | null; manufactureMonth?: number | null; originCountry?: string | null
}

/** camelCase form body → Hudumika's fields; only the keys present are sent. */
function toApi(input: Partial<VehicleInput>): Record<string, unknown> {
  const map: Record<keyof VehicleInput, string> = {
    plate: "registration", make: "make", model: "model", year: "year", color: "color", vin: "vin",
    engineSize: "engine_size", fuelType: "fuel_type", mileage: "mileage", notes: "notes", customerId: "customer_id", industry: "industry_key",
    modelCode: "model_code", bodyType: "body_type", transmission: "transmission", steering: "steering",
    driveType: "drive_type", manufactureMonth: "manufacture_month", originCountry: "origin_country",
  }
  const out: Record<string, unknown> = {}
  for (const [k, apiKey] of Object.entries(map)) {
    const v = input[k as keyof VehicleInput]
    if (v !== undefined) out[apiKey] = v === "" ? null : v
  }
  if (typeof out.registration === "string") out.registration = out.registration.trim().toUpperCase()
  return out
}

export async function createVehicle(input: VehicleInput): Promise<Vehicle> {
  const body = toApi(input)
  for (const k of Object.keys(body)) if (body[k] === null) delete body[k] // create takes optional, not null
  return toVehicle(await hudumika.post<ApiVehicle>("/v1/gulax/vehicles", body))
}

export async function updateVehicle(id: string, input: Partial<VehicleInput>): Promise<Vehicle> {
  return toVehicle(await hudumika.patch<ApiVehicle>(`/v1/gulax/vehicles/${encodeURIComponent(id)}`, toApi(input)))
}

export async function deleteVehicle(id: string): Promise<void> {
  await hudumika.delete(`/v1/gulax/vehicles/${encodeURIComponent(id)}`)
}
