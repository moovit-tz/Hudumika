import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/**
 * The spares store on Hudumika (/v1/gulax/store, migration 944): products
 * and categories are Hudumika's catalogue, stock is inventory, each order's
 * money is a FinOps invoice. Shapes are the store screens' own (camelCase).
 */

type ApiProduct = {
  id: string; code: string; name: string; type: string; description: string | null; category: string | null; brand: string | null
  sale_price: number | string; compare_at_price: number | string | null; purchase_price: number | string; unit: string
  track_inventory: boolean; low_stock_threshold: number; image_urls: unknown; status: string; weight_kg: number | string | null
  industry_attributes: Record<string, string> | null; url_handle: string | null; created_at: string; updated_at: string
  inventory_item_id: string | null; stock_on_hand: string | number | null; stock_held?: string | number | null; total_sold: string | number | null; currency: string
}
type ApiCategory = { id: string; name: string; slug: string | null; description: string | null; parent_id: string | null; sort_order: number; status: string; image_url: string | null; product_count?: number }

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))
const parseJson = <T,>(v: unknown, fallback: T): T => {
  if (typeof v !== "string") return (v as T) ?? fallback
  try { return JSON.parse(v) as T } catch { return fallback }
}

export type StoreProduct = {
  id: string; name: string; slug: string; sku: string | null; brand: string | null; description: string | null; shortDesc: string | null
  type: string; productType: string; price: number; comparePrice: number | null; cost: number | null
  /** Free to sell: on hand less units held for unpaid orders. */
  stock: number | null; onHand: number | null; held: number; minStock: number; unit: string; weight: number | null
  images: string; thumbnail: string | null; status: string; isFeatured: boolean; tags: string; meta: string
  categoryId: string | null; categoryName: string | null; totalSold: number; trackInventory: boolean; currency: string
  createdAt: string; updatedAt: string
}

function toProduct(p: ApiProduct, categories: ApiCategory[]): StoreProduct {
  const attrs = p.industry_attributes ?? {}
  const images = Array.isArray(p.image_urls) ? (p.image_urls as string[]) : parseJson<string[]>(p.image_urls, [])
  const cat = p.category ? categories.find(c => c.name === p.category) : undefined
  return {
    id: p.id, name: p.name, slug: p.url_handle ?? p.id, sku: p.code || null, brand: p.brand, description: p.description,
    shortDesc: attrs.shortDesc ?? null, type: p.type, productType: attrs.productType ?? "spare_part",
    price: Number(p.sale_price), comparePrice: num(p.compare_at_price), cost: num(p.purchase_price),
    stock: p.track_inventory ? Number(p.stock_on_hand ?? 0) - Number(p.stock_held ?? 0) : null,
    onHand: p.track_inventory ? Number(p.stock_on_hand ?? 0) : null, held: p.track_inventory ? Number(p.stock_held ?? 0) : 0, minStock: p.low_stock_threshold ?? 0, unit: p.unit,
    weight: num(p.weight_kg), images: JSON.stringify(images), thumbnail: images[0] ?? null, status: p.status,
    isFeatured: attrs.featured === "true", tags: attrs.tags ?? "[]", meta: attrs.meta ?? "{}",
    categoryId: cat?.id ?? null, categoryName: p.category, totalSold: Number(p.total_sold ?? 0), trackInventory: p.track_inventory,
    currency: p.currency, createdAt: p.created_at, updatedAt: p.updated_at,
  }
}

export type StoreCategory = { id: string; name: string; slug: string; description: string | null; icon: string; color: string; parentId: string | null; sortOrder: number; isActive: boolean; productCount: number; image: string | null }

/** Categories don't store an icon; pick one from the name so each reads at a glance. */
const CATEGORY_ICON: [RegExp, string][] = [
  [/filter/i, "Filter"], [/engine|motor|timing|gasket/i, "Cog"], [/brake|suspension|shock|rotor/i, "Disc3"],
  [/electr|batter|alternat|starter|wiring/i, "Zap"], [/fluid|lubric|oil|coolant|atf/i, "Droplets"],
  [/body|glass|panel|bumper|windscreen|headlamp/i, "CarFront"], [/light|lamp|bulb/i, "Lightbulb"],
  [/tyre|tire|wheel/i, "CircleDot"], [/heavy|fleet|commercial|truck/i, "Gauge"], [/tool|equipment/i, "Hammer"],
  [/air ?con|a\/c|cooling|radiator/i, "Snowflake"], [/exhaust/i, "Wind"], [/aviation|aircraft/i, "Plane"],
  [/marine|boat/i, "Waves"], [/clean|detail|care/i, "Sparkles"], [/safety|security/i, "ShieldCheck"],
]
const iconFor = (name: string, description: string | null) =>
  CATEGORY_ICON.find(([re]) => re.test(name))?.[1] ?? CATEGORY_ICON.find(([re]) => re.test(description ?? ""))?.[1] ?? "Package"

const toCategory = (c: ApiCategory): StoreCategory => ({
  id: c.id, name: c.name, slug: c.slug ?? c.id, description: c.description, icon: iconFor(c.name, c.description), color: "#d4a017", image: c.image_url,
  parentId: c.parent_id, sortOrder: c.sort_order, isActive: c.status !== "inactive", productCount: c.product_count ?? 0,
})

export async function listCategories(): Promise<StoreCategory[]> {
  const { categories } = await hudumika.get<{ categories: ApiCategory[] }>("/v1/gulax/store/categories")
  return categories.map(toCategory)
}
async function rawCategories() {
  return (await hudumika.get<{ categories: ApiCategory[] }>("/v1/gulax/store/categories")).categories
}

export async function createCategory(b: Record<string, unknown>) {
  return hudumika.post("/v1/gulax/store/categories", { name: b.name, description: b.description || null, sort_order: Number(b.sortOrder) || 0, status: b.isActive === false ? "inactive" : "active" })
}
export async function updateCategory(id: string, b: Record<string, unknown>) {
  const body: Record<string, unknown> = {}
  if (b.name !== undefined) body.name = b.name
  if (b.description !== undefined) body.description = b.description
  if (b.sortOrder !== undefined) body.sort_order = Number(b.sortOrder) || 0
  if (b.isActive !== undefined) body.status = b.isActive ? "active" : "inactive"
  return hudumika.patch(`/v1/gulax/store/categories/${encodeURIComponent(id)}`, body)
}
export async function deleteCategory(id: string) {
  return hudumika.delete(`/v1/gulax/store/categories/${encodeURIComponent(id)}`)
}

export async function listProducts(q: { status?: string | null; categoryId?: string | null; type?: string | null; search?: string | null; limit?: number; offset?: number }) {
  const cats = await rawCategories()
  const category = q.categoryId ? cats.find(c => c.id === q.categoryId)?.name : undefined
  const { products } = await hudumika.get<{ products: ApiProduct[] }>("/v1/gulax/store/products", {
    status: q.status ?? undefined, category, type: q.type === "service" || q.type === "product" ? q.type : undefined,
    search: q.search ?? undefined, limit: q.limit ?? 50, offset: q.offset ?? 0,
  })
  return products.map(p => toProduct(p, cats))
}

export async function getProduct(id: string) {
  try {
    const [cats, res] = await Promise.all([rawCategories(), hudumika.get<{ product: ApiProduct }>(`/v1/gulax/store/products/${encodeURIComponent(id)}`)])
    return toProduct(res.product, cats)
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null
    throw e
  }
}

/** Store form body (camelCase) → Hudumika product fields. Only keys present are sent. */
async function productToApi(b: Record<string, unknown>) {
  const out: Record<string, unknown> = {}
  if (b.name !== undefined) out.name = String(b.name).trim()
  if (b.sku !== undefined) out.code = b.sku ? String(b.sku).trim() : undefined
  if (b.description !== undefined) out.description = b.description || null
  if (b.brand !== undefined) out.brand = b.brand || null
  if (b.price !== undefined) out.sale_price = Number(b.price) || 0
  if (b.comparePrice !== undefined) out.compare_at_price = b.comparePrice ? Number(b.comparePrice) : null
  if (b.cost !== undefined) out.purchase_price = b.cost ? Number(b.cost) : 0
  if (b.unit !== undefined) out.unit = b.unit || "each"
  if (b.minStock !== undefined) out.low_stock_threshold = Number(b.minStock) || 0
  if (b.weight !== undefined) out.weight_kg = b.weight ? Number(b.weight) : null
  if (b.status !== undefined) out.status = b.status
  if (b.type !== undefined) out.type = b.type === "service" ? "service" : "product"
  if (b.images !== undefined) out.image_urls = (Array.isArray(b.images) ? b.images : parseJson<string[]>(b.images, [])).filter(Boolean)
  if (b.categoryId !== undefined) {
    const cats = await rawCategories()
    out.category = b.categoryId ? cats.find(c => c.id === b.categoryId)?.name ?? null : null
  }
  const attrs: Record<string, string> = {}
  if (b.productType !== undefined) attrs.productType = String(b.productType || "spare_part")
  if (b.shortDesc !== undefined && b.shortDesc) attrs.shortDesc = String(b.shortDesc)
  if (b.isFeatured !== undefined) attrs.featured = b.isFeatured ? "true" : "false"
  if (b.tags !== undefined) attrs.tags = typeof b.tags === "string" ? b.tags : JSON.stringify(b.tags ?? [])
  if (b.meta !== undefined) attrs.meta = typeof b.meta === "string" ? b.meta : JSON.stringify(b.meta ?? {})
  if (Object.keys(attrs).length) out.industry_attributes = attrs
  return out
}

export async function createProduct(b: Record<string, unknown>) {
  const body = await productToApi(b)
  if (b.stock !== undefined && b.stock !== null && b.stock !== "" && Number(b.stock) > 0) body.opening_stock = Number(b.stock)
  for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k]
  return hudumika.post<ApiProduct>("/v1/gulax/store/products", body)
}

/**
 * Edits the product. A changed stock figure is booked as a counted
 * adjustment (an inventory movement with a reason), never written over.
 */
export async function updateProduct(id: string, b: Record<string, unknown>) {
  const body = await productToApi(b)
  for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k]
  if (Object.keys(body).length) await hudumika.patch(`/v1/gulax/store/products/${encodeURIComponent(id)}`, body)
  if (b.stock !== undefined && b.stock !== null && b.stock !== "") {
    const current = await getProduct(id)
    const delta = Number(b.stock) - Number(current?.onHand ?? 0) // a count is of the shelf, held units included
    if (current?.trackInventory && Math.abs(delta) > 1e-9) {
      await hudumika.post(`/v1/gulax/store/products/${encodeURIComponent(id)}/stock`, { kind: "adjust", quantity: delta, reason: "Stock count corrected in the Gulax store" })
    }
  }
}

export async function archiveProduct(id: string) {
  return hudumika.delete(`/v1/gulax/store/products/${encodeURIComponent(id)}`)
}

// ── Orders ──────────────────────────────────────────────────────────────

type ApiOrder = {
  id: string; order_number: string; invoice_id: string; status: string; payment_method: string | null
  customer_id: string | null; customer_name: string; customer_email: string | null; customer_phone: string | null
  shipping_address: unknown; notes: string | null; source: string; created_at: string; updated_at: string
  submitted_payment_ref?: string | null; payment_verification_status?: string | null
  payment_destination_id?: string | null; payment_verified_by?: string | null; payment_verified_at?: string | null
  payment_rejected_reason?: string | null; payment_reversed_at?: string | null
  payment_reversed_by?: string | null; payment_reversal_reason?: string | null
  net?: number; tax?: number; total?: number; received?: number; invoice_status?: string; invoice_number?: string; currency?: string
}

/** Payment state from the FinOps invoice: what was actually received. */
function paymentStatus(o: ApiOrder) {
  if (o.invoice_status === "Void") return "refunded"
  const total = Number(o.total ?? 0); const received = Number(o.received ?? 0)
  if (received <= 0) return o.payment_verification_status === "reversed" ? "reversed" : "unpaid"
  return received + 0.005 >= total ? "paid" : "partial"
}

export type StoreOrder = {
  id: string; orderNumber: string; status: string; paymentStatus: string; paymentMethod: string | null
  paymentVerificationStatus: string; submittedPaymentRef: string | null; paymentDestinationId: string | null
  paymentVerifiedAt: string | null; paymentRejectedReason: string | null
  paymentReversedAt: string | null; paymentReversalReason: string | null
  customerId: string | null; customerName: string; customerEmail: string | null; customerPhone: string | null
  subtotal: number; discountAmount: number; taxAmount: number; shippingAmount: number; total: number; received: number; balance: number
  notes: string | null; source: string; shippingAddress: string | null; createdAt: string; updatedAt: string
  invoiceId: string; invoiceNumber: string | null; currency: string
}

function toOrder(o: ApiOrder): StoreOrder {
  const total = Number(o.total ?? 0); const received = Number(o.received ?? 0)
  return {
    id: o.id, orderNumber: o.order_number, status: o.status, paymentStatus: paymentStatus(o), paymentMethod: o.payment_method,
    paymentVerificationStatus: o.payment_verification_status ?? "not_required",
    submittedPaymentRef: o.submitted_payment_ref ?? null,
    paymentDestinationId: o.payment_destination_id ?? null,
    paymentVerifiedAt: o.payment_verified_at ?? null,
    paymentRejectedReason: o.payment_rejected_reason ?? null,
    paymentReversedAt: o.payment_reversed_at ?? null,
    paymentReversalReason: o.payment_reversal_reason ?? null,
    customerId: o.customer_id ?? null, customerName: o.customer_name, customerEmail: o.customer_email, customerPhone: o.customer_phone,
    subtotal: Number(o.net ?? 0), discountAmount: 0, taxAmount: Number(o.tax ?? 0), shippingAmount: 0, total, received,
    balance: Math.max(0, Math.round((total - received) * 100) / 100),
    notes: o.notes, source: o.source, shippingAddress: o.shipping_address ? JSON.stringify(o.shipping_address) : null,
    createdAt: o.created_at, updatedAt: o.updated_at, invoiceId: o.invoice_id, invoiceNumber: o.invoice_number ?? null, currency: o.currency ?? "TZS",
  }
}

export async function listOrders(q: { status?: string | null; limit?: number; offset?: number }) {
  const { orders } = await hudumika.get<{ orders: ApiOrder[] }>("/v1/gulax/store/orders", { status: q.status ?? undefined, limit: q.limit ?? 50, offset: q.offset ?? 0 })
  return orders.map(toOrder)
}

export async function getOrder(id: string) {
  try {
    const res = await hudumika.get<{
      order: ApiOrder
      items: { id: string; product_id: string | null; name: string; quantity: string | number; unit_price: string | number }[]
      payments: {
        id: string; amount: string | number; method: string | null; payment_date: string; note: string | null
        reverses_payment_id?: string | null; reversed_at?: string | null; reversal_reason?: string | null; reversal_journal_entry_id?: string | null
      }[]
    }>(`/v1/gulax/store/orders/${encodeURIComponent(id)}`)
    const products = await Promise.all([...new Set(res.items.map(i => i.product_id).filter(Boolean))].map(pid => getProduct(pid as string)))
    const sku = new Map(products.filter(Boolean).map(p => [p!.id, p!.sku]))
    return {
      order: toOrder(res.order),
      items: res.items.map(i => ({
        id: i.id, productId: i.product_id, productName: i.name, productSku: i.product_id ? sku.get(i.product_id) ?? null : null,
        price: Number(i.unit_price), quantity: Number(i.quantity), total: Math.round(Number(i.unit_price) * Number(i.quantity) * 100) / 100,
      })),
      payments: res.payments.map(p => ({
        id: p.id, amount: Number(p.amount), method: p.method, date: p.payment_date, note: p.note,
        reversesPaymentId: p.reverses_payment_id ?? null, reversedAt: p.reversed_at ?? null,
        reversalReason: p.reversal_reason ?? null, reversalJournalEntryId: p.reversal_journal_entry_id ?? null,
      })),
    }
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null
    throw e
  }
}

export async function createOrder(b: Record<string, unknown>) {
  const items = Array.isArray(b.items) ? (b.items as { productId?: string; serviceId?: string; quantity?: number; price?: number }[]) : []
  if (items.length === 0 || items.some(i => !i.productId && !i.serviceId)) {
    throw Object.assign(new Error("Add at least one product or service to the order."), { status: 400 })
  }
  const created = await hudumika.post<{
    id: string
    order_number: string
    invoice_id: string
    invoice_number?: string | null
    total?: number
    submitted_payment_ref?: string | null
    payment_verification_status?: string
    replayed?: boolean
  }>("/v1/gulax/store/orders", {
    request_key: String(b.requestKey || crypto.randomUUID()),
    customer_id: b.customerId || undefined, customer_name: b.customerName || undefined,
    customer_email: b.customerEmail || undefined, customer_phone: b.customerPhone || undefined,
    payment_method: b.paymentMethod || undefined,
    submitted_payment_ref: b.submittedPaymentRef || undefined,
    payment_destination_id: b.paymentDestinationId || undefined,
    notes: b.notes || undefined,
    shipping_address: b.shippingAddress && typeof b.shippingAddress === "object" ? b.shippingAddress : undefined,
    source: (b.source as string) || "counter",
    items: items.map(i => ({
      ...(i.productId ? { product_id: i.productId } : {}),
      ...(i.serviceId ? { service_id: i.serviceId } : {}),
      quantity: Number(i.quantity) || 1,
      ...(i.price !== undefined ? { unit_price: Number(i.price) } : {}),
    })),
  })
  return {
    ...created,
    orderNumber: created.order_number,
    invoiceNumber: created.invoice_number ?? null,
    submittedPaymentRef: created.submitted_payment_ref ?? null,
    paymentVerificationStatus: created.payment_verification_status ?? "unverified",
  }
}

/**
 * Status changes go to the order; "paid" is never set by hand. A payment is
 * recorded against the FinOps invoice (amount = the balance) with a request
 * key, so a double-click records it once.
 */
export async function updateOrder(id: string, b: Record<string, unknown>) {
  const patch: Record<string, unknown> = {}
  if (b.status) patch.status = b.status
  if (b.notes) patch.notes = b.notes
  if (b.paymentMethod) patch.payment_method = b.paymentMethod
  if (b.reason) patch.reason = b.reason
  if (Object.keys(patch).length) await hudumika.patch(`/v1/gulax/store/orders/${encodeURIComponent(id)}`, patch)
  if (b.paymentStatus === "paid") {
    const current = await getOrder(id)
    if (current && current.order.balance > 0) {
      await hudumika.post(`/v1/gulax/store/orders/${encodeURIComponent(id)}/payments`, {
        amount: current.order.balance, method: (b.paymentMethod as string) || current.order.paymentMethod || "cash",
        request_key: String(b.requestKey || `settle-${id}-${current.order.received}`),
      })
    }
  }
}

export async function payInvoice(invoiceId: string, b: { amount: number; method?: string; requestKey: string; note?: string }) {
  return hudumika.post(`/v1/gulax/store/invoices/${encodeURIComponent(invoiceId)}/payments`, {
    amount: b.amount, method: b.method, note: b.note, request_key: b.requestKey,
  })
}

export async function verifyOrderPayment(
  orderId: string,
  b: { action: "verify" | "reject"; verifiedRef?: string; reason?: string; recordPaymentAmount?: number; requestKey?: string },
) {
  return hudumika.post(`/v1/gulax/store/orders/${encodeURIComponent(orderId)}/verify-payment`, {
    action: b.action,
    ...(b.verifiedRef ? { verified_ref: b.verifiedRef } : {}),
    ...(b.reason ? { reason: b.reason } : {}),
    ...(b.recordPaymentAmount !== undefined ? { record_payment_amount: b.recordPaymentAmount } : {}),
    ...(b.requestKey ? { request_key: b.requestKey } : {}),
  })
}

export async function reverseOrderPayment(
  orderId: string,
  b: { paymentId?: string; reason: string; requestKey: string },
) {
  return hudumika.post(`/v1/gulax/store/orders/${encodeURIComponent(orderId)}/reverse-payment`, {
    ...(b.paymentId ? { payment_id: b.paymentId } : {}),
    reason: b.reason,
    request_key: b.requestKey,
  })
}

export async function reverseInvoicePaymentDirect(
  invoiceId: string,
  paymentId: string,
  b: { reason: string; requestKey: string },
) {
  return hudumika.post(`/v1/invoices/${encodeURIComponent(invoiceId)}/payments/${encodeURIComponent(paymentId)}/reverse`, {
    reason: b.reason,
    request_key: b.requestKey,
  })
}

export async function getStats() {
  const [s, recent] = await Promise.all([
    hudumika.get<{
      totalProducts: number; activeProducts: number; lowStock: number; outOfStock: number;
      totalOrders: number; pendingOrders: number; monthOrders?: number; monthRevenue?: number;
      revenue: number; received: number; stockValue: number;
    }>("/v1/gulax/store/stats"),
    listOrders({ limit: 5 }),
  ])
  return {
    ...s,
    totalRevenue: s.revenue,
    monthOrders: s.monthOrders ?? 0,
    monthRevenue: s.monthRevenue ?? 0,
    recentOrders: recent.slice(0, 5).map(o => ({ id: o.id, orderNumber: o.orderNumber, customerName: o.customerName, total: o.total, status: o.status, createdAt: o.createdAt })),
  }
}

/** The sales tax the store puts on every order line (the tenant's default SALES tax code), so the till shows the invoice's own total. */
export const getPosConfig = () => hudumika.get<{ tax: { name: string; rate: number } | null }>("/v1/gulax/store/pos-config")

export interface StorePaymentGatewayOption {
  id: string
  name: string
  category: "card" | "mobile" | "bank"
  sandbox: boolean
  is_active: boolean
  hosted_checkout: boolean
}

export interface StorePaymentOptions {
  hudupay: {
    available: boolean
    mode: "live" | "simulated" | "off"
    label: string
    currency: string
    petti_wallet_count: number
  }
  active_gateway: {
    id: string
    name: string
    sandbox: boolean
    hosted_checkout: boolean
  } | null
  gateways: StorePaymentGatewayOption[]
  payment_link_base: string
}

export interface OrderPaymentLinkResult {
  channel: "hudupay" | "gateway" | "invoice_link"
  mode?: "live" | "simulated" | "off"
  gateway?: string
  gateway_name?: string
  sandbox?: boolean
  online_checkout?: boolean
  payment_link: string
  invoice_payment_link: string
  checkout_url: string | null
  tx_ref?: string
  amount: number
  total: number
  currency: string
  invoice_id: string
  invoice_number: string
  order_number: string
  hudupay_request?: {
    id: string
    reference: string
    amount: number
    currency: string
    msisdn: string
    status: "PENDING" | "SUCCESS" | "FAILED"
    failure_message: string | null
    simulated: boolean
  } | null
  warning?: string | null
}

export interface OrderPaymentStatusResult {
  order_id: string
  order_number: string
  status: string
  payment_verification_status: string
  invoice_id: string
  invoice_number: string
  invoice_status: string
  currency: string
  total: number
  received: number
  balance: number
  paid: boolean
  payment_link: string
  hudupay: {
    mode: "live" | "simulated" | "off"
    requests: Array<{
      id: string
      reference: string
      amount: number
      currency: string
      msisdn: string
      status: "PENDING" | "SUCCESS" | "FAILED"
      failure_message: string | null
      simulated: boolean
    }>
  }
  checkout_sessions: Array<{
    id: string
    gateway: string
    tx_ref: string
    amount: number
    currency: string
    status: "pending" | "settled" | "failed"
  }>
}

export const getPaymentOptions = () =>
  hudumika.get<StorePaymentOptions>("/v1/gulax/store/payment-options")

export const createOrderPaymentLink = (
  orderId: string,
  b: {
    channel: "hudupay" | "gateway" | "invoice_link"
    gatewayId?: string
    phone?: string
    customerEmail?: string
    customerName?: string
  },
) =>
  hudumika.post<OrderPaymentLinkResult>(
    `/v1/gulax/store/orders/${encodeURIComponent(orderId)}/payment-link`,
    {
      channel: b.channel,
      ...(b.gatewayId ? { gateway_id: b.gatewayId } : {}),
      ...(b.phone ? { phone: b.phone } : {}),
      ...(b.customerEmail ? { customer_email: b.customerEmail } : {}),
      ...(b.customerName ? { customer_name: b.customerName } : {}),
    },
  )

export const getOrderPaymentStatus = (orderId: string) =>
  hudumika.get<OrderPaymentStatusResult>(
    `/v1/gulax/store/orders/${encodeURIComponent(orderId)}/payment-status`,
  )
