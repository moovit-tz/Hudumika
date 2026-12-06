import "server-only"
import { hudumika } from "@/lib/hudumika/client"
import { uiStatus, ACTIVE_STAGES, type JobStatus } from "./job-status"

/** Hudumika's finance_vehicle_records via /v1/gereji/vehicles. */
type ApiVehicle = {
  id: string; customer_id: string | null; registration: string; make: string | null; model: string | null
  year: number | null; vin: string | null; mileage: number | null; color: string | null; notes: string | null
  fuel_type: string | null; engine_size: string | null; created_at: string; updated_at: string
  customer_name?: string | null; customer_phone?: string | null; job_count?: number; last_visit_at?: string | null
}

export type Vehicle = {
  id: string; plate: string; make: string; model: string; year: number | null; color: string | null
  vin: string | null; engineSize: string | null; fuelType: string; mileage: number | null; notes: string | null
  customerId: string | null; createdAt: string
}

export const toVehicle = (v: ApiVehicle): Vehicle => ({
  id: v.id, plate: v.registration, make: v.make ?? "", model: v.model ?? "", year: v.year, color: v.color,
  vin: v.vin, engineSize: v.engine_size, fuelType: v.fuel_type ?? "Petrol", mileage: v.mileage, notes: v.notes,
  customerId: v.customer_id, createdAt: v.created_at,
})

export type VehicleListItem = Vehicle & {
  customerName: string | null; customerPhone: string | null
  jobCount: number; lastServiceSec: number | null; activeJobStatus: JobStatus | null
}

export async function listVehicles(opts: { q?: string; customerId?: string } = {}): Promise<VehicleListItem[]> {
  const [{ vehicles }, active] = await Promise.all([
    hudumika.get<{ vehicles: ApiVehicle[] }>("/v1/gereji/vehicles", { q: opts.q, customer_id: opts.customerId, limit: 500 }),
    hudumika.get<{ jobCards: { vehicle_id: string; status: string; invoice_id: string | null }[] }>("/v1/gereji/job-cards", { status: ACTIVE_STAGES.join(","), limit: 500 }),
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

export type VehicleDetail = {
  vehicle: Vehicle
  customer: { id: string; name: string; phone: string | null; email: string | null } | null
  jobs: { id: string; number: string; status: JobStatus; stage: string; description: string | null; mileageIn: number | null; checkinAt: string }[]
}

export async function getVehicle(id: string): Promise<VehicleDetail | null> {
  try {
    const res = await hudumika.get<{
      vehicle: ApiVehicle
      customer: { id: string; name: string; phone: string | null; email: string | null } | null
      jobCards: { id: string; number: string; status: string; reported_fault: string; received_at: string; invoice_id: string | null; mileage_in?: number | null }[]
    }>(`/v1/gereji/vehicles/${encodeURIComponent(id)}`)
    return {
      vehicle: toVehicle(res.vehicle),
      customer: res.customer,
      jobs: res.jobCards.map(j => ({
        id: j.id, number: j.number, status: uiStatus(j.status, !!j.invoice_id), stage: j.status,
        description: j.reported_fault, mileageIn: j.mileage_in ?? null, checkinAt: j.received_at,
      })),
    }
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null
    throw e
  }
}

export type VehicleInput = {
  plate: string; make?: string; model?: string; year?: number | null; color?: string | null; vin?: string | null
  engineSize?: string | null; fuelType?: string | null; mileage?: number | null; notes?: string | null; customerId?: string | null
}

/** camelCase form body → Hudumika's fields; only the keys present are sent. */
function toApi(input: Partial<VehicleInput>): Record<string, unknown> {
  const map: Record<keyof VehicleInput, string> = {
    plate: "registration", make: "make", model: "model", year: "year", color: "color", vin: "vin",
    engineSize: "engine_size", fuelType: "fuel_type", mileage: "mileage", notes: "notes", customerId: "customer_id",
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
  return toVehicle(await hudumika.post<ApiVehicle>("/v1/gereji/vehicles", body))
}

export async function updateVehicle(id: string, input: Partial<VehicleInput>): Promise<Vehicle> {
  return toVehicle(await hudumika.patch<ApiVehicle>(`/v1/gereji/vehicles/${encodeURIComponent(id)}`, toApi(input)))
}

export async function deleteVehicle(id: string): Promise<void> {
  await hudumika.delete(`/v1/gereji/vehicles/${encodeURIComponent(id)}`)
}
