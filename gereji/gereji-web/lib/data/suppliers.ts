import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/** Supplier portal, staff side (Hudumika /v1/gulax/supplier-portal, migration 960). */
export type PortalSupplier = {
  id: string; party_id?: string | null; name: string; contact_name: string | null; email: string | null; phone: string | null; currency: string; status: string
  category: string | null
  active_listings: number; listings_updated_at: string | null
  crm_people_count?: number; crm_customer_count?: number; open_tasks_count?: number
  active_link: { id: string; expires_at: string; last_used_at: string | null; created_at: string } | null
}
export type SupplierListing = {
  id: string; supplier_id: string; supplier_name?: string; name: string; part_number: string | null; brand: string | null; category: string | null
  description: string | null; condition: "new" | "oem" | "aftermarket" | "used" | "refurbished"; unit_price: number; currency: string
  available_qty: number | null; lead_time_days: number | null; is_active: boolean; created_at: string; updated_at: string
}
export const CONDITION_LABEL: Record<SupplierListing["condition"], string> = {
  new: "New", oem: "Genuine (OEM)", aftermarket: "Aftermarket", used: "Used", refurbished: "Refurbished",
}
export const listPortalSuppliers = () => hudumika.get<PortalSupplier[]>("/v1/gulax/supplier-portal/suppliers")
export const listSupplierListings = (q: { supplier_id?: string; q?: string; active?: "true" | "false" | "all" } = {}) =>
  hudumika.get<SupplierListing[]>("/v1/gulax/supplier-portal/listings", q)

/** The shared FinOps supplier record (Hudumika /v1/suppliers; its own roles apply). */
export type SupplierRecord = {
  id: string; name: string; contact_name: string | null; email: string | null; phone: string | null; address: string | null
  city: string | null; country: string | null; tax_id: string | null; currency: string | null; payment_terms: string | null
  status: string; notes: string | null
}
export async function getSupplier(id: string): Promise<SupplierRecord> {
  const r = await hudumika.get<SupplierRecord | { data: SupplierRecord }>(`/v1/suppliers/${encodeURIComponent(id)}`)
  return "data" in r ? r.data : r
}
