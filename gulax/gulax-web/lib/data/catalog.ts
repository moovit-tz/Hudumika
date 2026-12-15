import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/** Reference catalogue (Hudumika /v1/gulax/catalog). Shapes are the API's own (snake_case). */
export type CatalogModel = {
  id: string; asset_class: string; make: string; model: string; generation: string | null; market: string
  prod_year_from: number | null; prod_year_to: number | null; trim: string | null; engine_code: string | null
  transmission?: string | null; drivetrain?: string | null; body_type?: string | null; vin_rule?: string | null
  source_name: string; source_license?: string; source_url?: string | null; revision?: number
  image_count?: number; fitting_parts?: number; thumbnail?: string | null
}
export type MediaItem = { id: string; url: string; view_type: string; depicts_exact_item: boolean; source: string; rights: string; attribution: string | null; source_url: string | null; license_url?: string | null }
export type CatalogPart = {
  id: string; sku: string; oem_pn: string; name: string; brand: string | null; category: string; list_price: string | number; currency: string
  provenance_tier: string; provenance_issuer?: string | null; superseded_by_id: string | null; product_id: string | null; source_name: string | null
  aftermarket_refs?: string[]; unit?: string; pack_size?: number; serial_controlled?: boolean; lot_controlled?: boolean; source_license?: string | null
  source_url?: string | null; revision?: number; effective_date?: string | null; asset_class?: string; fits_models?: number; thumbnail?: string | null
}
export type FitmentRow = CatalogPart & { fitment_id: string; fits: boolean; engine_code: string | null; year_from: number | null; year_to: number | null; serial_from: string | null; serial_to: string | null; evidence_note: string | null; evidence_source: string | null }

const C = "/v1/gulax/catalog"
export const searchModels = (q: Record<string, string | number | undefined>) => hudumika.get<{ models: CatalogModel[]; total: number }>(`${C}/models`, q)
export const getModel = (id: string) => hudumika.get<{ model: CatalogModel; images: MediaItem[]; compatible: FitmentRow[]; incompatible: FitmentRow[] }>(`${C}/models/${id}`)
export const searchParts = (q: Record<string, string | number | undefined>) => hudumika.get<{ parts: CatalogPart[]; total: number; exact: boolean }>(`${C}/parts`, q)
export const getPart = (id: string) => hudumika.get<{
  part: CatalogPart; images: MediaItem[]; superseded_by: { id: string; oem_pn: string; name: string } | null; supersedes: { id: string; oem_pn: string; name: string }[]
  fitment: { fits: boolean; engine_code: string | null; year_from: number | null; year_to: number | null; serial_from: string | null; serial_to: string | null; evidence_note: string | null; evidence_source: string | null; model_id: string; make: string; model: string; generation: string | null; market: string }[]
  product: { id: string; code: string; name: string; sale_price: string; unit: string; status: string } | null
  stock: { location_id: string; location: string; on_hand: number }[]
}>(`${C}/parts/${id}`)
export const getCoverage = () => hudumika.get<{
  by_class: { asset_class: string; models: number; manufacturers: number }[]
  by_manufacturer: { make: string; asset_class: string; models: number; year_from: number | null; year_to: number | null; with_images: number; with_fitment: number }[]
  by_market: { market: string; models: number }[]
  parts: { asset_class: string; parts: number; verified_genuine: number; with_images: number; with_fitment: number; stocked: number }[]
  sources: { source_name: string; kind: string; imports: number; last_applied: string | null; inserted: number; updated: number }[]
  note: string
}>(`${C}/coverage`)
export const listImports = () => hudumika.get<{ imports: { id: string; kind: string; source_name: string; territory: string; status: string; rows_total: number; rows_inserted: number; rows_updated: number; rows_unchanged: number; rows_rejected: number; created_at: string; applied_at: string | null; rolled_back_at: string | null; license_terms: string }[] }>(`${C}/imports`).then(r => r.imports)
