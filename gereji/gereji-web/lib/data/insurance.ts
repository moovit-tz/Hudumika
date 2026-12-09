import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/**
 * Motor insurance on Hudumika (finance_insurance_policies / _claims, with the
 * workshop fields of migration 943) via /v1/gereji/insurance. Rows keep the
 * standalone app's shape ({ policy, vehicle, customer }, camelCase, Date
 * objects) so the insurance screens render them unchanged.
 */

type ApiPolicy = {
  id: string; policy_number: string; insurer_name: string | null; cover_type: string | null; addons: unknown
  sum_insured: number | string; premium_amount: number | string; coverage_start: string; coverage_end: string
  status: string; underwriter_notes: string | null; vehicle_id: string | null; customer_id: string | null
  currency: string; created_at: string; updated_at: string; holder_name: string
  registration?: string | null; make?: string | null; model?: string | null; year?: number | null
  customer_name?: string | null; customer_phone?: string | null; customer_email?: string | null; fuel_type?: string | null
  claim_count?: number; open_claim_count?: number
}

type ApiClaim = {
  id: string; claim_number: string; policy_id: string; vehicle_id: string | null; job_card_id: string | null
  incident_date: string; incident_type: string | null; description: string; claim_amount: number | string
  approved_amount: number | string | null; status: string; inspected_at: string | null; settlement_date: string | null
  adjuster_name: string | null; notes: string | null; denial_reason: string | null; created_at: string; updated_at: string
  policy_number?: string; insurer_name?: string | null; cover_type?: string | null; currency?: string; customer_id?: string | null
  resolved_vehicle_id?: string | null; registration?: string | null; make?: string | null; model?: string | null
  customer_name?: string | null; job_card_number?: string | null; job_card_status?: string | null
}

const num = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v))
const date = (v: string | null | undefined) => (v ? new Date(v) : null)

/** Hudumika claim stage → the names the insurance screens use. */
const CLAIM_STATUS: Record<string, string> = { reported: "lodged", investigating: "inspecting", denied: "rejected" }
const CLAIM_STAGE: Record<string, string> = { lodged: "reported", inspecting: "investigating", rejected: "denied" }
export const uiClaimStatus = (s: string) => CLAIM_STATUS[s] ?? s
export const OPEN_CLAIM_STAGES = ["reported", "investigating", "approved"]

export type Policy = {
  id: string; policyNo: string; insurer: string; coverType: string; sumInsured: number | null; premium: number | null
  startDate: Date | null; expiryDate: Date | null; status: string; addons: string; notes: string | null
  vehicleId: string | null; customerId: string | null; holderName: string; currency: string; createdAt: Date; updatedAt: Date
  claimCount: number; openClaimCount: number
}
export type VehicleRef = { id: string; plate: string; make: string; model: string; year: number | null; fuelType?: string | null }
export type CustomerRef = { id: string; name: string; phone: string | null; email?: string | null }
export type PolicyRow = { policy: Policy; vehicle: VehicleRef | null; customer: CustomerRef | null }

function toPolicyRow(p: ApiPolicy): PolicyRow {
  return {
    policy: {
      id: p.id, policyNo: p.policy_number, insurer: p.insurer_name ?? "", coverType: p.cover_type ?? "comprehensive",
      sumInsured: num(p.sum_insured), premium: num(p.premium_amount),
      startDate: date(p.coverage_start), expiryDate: date(p.coverage_end), status: p.status,
      addons: JSON.stringify(Array.isArray(p.addons) ? p.addons : []), notes: p.underwriter_notes,
      vehicleId: p.vehicle_id, customerId: p.customer_id, holderName: p.holder_name, currency: p.currency,
      createdAt: new Date(p.created_at), updatedAt: new Date(p.updated_at),
      claimCount: p.claim_count ?? 0, openClaimCount: p.open_claim_count ?? 0,
    },
    vehicle: p.vehicle_id && p.registration ? { id: p.vehicle_id, plate: p.registration, make: p.make ?? "", model: p.model ?? "", year: p.year ?? null, fuelType: p.fuel_type ?? null } : null,
    customer: p.customer_id && p.customer_name ? { id: p.customer_id, name: p.customer_name, phone: p.customer_phone ?? null, email: p.customer_email ?? null } : null,
  }
}

export type Claim = {
  id: string; claimNo: string; policyId: string; vehicleId: string | null; customerId: string | null; jobCardId: string | null
  jobCardNumber: string | null; jobCardStatus: string | null; incidentDate: Date | null; incidentType: string; description: string | null
  estimatedCost: number | null; approvedAmount: number | null; status: string; stage: string
  inspectedAt: Date | null; settledAt: Date | null; adjustorName: string | null; notes: string | null
  denialReason: string | null; currency: string; createdAt: Date
}
export type ClaimRow = {
  claim: Claim
  policy: { id: string; policyNo: string; insurer: string; coverType: string } | null
  vehicle: VehicleRef | null
  customer: CustomerRef | null
}

function toClaimRow(k: ApiClaim): ClaimRow {
  const vehicleId = k.resolved_vehicle_id ?? k.vehicle_id
  return {
    claim: {
      id: k.id, claimNo: k.claim_number, policyId: k.policy_id, vehicleId, customerId: k.customer_id ?? null,
      jobCardId: k.job_card_id, jobCardNumber: k.job_card_number ?? null, jobCardStatus: k.job_card_status ?? null,
      incidentDate: date(k.incident_date), incidentType: k.incident_type ?? "accident", description: k.description,
      estimatedCost: num(k.claim_amount), approvedAmount: num(k.approved_amount),
      status: uiClaimStatus(k.status), stage: k.status,
      inspectedAt: date(k.inspected_at), settledAt: date(k.settlement_date), adjustorName: k.adjuster_name,
      notes: k.notes, denialReason: k.denial_reason, currency: k.currency ?? "TZS", createdAt: new Date(k.created_at),
    },
    policy: { id: k.policy_id, policyNo: k.policy_number ?? "", insurer: k.insurer_name ?? "", coverType: k.cover_type ?? "comprehensive" },
    vehicle: vehicleId && k.registration ? { id: vehicleId, plate: k.registration, make: k.make ?? "", model: k.model ?? "", year: null } : null,
    customer: k.customer_id && k.customer_name ? { id: k.customer_id, name: k.customer_name, phone: null } : null,
  }
}

export async function listPolicies(opts: { vehicleId?: string; customerId?: string; status?: string[] } = {}): Promise<PolicyRow[]> {
  const { policies } = await hudumika.get<{ policies: ApiPolicy[] }>("/v1/gereji/insurance/policies", {
    vehicle_id: opts.vehicleId, customer_id: opts.customerId, status: opts.status?.join(","), limit: 500,
  })
  return policies.map(toPolicyRow)
}

export async function getPolicy(id: string): Promise<{ row: PolicyRow; claims: ClaimRow[] } | null> {
  try {
    const res = await hudumika.get<{ policy: ApiPolicy; claims: ApiClaim[] }>(`/v1/gereji/insurance/policies/${encodeURIComponent(id)}`)
    return { row: toPolicyRow(res.policy), claims: res.claims.map(toClaimRow) }
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null
    throw e
  }
}

export async function listClaims(opts: { policyId?: string; vehicleId?: string; jobCardId?: string; stages?: string[] } = {}): Promise<ClaimRow[]> {
  const { claims } = await hudumika.get<{ claims: ApiClaim[] }>("/v1/gereji/insurance/claims", {
    policy_id: opts.policyId, vehicle_id: opts.vehicleId, job_card_id: opts.jobCardId, status: opts.stages?.join(","), limit: 500,
  })
  return claims.map(toClaimRow)
}

export async function getClaim(id: string): Promise<ClaimRow | null> {
  try {
    const res = await hudumika.get<{ claim: ApiClaim }>(`/v1/gereji/insurance/claims/${encodeURIComponent(id)}`)
    return toClaimRow(res.claim)
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null
    throw e
  }
}

const day = (v: unknown) => {
  if (!v) return undefined
  const d = new Date(String(v))
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10)
}
const parseAddons = (v: unknown): string[] | undefined => {
  if (Array.isArray(v)) return v.map(String)
  if (typeof v === "string") { try { const a = JSON.parse(v); return Array.isArray(a) ? a.map(String) : undefined } catch { return undefined } }
  return undefined
}

/** The policy form's camelCase body → Hudumika. */
export async function createPolicy(data: Record<string, unknown>) {
  const body: Record<string, unknown> = {
    vehicle_id: data.vehicleId, policy_number: String(data.policyNo ?? "").trim(),
    insurer_name: data.insurer || undefined, cover_type: data.coverType || "comprehensive",
    addons: parseAddons(data.addons) ?? [],
    sum_insured: Number(data.sumInsured ?? 0) || 0, premium_amount: Number(data.premium ?? 0) || 0,
    coverage_start: day(data.startDate) ?? new Date().toISOString().slice(0, 10),
    coverage_end: day(data.expiryDate) ?? day(new Date(Date.now() + 365 * 86_400_000)),
    underwriter_notes: data.notes || undefined,
  }
  if (data.customerId) body.customer_id = data.customerId
  return hudumika.post<{ id: string }>("/v1/gereji/insurance/policies", body)
}

export async function updatePolicy(id: string, data: Record<string, unknown>) {
  const body: Record<string, unknown> = {}
  if (data.status) body.status = data.status
  if (data.notes !== undefined && data.notes !== null) body.underwriter_notes = data.notes
  if (data.premium) body.premium_amount = Number(data.premium)
  if (data.sumInsured) body.sum_insured = Number(data.sumInsured)
  if (data.addons) body.addons = parseAddons(data.addons)
  if (data.startDate) body.coverage_start = day(data.startDate)
  if (data.expiryDate) body.coverage_end = day(data.expiryDate)
  if (data.insurer) body.insurer_name = data.insurer
  if (data.coverType) body.cover_type = data.coverType
  return hudumika.patch(`/v1/gereji/insurance/policies/${encodeURIComponent(id)}`, body)
}

export async function createClaim(data: Record<string, unknown>) {
  if (!data.policyId) throw Object.assign(new Error("Choose the policy this claim is against."), { status: 400 })
  return hudumika.post<{ id: string }>("/v1/gereji/insurance/claims", {
    policy_id: data.policyId,
    incident_date: day(data.incidentDate) ?? new Date().toISOString().slice(0, 10),
    description: String(data.description || "Claim lodged").trim(),
    claim_amount: Number(data.estimatedCost ?? 0) || 0,
    vehicle_id: data.vehicleId || undefined, job_card_id: data.jobCardId || undefined,
    incident_type: data.incidentType || "accident", adjuster_name: data.adjustorName || undefined, notes: data.notes || undefined,
  })
}

/**
 * The claim screen's PATCH: a status change goes through Hudumika's guarded
 * review route (lodged → inspecting → approved → settled, or rejected);
 * the other fields are plain edits.
 */
export async function updateClaim(id: string, data: Record<string, unknown>) {
  const details: Record<string, unknown> = {}
  if (data.estimatedCost) details.claim_amount = Number(data.estimatedCost)
  if (data.jobCardId) details.job_card_id = data.jobCardId
  if (data.reason && !data.notes) data.notes = `Withdrawn: ${String(data.reason)}`
  if (data.status) {
    const stage = CLAIM_STAGE[String(data.status)] ?? String(data.status)
    await hudumika.patch(`/v1/gereji/insurance/claims/${encodeURIComponent(id)}/review`, {
      status: stage,
      ...(data.approvedAmount ? { approved_amount: Number(data.approvedAmount) } : {}),
      ...(data.adjustorName ? { adjuster_name: data.adjustorName } : {}),
      ...(data.notes ? { notes: data.notes } : {}),
      ...(stage === "denied" && data.notes ? { denial_reason: data.notes } : {}),
    })
  } else {
    if (data.adjustorName) details.adjuster_name = data.adjustorName
    if (data.notes !== undefined && data.notes !== null) details.notes = data.notes
  }
  if (Object.keys(details).length > 0) await hudumika.patch(`/v1/gereji/insurance/claims/${encodeURIComponent(id)}`, details)
}
