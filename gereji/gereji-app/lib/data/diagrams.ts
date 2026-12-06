import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/** Parts diagrams (Hudumika /v1/gereji/diagrams). */
export type DiagramSummary = {
  id: string; code: string; title: string; asset_class: string; view_type: string; is_generic: boolean; revision: number; status: string
  published_at: string | null; rights_label: string; parent_diagram_code: string | null; regions: number; mapped_parts: number; has_draft: boolean
}
export type DiagramPart = {
  part_id: string; sku: string; oem_pn: string; name: string; brand: string | null; list_price: string; currency: string; provenance_tier: string
  superseded_by_id: string | null; product_id: string | null; image_url: string | null; role: string; quantity: string; position: string | null
  fitment: "fits" | "does_not_fit" | "unconfirmed" | "no_model_selected"; fitment_evidence: string | null; on_hand: number; sale_price: string | null
}
export type DiagramHotspot = {
  id: string; region_key: string; label: string; assembly_name: string; shape_type: "rect" | "circle" | "polygon"; coords_rel: never
  child_diagram_code: string | null; z_order: number; notes: string | null; child: { id: string; code: string; title: string } | null; parts: DiagramPart[]
}
export type DiagramDetail = {
  diagram: DiagramSummary & { artwork_kind: string; artwork_svg: string; artwork_url: string | null; rights_source: string | null; applies_to: { model_id: string }[]; notes: string | null }
  model: { id: string; make: string; model: string; generation: string | null; market: string } | null
  parent: { id: string; code: string; title: string } | null
  hotspots: DiagramHotspot[]
}
export const listDiagrams = (q: { asset_class?: string; model_id?: string; include_drafts?: boolean } = {}) =>
  hudumika.get<{ diagrams: DiagramSummary[] }>("/v1/gereji/diagrams", { ...q, include_drafts: q.include_drafts ? "true" : undefined }).then(r => r.diagrams)
export const getDiagram = (id: string, modelId?: string) => hudumika.get<DiagramDetail>(`/v1/gereji/diagrams/${id}`, { model_id: modelId })
export const diagramCoverage = () => hudumika.get<{ by_class: { asset_class: string; published: number; model_specific: number; drafts: number }[] }>("/v1/gereji/diagrams/coverage").then(r => r.by_class)
export const diagramRevisions = (id: string) => hudumika.get<{ code: string; revisions: { id: string; revision: number; status: string; published_at: string | null; published_by_name: string | null; uses: number }[] }>(`/v1/gereji/diagrams/${id}/revisions`)
