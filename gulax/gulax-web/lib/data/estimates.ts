import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/** Estimates on Hudumika (/v1/gulax/estimates, migrations 658 + 947). */
export type EstimateLine = {
  id: string; line_type: "labour" | "part" | "sublet" | "misc"; description: string; quantity: number; unit_price: number; total: number
  part_number: string | null; product_id: string | null; decision: "pending" | "approved" | "declined"
  catalogue_price: number | null; price_source: string | null; price_effective_at: string | null; work_line_id: string | null
}
export type Estimate = {
  id: string; estimate_number: string; revision: number; status: string; kind: "estimate" | "supplementary"
  vehicle_id: string; customer_id: string | null; parent_job_card_id: string | null; job_card_id: string | null
  labour_total: number; parts_total: number; tax_total: number; grand_total: number; tax_pct: number | null
  approved_amount: number | null; approved_by_name: string | null; approval_channel: string | null; approval_note: string | null
  approved_at: string | null; sent_at: string | null; currency: string; valid_until: string | null; notes: string | null
  created_at: string; updated_at: string; supersedes_id?: string | null
  registration?: string; make?: string | null; model?: string | null; customer_name?: string | null; line_count?: number; industry_key?: string
  lines?: EstimateLine[]; revisions?: { id: string; revision: number; status: string; grand_total: number; approved_amount: number | null; created_at: string }[]
}
const N = (v: unknown) => (v === null || v === undefined ? null : Number(v))
function norm(e: Estimate): Estimate {
  return {
    ...e, labour_total: Number(e.labour_total), parts_total: Number(e.parts_total), tax_total: Number(e.tax_total), grand_total: Number(e.grand_total),
    tax_pct: N(e.tax_pct), approved_amount: N(e.approved_amount),
    lines: e.lines?.map(l => ({ ...l, quantity: Number(l.quantity), unit_price: Number(l.unit_price), total: Number(l.total), catalogue_price: N(l.catalogue_price) })),
    revisions: e.revisions?.map(r => ({ ...r, grand_total: Number(r.grand_total), approved_amount: N(r.approved_amount) })),
  }
}
const E = "/v1/gulax/estimates"

export async function listEstimates(q: { status?: string; vehicleId?: string; q?: string; industry?: string } = {}) {
  const { estimates } = await hudumika.get<{ estimates: Estimate[] }>(E, { status: q.status, vehicle_id: q.vehicleId, q: q.q, industry: q.industry, limit: 200 })
  return estimates.map(norm)
}
export const getEstimate = async (id: string) => norm(await hudumika.get<Estimate>(`${E}/${id}`))
export type LineInput = { line_type: EstimateLine["line_type"]; description: string; quantity: number; unit_price?: number; product_id?: string; part_number?: string }
export const createEstimate = async (b: { vehicle_id?: string; asset_id?: string; customer_id?: string; parent_job_card_id?: string; notes?: string; valid_until?: string; lines: LineInput[]; request_key?: string }) =>
  norm(await hudumika.post<Estimate>(E, b))
export const updateEstimate = async (id: string, b: { notes?: string | null; valid_until?: string | null; lines: LineInput[] }) => norm(await hudumika.put<Estimate>(`${E}/${id}`, b))
export const reviseEstimate = async (id: string) => norm(await hudumika.post<Estimate>(`${E}/${id}/revise`))
export const setEstimateStatus = async (id: string, status: string) => norm(await hudumika.patch<Estimate>(`${E}/${id}/status`, { status }))
export const decideEstimate = async (id: string, b: { lines?: { id: string; decision: "approved" | "declined" }[]; approve_all?: boolean; approved_by_name: string; approval_channel: string; note?: string }) =>
  norm(await hudumika.post<Estimate>(`${E}/${id}/decision`, b))
export const convertEstimate = (id: string) => hudumika.post<{ estimate_id: string; job_card: { id: string }; replayed: boolean }>(`${E}/${id}/convert`)
