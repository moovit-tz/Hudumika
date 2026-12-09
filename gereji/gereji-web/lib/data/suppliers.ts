import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/** Supplier portal, staff side (Hudumika /v1/gereji/supplier-portal, migration 960). */
export type PortalSupplier = {
  id: string; name: string; contact_name: string | null; email: string | null; phone: string | null; currency: string; status: string
  active_listings: number; listings_updated_at: string | null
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
export const listPortalSuppliers = () => hudumika.get<PortalSupplier[]>("/v1/gereji/supplier-portal/suppliers")
export const listSupplierListings = (q: { supplier_id?: string; q?: string; active?: "true" | "false" | "all" } = {}) =>
  hudumika.get<SupplierListing[]>("/v1/gereji/supplier-portal/listings", q)
