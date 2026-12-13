import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/**
 * Recalls, provenance and branch transfers (Hudumika /v1/gulax, migration 964). A recall holds
 * its batches everywhere (counter, marketplace, POS, workshop); the accounting is worked out
 * from stock movements, not typed in.
 */
export type ProvenanceStatus = "verified_genuine" | "supplier_declared" | "approved_alternative" | "remanufactured" | "unverified" | "suspect"
export const PROVENANCE_BADGE: Record<ProvenanceStatus, string> = {
  verified_genuine: "g-badge-green", supplier_declared: "g-badge-yellow", approved_alternative: "g-badge-blue", remanufactured: "g-badge-blue", unverified: "g-badge-gray", suspect: "g-badge-red",
}
export type StockLocation = { id: string; name: string; code: string; location_type: string; is_pickable: boolean; warehouse_id: string; warehouse_name: string }
export type StockItem = { id: string; name: string; sku: string; is_batch_tracked: boolean; base_uom: string; on_hand: number }
export type Batch = {
  batch_no: string; hold: string | null; provenance: { status: ProvenanceStatus; label: string; because: string }
  locations: { location_id: string; location_name: string; location_type: string; warehouse_name: string; qty: number; expiry_date: string | null }[]
}
export type RecallRow = { id: string; recall_number: string; batch_nos: string[]; issuer: string; issuer_reference: string | null; reason: string; severity: string; status: string; opened_at: string; item_name: string; sku: string }
export type RecallDetail = {
  recall: RecallRow & { remedy: string | null; item_id: string; closed_at: string | null; close_note: string | null }
  item: { id: string; name: string; sku: string; base_uom: string }
  accounting: {
    totals: Record<"received" | "returned_in" | "adjusted" | "on_shelf" | "in_transit" | "quarantined" | "sold" | "sold_identified" | "sold_anonymous" | "installed" | "other_issues" | "supplier_returned" | "accounted_for" | "unaccounted", number>
    where: { location_id: string; batch_no: string; qty: number; name: string; state: "on_shelf" | "in_transit" | "quarantined"; transfer_number?: string; destination?: string }[]
    sold: { qty: number; batch_no: string; at: string; channel: "counter" | "marketplace" | "pos"; counter: string | null; document: string; target_type: string; target_id: string | null; buyer: string | null; phone: string | null; anonymous: boolean }[]
    installed: { qty: number; batch_no: string; at: string; job_card_id: string; job_reference: string; vehicle_id: string; registration: string; vehicle: string; customer_name: string | null; customer_phone: string | null }[]
    other_issues: { qty: number; batch_no: string; at: string; reference: string | null; reason: string | null; location: string | null }[]
    returns: { qty: number; batch_no: string; at: string; from: string }[]
  }
  actions: { kind: string; target_type: string | null; target_id: string | null; qty: number | null; detail: { note?: string; channel?: string; from?: string; batch_no?: string }; created_at: string; actor_name: string | null }[]
  provenance: { batch_no: string; status: ProvenanceStatus; label: string; because: string }[]
  to_contact: { target_type: string; target_id: string; who: string | null; via: string; qty: number }[]
  anonymous_needs_notice: boolean
}
export type TransferRow = { id: string; transfer_number: string; batch_no: string; qty: number; status: "in_transit" | "received" | "returned"; dispatched_at: string; received_at: string | null; return_reason: string | null; item_name: string; sku: string; from_name: string; to_name: string }

export const listRecalls = () => hudumika.get<{ recalls: RecallRow[] }>("/v1/gulax/recalls").then(r => r.recalls)
export const getRecall = (id: string) => hudumika.get<RecallDetail>(`/v1/gulax/recalls/${id}`)
export const listStockItems = (search?: string) => hudumika.get<{ items: StockItem[] }>("/v1/gulax/stock/items", { search }).then(r => r.items)
export const listStockLocations = () => hudumika.get<{ locations: StockLocation[] }>("/v1/gulax/stock/locations").then(r => r.locations)
export const listBatches = (itemId: string) => hudumika.get<{ batches: Batch[] }>("/v1/gulax/stock/batches", { item_id: itemId }).then(r => r.batches)
export const listTransfers = (status?: string) => hudumika.get<{ transfers: TransferRow[] }>("/v1/gulax/stock-transfers", { status }).then(r => r.transfers)
