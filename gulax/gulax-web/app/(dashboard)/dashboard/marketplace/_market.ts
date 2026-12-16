/** Shapes and words shared by the marketplace screens. Field names are the API's own (/v1/gulax/marketplace). */

export type Side = "buyer" | "seller"
export type Mode = "collection" | "tuma_parcel" | "seller_delivery"
type N = number | string

export type Listing = {
  id: string; title: string; sku: string | null; brand: string | null; category_name: string | null; seller_tenant_id: string; seller_name: string; seller_branch_label: string | null
  thumbnail: string | null; unit: string; price: number; price_tier: "trade" | "retail"; currency: string; min_order_qty: number; allow_rental: boolean; availability_status: string; is_own_listing: boolean
}
export type OrderItem = { id: string; title: string; sku: string | null; quantity: N; unit_price: N; accepted_qty: N; rejected_qty: N; issued_qty: N }
export type Refund = { id: string; amount: N; method: string; reference: string | null; status: "sent" | "not_found" | "received"; buyer_note: string | null }
export type Order = {
  id: string; order_number: string; seller_order_id: string; seller_invoice_number: string | null; buyer_bill_number?: string | null
  refused_credit_note_number: string | null; return_credit_note_number: string | null; refund_due: N
  buyer_tenant_name: string; seller_tenant_name: string; status: string; payment_method: string; payment_status: string; payment_reference: string | null; payment_note: string | null
  delivery_mode: Mode; delivery_fee: N; tax_amount: N; total_amount: N; currency: string; tuma_tracking_code: string | null; buyer_job_card_id: string | null
  return_requested_at: string | null; return_reason: string | null; discrepancy_notes: string | null; cancel_reason: string | null; created_at: string; items: OrderItem[]; refunds: Refund[]
}
export type Rfq = {
  id: string; rfq_number: string; buyer_tenant_id: string; seller_tenant_id: string; buyer_tenant_name: string; seller_tenant_name: string; status: string; currency: string; quoted_total: N; delivery_fee: N; revision: number
  expires_at: string | null; buyer_notes: string | null; seller_notes: string | null; created_at: string
  items: { listing_id: string; title: string; quantity: N; list_price: N; unit_price: N | null }[]
}
export type JobCard = { id: string; job_number?: string; vehicle_plate?: string }
export type Page = { total: number; total_pages: number }

export const num = (v: unknown) => Number(v) || 0
export const money = (v: unknown, currency = "TZS") => `${currency} ${num(v).toLocaleString("en-GB", { maximumFractionDigits: 2 })}`
export const day = (v: string) => new Date(v).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })

export async function send<T>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, { method, ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) }).catch(() => null)
  const d = await r?.json().catch(() => null)
  if (!r?.ok) throw new Error(d?.error || "Could not reach the marketplace. Try again.")
  return d as T
}

const STAGE: Record<string, string> = {
  placed: "New", confirmed: "Confirmed", picking: "Being packed", dispatched: "On the way", partially_received: "Partly received", received: "Received", discrepancy: "Some refused",
  delivery_failed: "Delivery failed", returned: "Returned", cancelled: "Cancelled",
}
/** A refund the buyer has not confirmed yet. */
export const openRefund = (o: Order) => o.refunds.find(r => r.status !== "received")
/** `hot` marks an order somebody still has to act on. */
export function orderStage(o: Order): { label: string; hot: boolean } {
  if (o.return_requested_at && o.status !== "returned") return { label: "Return asked", hot: true }
  if (num(o.refund_due) > 0) return { label: "Refund due", hot: true }
  const refund = openRefund(o)
  if (refund) return { label: refund.status === "sent" ? "Refund sent" : "Refund missing", hot: true }
  return { label: o.status === "dispatched" && o.delivery_mode === "collection" ? "Ready to collect" : STAGE[o.status] ?? o.status, hot: !["received", "returned", "cancelled"].includes(o.status) }
}
export const paymentState = (o: Order, side: Side = "buyer") => o.payment_status === "verified" ? "Paid" : o.payment_method === "pay_on_delivery" ? "Pay on delivery"
  : o.payment_status === "rejected" ? "Reference not found" : o.payment_reference ? side === "seller" ? "Check payment" : "Seller is checking" : "Not paid"
export const rfqState: Record<string, string> = { requested: "Waiting for a price", quoted: "Priced", countered: "Lower price asked", rejected: "Declined", expired: "Expired", converted: "Ordered", approved: "Accepted" }
