import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/**
 * Workshop parts = Hudumika catalogue products on the 'gulax_parts' channel,
 * stock = Hudumika inventory. Quantity never changes by editing a number:
 * it moves only by a receipt (goods in) or a counted adjustment with a reason.
 */
type ApiPart = {
  id: string; code: string; name: string; brand: string | null; category: string | null; description: string | null
  unit: string; sale_price: number | string; purchase_price: number | string; low_stock_threshold: number
  track_inventory: boolean; stock_on_hand: number | string | null; status: string; image_urls: unknown
  inventory_item_id: string | null; updated_at: string; channels?: unknown
}
export type Part = {
  id: string; name: string; sku: string | null; brand: string | null; category: string | null; description: string | null
  unit: string; quantity: number; minStock: number; buyPrice: number; sellPrice: number; status: string
  trackInventory: boolean; inStore: boolean; imageUrls: string[]; updatedAt: string
}
const P = "/v1/gulax/store/products"
const Q = { channel: "gulax_parts" }

const parseJsonList = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : typeof v === "string" ? (() => { try { return JSON.parse(v) as string[] } catch { return [] } })() : [])
const toPart = (p: ApiPart): Part => ({
  id: p.id, name: p.name, sku: p.code || null, brand: p.brand, category: p.category, description: p.description, unit: p.unit,
  quantity: Number(p.stock_on_hand ?? 0), minStock: p.low_stock_threshold ?? 0,
  buyPrice: Number(p.purchase_price), sellPrice: Number(p.sale_price), status: p.status, trackInventory: p.track_inventory,
  inStore: parseJsonList(p.channels).includes("gulax_store"), imageUrls: parseJsonList(p.image_urls), updatedAt: p.updated_at,
})

export async function listParts(opts: { search?: string; lowStock?: boolean; limit?: number; industry?: string } = {}) {
  const { products } = await hudumika.get<{ products: ApiPart[] }>(P, { ...Q, search: opts.search, industry: opts.industry, low_stock: opts.lowStock ? "true" : undefined, status: "active,draft", limit: opts.limit ?? 200 })
  return products.map(toPart)
}
export async function getPart(id: string) {
  const { product, movements } = await hudumika.get<{ product: ApiPart; movements: { id: string; occurred_at: string; movement_type: string; qty_delta: string; reference: string | null }[] }>(`${P}/${encodeURIComponent(id)}`, Q)
  return { part: toPart(product), movements: movements.map(m => ({ id: m.id, at: m.occurred_at, type: m.movement_type, qty: Number(m.qty_delta), reference: m.reference })) }
}
export type PartInput = { name: string; sku?: string | null; brand?: string | null; category?: string | null; description?: string | null; unit?: string; minStock?: number; buyPrice?: number; sellPrice?: number; openingStock?: number }
const toBody = (i: Partial<PartInput>) => ({
  ...(i.name !== undefined ? { name: i.name } : {}), ...(i.sku !== undefined ? { code: i.sku ?? "" } : {}),
  ...(i.brand !== undefined ? { brand: i.brand } : {}), ...(i.category !== undefined ? { category: i.category } : {}),
  ...(i.description !== undefined ? { description: i.description } : {}), ...(i.unit !== undefined ? { unit: i.unit } : {}),
  ...(i.minStock !== undefined ? { low_stock_threshold: Math.max(0, Math.round(i.minStock)) } : {}),
  ...(i.buyPrice !== undefined ? { purchase_price: i.buyPrice } : {}), ...(i.sellPrice !== undefined ? { sale_price: i.sellPrice } : {}),
})
export async function createPart(i: PartInput) {
  const p = await hudumika.post<ApiPart>(`${P}?channel=gulax_parts`, { ...toBody(i), type: "product", track_inventory: true, status: "active", opening_stock: i.openingStock ?? 0 })
  return toPart(p)
}
export async function updatePart(id: string, i: Partial<PartInput>) {
  return toPart(await hudumika.patch<ApiPart>(`${P}/${encodeURIComponent(id)}?channel=gulax_parts`, toBody(i)))
}
/** Sell this part in the spares store too (or stop). */
export async function setInStore(id: string, inStore: boolean) {
  return toPart(await hudumika.patch<ApiPart>(`${P}/${encodeURIComponent(id)}?channel=gulax_parts`, { also_in: inStore ? ["gulax_parts", "gulax_store"] : ["gulax_parts"] }))
}
export async function archivePart(id: string) {
  return hudumika.delete<{ ok: true }>(`${P}/${encodeURIComponent(id)}?channel=gulax_parts`)
}
export async function moveStock(id: string, m: { kind: "receipt" | "adjust"; quantity: number; unitCost?: number; reason?: string }) {
  const r = await hudumika.post<{ product: ApiPart }>(`${P}/${encodeURIComponent(id)}/stock?channel=gulax_parts`, { kind: m.kind, quantity: m.quantity, unit_cost: m.unitCost, reason: m.reason })
  return toPart(r.product)
}
