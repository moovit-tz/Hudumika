import "server-only"
import { hudumika } from "@/lib/hudumika/client"
import { toVehicle, type Vehicle } from "./vehicles"
import { uiStatus, type JobStatus, type HudumikaStage } from "./job-status"

/**
 * Job cards are Hudumika's finance_job_cards, each on an automotive work
 * order (finance_industry_work) whose lines are the card's labour and parts
 * and whose invoice is a real FinOps sales invoice. Shapes are the
 * standalone app's camelCase ones, so its screens kept their markup.
 */

type ApiJobCard = {
  id: string; work_id: string; vehicle_id: string; customer_id: string; number: string
  status: HudumikaStage; priority: string; reported_fault: string; diagnosis: string | null
  mileage_in: number | null; mileage_out: number | null; fuel_level: number | null
  checkin_items: unknown; scratch_map: unknown; inspection: unknown
  insurance_company: string | null; insurance_policy_no: string | null; insurance_cover: string | null; insurance_expiry: string | null
  next_service_date?: string | null; next_service_km?: number | null
  bay_number: string | null; technician_id: string | null; technician_name?: string | null; technician_avatar_url?: string | null
  estimated_hours: number | string | null; actual_hours: number | string | null
  received_at: string; completed_at: string | null; delivered_at: string | null; cancelled_at: string | null
  created_at: string; updated_at: string; invoice_id: string | null; currency: string
  registration?: string; make?: string | null; model?: string | null
  customer_name?: string | null; customer_phone?: string | null; total?: number; industry_key?: string; meter_type?: string | null
}

/** The UI keeps JSON fields as strings (checklist/inspection JSON, damage-map data URL). */
const asText = (v: unknown): string | null => (v === null || v === undefined ? null : typeof v === "string" ? v : JSON.stringify(v))
const fromText = (v: unknown): unknown => {
  if (typeof v !== "string") return v
  const t = v.trim()
  if (t.startsWith("{") || t.startsWith("[")) { try { return JSON.parse(t) } catch { /* keep the string */ } }
  return v
}
const toSec = (d: string | null) => (d ? Math.floor(new Date(d).getTime() / 1000) : null)

export type JobCard = {
  id: string; number: string; vehicleId: string; customerId: string | null
  status: JobStatus; stage: HudumikaStage; priority: string; description: string | null; diagnosis: string | null
  mileageIn: number | null; mileageOut: number | null; estimatedCost: number | null; fuelLevel: number | null
  insuranceCompany: string | null; insurancePolicyNo: string | null; insuranceCover: string | null; insuranceExpiry: number | null
  /** yyyy-mm-dd, set on the card when the vehicle should come back. */
  nextServiceDate: string | null; nextServiceKm: number | null
  checkinItems: string | null; scratchMap: string | null; inspection: string | null
  assignedToId: string | null; mechanicName: string | null; mechanicAvatarUrl: string | null; bayNumber: string | null
  checkinAt: string; checkoutAt: string | null; createdAt: string; updatedAt: string
  invoiceId: string | null; currency: string
}

function toJobCard(j: ApiJobCard): JobCard {
  return {
    id: j.id, number: j.number, vehicleId: j.vehicle_id, customerId: j.customer_id,
    status: uiStatus(j.status, !!j.invoice_id), stage: j.status, priority: j.priority,
    description: j.reported_fault, diagnosis: j.diagnosis,
    mileageIn: j.mileage_in, mileageOut: j.mileage_out, estimatedCost: j.total ?? null, fuelLevel: j.fuel_level,
    insuranceCompany: j.insurance_company, insurancePolicyNo: j.insurance_policy_no, insuranceCover: j.insurance_cover,
    insuranceExpiry: toSec(j.insurance_expiry),
    nextServiceDate: j.next_service_date ? String(j.next_service_date).slice(0, 10) : null, nextServiceKm: j.next_service_km ?? null,
    checkinItems: asText(j.checkin_items), scratchMap: asText(j.scratch_map), inspection: asText(j.inspection),
    assignedToId: j.technician_id, mechanicName: j.technician_name ?? null, mechanicAvatarUrl: j.technician_avatar_url ?? null,
    bayNumber: j.bay_number,
    checkinAt: j.received_at, checkoutAt: j.delivered_at ?? j.cancelled_at, createdAt: j.created_at, updatedAt: j.updated_at,
    invoiceId: j.invoice_id, currency: j.currency,
  }
}

export type JobCardListItem = JobCard & {
  plate: string; make: string; model: string; customerName: string | null; customerPhone: string | null; total: number
  industry: string; meterType: string | null
}

export async function listJobCards(opts: { status?: HudumikaStage[]; vehicleId?: string; customerId?: string; q?: string; industry?: string } = {}): Promise<JobCardListItem[]> {
  const { jobCards } = await hudumika.get<{ jobCards: ApiJobCard[] }>("/v1/gulax/job-cards", {
    status: opts.status?.join(","), vehicle_id: opts.vehicleId, customer_id: opts.customerId, q: opts.q, industry: opts.industry, limit: 500,
  })
  return jobCards.map(j => ({
    ...toJobCard(j),
    plate: j.registration ?? "", make: j.make ?? "", model: j.model ?? "",
    customerName: j.customer_name ?? null, customerPhone: j.customer_phone ?? null, total: Number(j.total ?? 0),
    industry: j.industry_key ?? "cars", meterType: j.meter_type ?? null,
  }))
}

export type JobItem = {
  id: string; type: "labour" | "part" | "sublet" | "other"; description: string
  quantity: number; unitPrice: number; total: number; approved: boolean; invoiced: boolean
  /** False for warranty / goodwill work that is never charged to the customer. */
  billable: boolean
}

export type JobCardDetail = {
  job: JobCard
  vehicle: Vehicle | null
  customer: { id: string; name: string; phone: string | null; email: string | null } | null
  items: JobItem[]
  totals: { labour: number; parts: number; total: number }
  invoice: { id: string; number: string; status: string; currency: string } | null
}

export async function getJobCard(id: string): Promise<JobCardDetail | null> {
  try {
    const res = await hudumika.get<{
      jobCard: ApiJobCard
      vehicle: Parameters<typeof toVehicle>[0] | null
      customer: JobCardDetail["customer"]
      items: { id: string; type: JobItem["type"]; description: string; quantity: number; unit_price: number; total: number; approved: boolean; billable?: boolean; invoice_id: string | null }[]
      totals: JobCardDetail["totals"]
      invoice: { id: string; invoice_number: string; status: string; currency: string } | null
      asset?: { id: string; name: string; permanent_code: string; meter_type: string; current_meter: number; station_name: string | null; specialist_meta: { specs?: Record<string, unknown> } | null } | null
    }>(`/v1/gulax/job-cards/${encodeURIComponent(id)}`)
    return {
      job: { ...toJobCard(res.jobCard), estimatedCost: res.totals.total },
      vehicle: res.vehicle ? toVehicle({ ...res.vehicle, ...(res.asset ? { asset_id: res.asset.id, asset_name: res.asset.name, permanent_code: res.asset.permanent_code, meter_type: res.asset.meter_type, current_meter: res.asset.current_meter, station_name: res.asset.station_name, specialist_meta: res.asset.specialist_meta } : {}) }) : null,
      customer: res.customer,
      items: res.items.map(i => ({ id: i.id, type: i.type, description: i.description, quantity: i.quantity, unitPrice: i.unit_price, total: i.total, approved: i.approved, invoiced: !!i.invoice_id, billable: i.billable !== false })),
      totals: res.totals,
      invoice: res.invoice ? { id: res.invoice.id, number: res.invoice.invoice_number, status: res.invoice.status, currency: res.invoice.currency } : null,
    }
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null
    throw e
  }
}

export type JobCardInput = {
  vehicleId?: string; /** Registered equipment instead of a vehicle. */ assetId?: string; customerId?: string | null; priority?: string; description?: string | null; diagnosis?: string | null
  mileageIn?: number | null; mileageOut?: number | null; fuelLevel?: number | null
  insuranceCompany?: string | null; insurancePolicyNo?: string | null; insuranceCover?: string | null
  /** Unix seconds, as the form sends it. */
  insuranceExpiry?: number | string | null
  /** yyyy-mm-dd */
  nextServiceDate?: string | null; nextServiceKm?: number | null
  checkinItems?: unknown; scratchMap?: unknown; inspection?: unknown
  assignedToId?: string | null; bayNumber?: string | null
  /** A UI status or a Hudumika stage; handled by the status route. */
  status?: string
}

function expiryDate(v: JobCardInput["insuranceExpiry"]): string | null | undefined {
  if (v === undefined) return undefined
  if (v === null || v === "") return null
  const d = typeof v === "number" || /^\d+$/.test(String(v)) ? new Date(Number(v) * 1000) : new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
}

/** Fields shared by create and edit, camelCase → Hudumika; only the keys present are sent. */
function detailsToApi(input: Partial<JobCardInput>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const put = (k: string, v: unknown) => { if (v !== undefined) out[k] = v === "" ? null : v }
  if (input.description !== undefined && input.description !== null && input.description !== "") out.reported_fault = input.description
  put("diagnosis", input.diagnosis)
  put("priority", input.priority)
  put("mileage_in", input.mileageIn)
  put("mileage_out", input.mileageOut)
  put("fuel_level", input.fuelLevel)
  put("insurance_company", input.insuranceCompany)
  put("insurance_policy_no", input.insurancePolicyNo)
  put("insurance_cover", input.insuranceCover)
  put("insurance_expiry", expiryDate(input.insuranceExpiry))
  if (input.nextServiceDate !== undefined) out.next_service_date = input.nextServiceDate && /^\d{4}-\d{2}-\d{2}$/.test(input.nextServiceDate) ? input.nextServiceDate : null
  put("next_service_km", input.nextServiceKm)
  if (input.checkinItems !== undefined) out.checkin_items = fromText(input.checkinItems)
  if (input.scratchMap !== undefined) out.scratch_map = fromText(input.scratchMap)
  if (input.inspection !== undefined) out.inspection = fromText(input.inspection)
  put("technician_id", input.assignedToId)
  put("bay_number", input.bayNumber)
  return out
}

export async function createJobCard(input: JobCardInput): Promise<{ id: string }> {
  const body: Record<string, unknown> = { ...(input.vehicleId ? { vehicle_id: input.vehicleId } : { asset_id: input.assetId }), ...detailsToApi(input) }
  if (input.customerId) body.customer_id = input.customerId
  if (!body.reported_fault) body.reported_fault = "General service"
  for (const k of Object.keys(body)) if (body[k] === null) delete body[k] // create takes optional, not null
  return hudumika.post<{ id: string }>("/v1/gulax/job-cards", body)
}

/** UI statuses that name a stage unambiguously; anything else must already be a stage. */
const STATUS_TO_STAGE: Record<string, HudumikaStage> = { pending: "received", completed: "ready" }

export async function setStage(id: string, stage: string, mileageOut?: number | null): Promise<void> {
  await hudumika.patch(`/v1/gulax/job-cards/${encodeURIComponent(id)}/status`, {
    status: STATUS_TO_STAGE[stage] ?? stage,
    ...(mileageOut != null ? { mileage_out: mileageOut } : {}),
  })
}

export async function updateJobCard(id: string, input: Partial<JobCardInput>): Promise<void> {
  const details = detailsToApi(input)
  if (Object.keys(details).length > 0) await hudumika.patch(`/v1/gulax/job-cards/${encodeURIComponent(id)}`, details)
  if (input.status) {
    const current = await getJobCard(id)
    const target = STATUS_TO_STAGE[input.status] ?? input.status
    if (current && current.job.stage !== target && current.job.status !== input.status) await setStage(id, target)
  }
}

export type ChargeTo = "customer" | "warranty" | "goodwill" | "internal"
/**
 * Adds a line. Anything not charged to the customer is kept off their invoice; a warranty line
 * names its claim; a component line also appears in that component's service history (Hudumika
 * migration 966).
 */
export async function addJobItem(id: string, item: { type?: string; description: string; quantity?: number; unitPrice: number; chargeTo?: ChargeTo; warrantyClaimId?: string; componentId?: string }) {
  const type = item.type === "parts" ? "part" : item.type
  return hudumika.post(`/v1/gulax/job-cards/${encodeURIComponent(id)}/lines`, {
    type: ["labour", "part", "sublet", "other"].includes(type ?? "") ? type : "labour",
    description: item.description, quantity: item.quantity ?? 1, unit_price: item.unitPrice,
    ...(item.chargeTo && item.chargeTo !== "customer" ? { charge_to: item.chargeTo } : {}),
    ...(item.warrantyClaimId ? { warranty_claim_id: item.warrantyClaimId } : {}),
    ...(item.componentId ? { component_id: item.componentId } : {}),
  })
}

export async function removeJobItem(id: string, lineId: string) {
  await hudumika.delete(`/v1/gulax/job-cards/${encodeURIComponent(id)}/lines/${encodeURIComponent(lineId)}`)
}

/** Invoice the card's labour and parts in FinOps. The open lines are approved by whoever bills them. */
export async function billJobCard(id: string): Promise<{ invoiceId: string; invoiceNumber: string }> {
  const res = await hudumika.post<{ invoice: { id: string; invoice_number: string } }>(`/v1/gulax/job-cards/${encodeURIComponent(id)}/bill`, { approve_open_lines: true })
  return { invoiceId: res.invoice.id, invoiceNumber: res.invoice.invoice_number }
}

export async function listTechnicians(): Promise<{ id: string; name: string; role: string; avatarUrl: string | null }[]> {
  const { technicians } = await hudumika.get<{ technicians: { id: string; name: string; role: string; avatar_url: string | null }[] }>("/v1/gulax/technicians")
  return technicians.map(t => ({ id: t.id, name: t.name, role: t.role, avatarUrl: t.avatar_url }))
}

/** Parts issued from stock to this job (migration 946): each one is a stock issue + a billable line. */
export type IssuedPart = {
  id: string; productId: string | null; name: string; partNumber: string | null; quantity: number; uom: string; batchNo: string | null
  unitPrice: number; unitCost: number | null; returnedAt: string | null; createdAt: string; workLineId: string | null
}
type ApiIssue = {
  id: string; product_id: string | null; product_name: string | null; item_name: string; part_number: string | null; quantity: string | number; uom: string
  batch_no: string | null; unit_price: string | number; unit_cost: string | number | null; returned_at: string | null; created_at: string; work_line_id: string | null
}
const toIssued = (i: ApiIssue): IssuedPart => ({
  id: i.id, productId: i.product_id, name: i.product_name ?? i.item_name, partNumber: i.part_number, quantity: Number(i.quantity), uom: i.uom,
  batchNo: i.batch_no, unitPrice: Number(i.unit_price), unitCost: i.unit_cost == null ? null : Number(i.unit_cost),
  returnedAt: i.returned_at, createdAt: i.created_at, workLineId: i.work_line_id,
})
export async function listIssuedParts(jobCardId: string) {
  const { parts } = await hudumika.get<{ parts: ApiIssue[] }>(`/v1/gulax/job-cards/${jobCardId}/parts`)
  return parts.map(toIssued)
}
export async function issuePart(jobCardId: string, b: { productId: string; quantity: number; batchNo?: string; unitPrice?: number; requestKey: string }) {
  const r = await hudumika.post<{ issue: ApiIssue; replayed: boolean }>(`/v1/gulax/job-cards/${jobCardId}/issue-part`, {
    product_id: b.productId, quantity: b.quantity, batch_no: b.batchNo || undefined, unit_price: b.unitPrice, request_key: b.requestKey,
  })
  return { part: toIssued(r.issue), replayed: r.replayed }
}
export async function returnIssuedPart(jobCardId: string, issueId: string) {
  const r = await hudumika.post<{ issue: ApiIssue }>(`/v1/gulax/job-cards/${jobCardId}/issue-part/${issueId}/return`)
  return toIssued(r.issue)
}
