import "server-only"
import { hudumika, HudumikaError } from "@/lib/hudumika/client"
import { gulaxApi } from "@/lib/hudumika/gulax-api"
import { listProducts, listCategories, createCategory, createProduct, updateProduct, archiveProduct, type StoreProduct } from "@/lib/data/store"
import { listVehicles, createVehicle, updateVehicle, deleteVehicle } from "@/lib/data/vehicles"
import { listCustomers } from "@/lib/data/customers"
import { listAssets, type AssetRow } from "@/lib/data/assets"
import { listBranches } from "@/lib/data/branches"
import { listHireRates, type HireRate } from "@/lib/data/hire"
import { getWorkspace, currencyFor } from "@/lib/data/workspace"
import { IMPORT_SPECS, IMPORT_MAX_ROWS, matchOption, normHeading, type ImportField, type ImportKind } from "./fields"

/**
 * Spreadsheet import engine. The popup sends rows already keyed by field (after column matching);
 * each row is checked here, compared with what's stored, and then written through the list's own
 * create/update calls as the signed-in user, so imported rows obey exactly the rules typed-in ones do.
 * Every import is logged in Hudumika (/v1/gulax/imports) with the values it replaced, for undo.
 */

export type RawRow = Record<string, string>
export type RowAction = "create" | "update" | "unchanged" | "skip" | "error"

export type CheckedRow = {
  row: number
  key: string
  label: string
  action: RowAction
  /** Labels of the fields an update would change. */
  changes: string[]
  errors: string[]
  warnings: string[]
}

type Work = CheckedRow & {
  data: Record<string, unknown>
  match: { id: string; current: Record<string, unknown> } | null
}

export type ApplyResult = CheckedRow & { done: "created" | "updated" | "skipped" | "failed"; error?: string }
export type ImportItem = { id: string; action: "created" | "updated"; key: string; label: string; before?: Record<string, unknown> }
export type ImportContext = { industry?: string | null }

// ── Cells ──────────────────────────────────────────────────────────────

const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === ""

function parseNumber(raw: string): number | null {
  // "TSh 1,280,000", "1 280 000.50", "(250)" → numbers; anything else is not one.
  let s = raw.trim().replace(/^(tsh|tzs|ksh|kes|ush|ugx|usd|\$|€|£)\s*/i, "").replace(/\s*(tsh|tzs|kes|ugx|usd)$/i, "")
  const neg = /^\(.*\)$/.test(s)
  s = s.replace(/[()]/g, "").replace(/[\s,](?=\d{3}\b)/g, "").replace(/,/g, "")
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? (neg ? -n : n) : null
}

function parseDate(raw: string): string | null {
  const s = raw.trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return iso(+m[1], +m[2], +m[3])
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/) // East Africa writes day first
  if (m) return iso(+m[3], +m[2], +m[1])
  if (/^\d{5}$/.test(s)) { // an Excel serial date that reached us as a number
    const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000)
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
  }
  return null
}
function iso(y: number, mo: number, d: number) {
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

/** Read one cell for a field. undefined = not given (leave alone / default). */
function cell(f: ImportField, raw: string | undefined, errors: string[]): unknown {
  if (blank(raw)) return undefined
  const s = String(raw).trim()
  switch (f.type) {
    case "number": case "int": {
      const n = parseNumber(s)
      if (n === null) { errors.push(`${f.label} "${s}" isn't a number`); return undefined }
      if (n < 0) { errors.push(`${f.label} can't be negative`); return undefined }
      if (f.type === "int" && !Number.isInteger(n)) { errors.push(`${f.label} must be a whole number`); return undefined }
      return n
    }
    case "date": {
      const d = parseDate(s)
      if (!d) errors.push(`${f.label} "${s}" isn't a date (use YYYY-MM-DD or DD/MM/YYYY)`)
      return d ?? undefined
    }
    case "bool": case "enum": {
      const v = matchOption(f, s)
      if (v === null) { errors.push(`${f.label} "${s}" isn't one of: ${(f.options ?? []).map(o => o.label).join(", ")}`); return undefined }
      return f.type === "bool" ? v === "true" : v
    }
    default:
      if (s.length > 500) { errors.push(`${f.label} is longer than 500 characters`); return undefined }
      return s
  }
}

const same = (a: unknown, b: unknown) => {
  if (blank(a) && blank(b)) return true
  if (typeof a === "number" || typeof b === "number") return Math.abs(Number(a) - Number(b)) < 1e-6
  if (typeof a === "boolean" || typeof b === "boolean") return Boolean(a) === Boolean(b)
  return normHeading(String(a ?? "")) === normHeading(String(b ?? ""))
}

const message = (e: unknown) => e instanceof HudumikaError ? e.message : e instanceof Error ? e.message : "Couldn't save this row"
const forbidden = (e: unknown) => e instanceof HudumikaError && e.status === 403

// ── Adapters ───────────────────────────────────────────────────────────

type Adapter<C> = {
  load(ctx: ImportContext): Promise<C>
  /** Fill key/label/data/match, add errors; the engine works out the action and changes. */
  check(w: Work, c: C): void
  /** Field key → current value, for the fields this row gives. */
  current(match: Work["match"], key: string): unknown
  /** Optional one-off work before rows are written in parallel (e.g. shared lookups). */
  prepare?(rows: Work[], c: C): Promise<void>
  create(w: Work, c: C): Promise<{ id: string; warnings?: string[] }>
  update(w: Work, changed: string[], c: C): Promise<Record<string, unknown>>
  undo(item: ImportItem): Promise<void>
}

const fieldsOf = (kind: ImportKind) => Object.fromEntries(IMPORT_SPECS[kind].fields.map(f => [f.key, f]))

// Store products ─ matched on SKU.
type ProductCtx = { bySku: Map<string, StoreProduct>; categories: Map<string, string>; newCategories: Set<string> }
const products: Adapter<ProductCtx> = {
  async load() {
    const all: StoreProduct[] = []
    for (let offset = 0; offset < 20000; offset += 200) {
      const page = await listProducts({ limit: 200, offset })
      all.push(...page)
      if (page.length < 200) break
    }
    const cats = await listCategories()
    return {
      bySku: new Map(all.filter(p => p.sku && p.status !== "archived").map(p => [normHeading(p.sku!), p])),
      categories: new Map(cats.map(c => [normHeading(c.name), c.id])),
      newCategories: new Set(),
    }
  },
  check(w, c) {
    const sku = String(w.data.sku ?? "")
    w.key = sku
    const p = sku ? c.bySku.get(normHeading(sku)) : undefined
    w.label = String(w.data.name ?? p?.name ?? sku)
    if (p) w.match = { id: p.id, current: { ...p, category: p.categoryName } }
    if (w.data.category && !c.categories.has(normHeading(String(w.data.category)))) {
      w.warnings.push(`New category "${w.data.category}"`)
    }
  },
  current(m, key) {
    const p = m!.current as unknown as StoreProduct & { category: string | null }
    return key === "stock" ? p.onHand : (p as unknown as Record<string, unknown>)[key]
  },
  async prepare(rows, c) {
    // Create each new category once, before rows run in parallel and race to make the same one.
    for (const w of rows) if (w.data.category) await categoryId(String(w.data.category), c)
  },
  async create(w, c) {
    const body: Record<string, unknown> = { ...w.data, status: w.data.status ?? "active", type: w.data.type ?? "product" }
    if (w.data.category) body.categoryId = await categoryId(String(w.data.category), c)
    delete body.category
    const p = await createProduct(body) as { id: string }
    return { id: p.id }
  },
  async update(w, changed, c) {
    const body: Record<string, unknown> = {}
    const before: Record<string, unknown> = {}
    const cur = w.match!.current as unknown as StoreProduct
    for (const k of changed) {
      if (k === "category") { body.categoryId = await categoryId(String(w.data.category), c); before.categoryId = cur.categoryId ?? "" }
      else { body[k] = w.data[k]; before[k] = k === "stock" ? cur.onHand : (cur as unknown as Record<string, unknown>)[k] ?? "" }
    }
    await updateProduct(w.match!.id, body)
    return before
  },
  async undo(item) {
    if (item.action === "created") await archiveProduct(item.id)
    else await updateProduct(item.id, item.before ?? {})
  },
}
async function categoryId(name: string, c: ProductCtx) {
  const k = normHeading(name)
  const have = c.categories.get(k)
  if (have) return have
  const made = await createCategory({ name: name.trim() }) as { category?: { id: string }; id?: string }
  const id = made.category?.id ?? made.id ?? ""
  c.categories.set(k, id)
  return id
}

// Hire equipment ─ an asset plus its hire rate cards; matched on asset code, else serial.
type Card = { rate: number; currency: string; minimum_units: number; rounding: string; grace_minutes: number; late_rate: number; deposit_amount: number }
type EquipCtx = {
  byCode: Map<string, AssetRow>; bySerial: Map<string, AssetRow>; branches: Map<string, string>; branchName: Map<string, string>
  rates: Map<string, Record<string, Card>>; currency: string
}
const BASIS: [string, "day" | "elapsed_hour" | "meter_hour"][] = [["dayRate", "day"], ["hourRate", "elapsed_hour"], ["meterHourRate", "meter_hour"]]
const HOUR_METERS = ["engine_hours", "hydraulic_hours", "flight_hours"]
const DEFAULT_METER: Record<string, string> = { car: "km", motorcycle: "km", truck: "km", bus: "km", trailer: "km", plant: "engine_hours", generator: "engine_hours", marine: "engine_hours", agricultural: "engine_hours", aircraft: "flight_hours" }
const toCard = (r: HireRate & Record<string, unknown>): Card => ({
  rate: Number(r.rate), currency: String(r.currency), minimum_units: Number(r.minimum_units ?? 0), rounding: String(r.rounding ?? "up"),
  grace_minutes: Number(r.grace_minutes ?? 0), late_rate: Number(r.late_rate ?? r.rate), deposit_amount: Number(r.deposit_amount ?? 0),
})
const equipment: Adapter<EquipCtx> = {
  async load() {
    const [assets, branches, rates, ws] = await Promise.all([listAssets(), listBranches(), listHireRates(), getWorkspace().catch(() => null)])
    const live = assets.filter(a => a.status !== "disposed")
    const cards = new Map<string, Record<string, Card>>()
    for (const r of rates) {
      const m = cards.get(r.asset_id) ?? {}
      m[(r as unknown as { basis: string }).basis] = toCard(r as HireRate & Record<string, unknown>)
      cards.set(r.asset_id, m)
    }
    return {
      byCode: new Map(live.map(a => [normHeading(a.permanent_code), a])),
      bySerial: new Map(live.filter(a => a.serial_or_vin).map(a => [normHeading(a.serial_or_vin!), a])),
      branches: new Map(branches.map(b => [normHeading(b.name), b.id])),
      branchName: new Map(branches.map(b => [b.id, b.name])),
      rates: cards,
      currency: ws?.company ? currencyFor(ws.company.country) : "TZS",
    }
  },
  check(w, c) {
    const d = w.data
    const a: AssetRow | undefined = (d.code ? c.byCode.get(normHeading(String(d.code))) : undefined) ?? (d.serial ? c.bySerial.get(normHeading(String(d.serial))) : undefined)
    w.key = String(d.code ?? d.serial ?? "")
    w.label = String(d.name ?? a?.name ?? w.key)
    if (d.location && !c.branches.has(normHeading(String(d.location)))) w.errors.push(`Location "${d.location}" isn't one of your locations`)
    if (d.currency && !/^[A-Za-z]{3}$/.test(String(d.currency))) w.errors.push(`Currency "${d.currency}" isn't a 3-letter code`)
    if (a) {
      const cards = c.rates.get(a.id) ?? {}
      w.match = { id: a.id, current: {
        name: a.name, serial: a.serial_or_vin, registration: a.registration_or_hull, make: (a as Record<string, unknown>).make, model: (a as Record<string, unknown>).model,
        year: (a as Record<string, unknown>).model_year, location: a.branch_id ? c.branchName.get(a.branch_id) : null,
        dayRate: cards.day?.rate, hourRate: cards.elapsed_hour?.rate, meterHourRate: cards.meter_hour?.rate,
        deposit: Object.values(cards)[0]?.deposit_amount, minimumUnits: Object.values(cards)[0]?.minimum_units,
        assetClass: a.asset_class, meterType: a.meter_type, code: a.permanent_code,
        currency: Object.values(cards)[0]?.currency ?? d.currency,
      } }
      for (const k of ["assetClass", "meterType", "acquiredOn", "acquisitionCost", "currentMeter", "code"] as const) {
        if (d[k] !== undefined && !same(d[k], w.match.current[k])) w.warnings.push(`${fieldsOf("equipment")[k].label} isn't changed by an import; edit the asset to change it`)
        delete d[k]
      }
      if (d.meterHourRate !== undefined && !HOUR_METERS.includes(a.meter_type)) w.errors.push("Meter-hour rate needs equipment metered in hours")
      if ((d.deposit !== undefined || d.minimumUnits !== undefined) && !BASIS.some(([k, b]) => d[k] !== undefined || cards[b])) w.warnings.push("Deposit and minimum hire need a rate on the same row")
    } else {
      const meter = String(d.meterType ?? DEFAULT_METER[String(d.assetClass)] ?? "")
      if (!meter && d.assetClass) w.errors.push("Class Other needs a Meter (km, hours, cycles…)")
      if (d.meterHourRate !== undefined && meter && !HOUR_METERS.includes(meter)) w.errors.push("Meter-hour rate needs equipment metered in hours")
      if ((d.deposit !== undefined || d.minimumUnits !== undefined) && !BASIS.some(([k]) => d[k] !== undefined)) w.warnings.push("Deposit and minimum hire need a rate on the same row; they're ignored")
    }
  },
  current(m, key) { return m!.current[key] },
  async create(w, c) {
    const d = w.data
    const res = await hudumika.post<{ asset: { id: string } }>("/v1/gulax/assets", {
      asset_class: d.assetClass, name: d.name, permanent_code: d.code, serial_or_vin: d.serial, registration_or_hull: d.registration,
      make: d.make, model: d.model, model_year: d.year, meter_type: d.meterType, acquired_meter: 0, current_meter: d.currentMeter,
      branch_id: d.location ? c.branches.get(normHeading(String(d.location))) : undefined, acquired_on: d.acquiredOn,
      acquisition_cost: d.acquisitionCost || undefined, currency: d.acquisitionCost ? String(d.currency ?? c.currency).toUpperCase() : undefined,
    })
    const id = res.asset.id
    const warnings: string[] = []
    for (const [k, basis] of BASIS) {
      if (d[k] === undefined) continue
      try { await setRate(id, basis, { rate: Number(d[k]), currency: String(d.currency ?? c.currency).toUpperCase(), minimum_units: Number(d.minimumUnits ?? 0), deposit_amount: Number(d.deposit ?? 0) }) }
      catch (e) { warnings.push(`${fieldsOf("equipment")[k].label} not set: ${message(e)}`) }
    }
    return { id, warnings }
  },
  async update(w, changed, c) {
    const d = w.data
    const cur = w.match!.current
    const body: Record<string, unknown> = {}
    const before: Record<string, unknown> = {}
    const map: Record<string, string> = { name: "name", serial: "serial_or_vin", registration: "registration_or_hull", make: "make", model: "model", year: "model_year" }
    for (const k of changed) {
      if (map[k]) { body[map[k]] = d[k]; before[map[k]] = cur[k] ?? null }
      if (k === "location") { body.branch_id = c.branches.get(normHeading(String(d.location))); before.branch_id = cur.location ? c.branches.get(normHeading(String(cur.location))) ?? null : null }
    }
    if (Object.keys(body).length) await hudumika.patch(`/v1/gulax/assets/${w.match!.id}`, body)
    // Rate cards: set each given rate; a new deposit/minimum also re-issues the cards it applies to.
    const cards = c.rates.get(w.match!.id) ?? {}
    const beforeRates: Record<string, Card | null> = {}
    const termsChanged = changed.includes("deposit") || changed.includes("minimumUnits") || changed.includes("currency")
    for (const [k, basis] of BASIS) {
      const old = cards[basis]
      if (!changed.includes(k) && !(termsChanged && old)) continue
      const rate = d[k] !== undefined ? Number(d[k]) : old?.rate
      if (rate === undefined) continue
      beforeRates[basis] = old ?? null
      await setRate(w.match!.id, basis, {
        ...(old ?? {}), rate, currency: String(d.currency ?? old?.currency ?? c.currency).toUpperCase(),
        minimum_units: d.minimumUnits !== undefined ? Number(d.minimumUnits) : old?.minimum_units ?? 0,
        deposit_amount: d.deposit !== undefined ? Number(d.deposit) : old?.deposit_amount ?? 0,
        late_rate: old && old.late_rate !== old.rate ? old.late_rate : undefined,
      })
    }
    if (Object.keys(beforeRates).length) before.__rates = beforeRates
    return before
  },
  async undo(item) {
    if (item.action === "created") { await hudumika.delete(`/v1/gulax/assets/${item.id}`); return }
    const { __rates, ...fields } = (item.before ?? {}) as Record<string, unknown> & { __rates?: Record<string, Card | null> }
    if (Object.keys(fields).length) await hudumika.patch(`/v1/gulax/assets/${item.id}`, fields)
    if (__rates) {
      const live = await listHireRates(item.id)
      for (const [basis, card] of Object.entries(__rates)) {
        if (card) await setRate(item.id, basis as "day", card)
        else for (const r of live.filter(r => (r as unknown as { basis: string }).basis === basis)) await hudumika.delete(`/v1/gulax/hire/rates/${r.id}`)
      }
    }
  },
}
function setRate(assetId: string, basis: "day" | "elapsed_hour" | "meter_hour", card: Partial<Card> & { rate: number; currency: string }) {
  const body: Record<string, unknown> = { asset_id: assetId, basis, rate: card.rate, currency: card.currency, minimum_units: card.minimum_units ?? 0, deposit_amount: card.deposit_amount ?? 0 }
  if (card.rounding) body.rounding = card.rounding
  if (card.grace_minutes !== undefined) body.grace_minutes = card.grace_minutes
  if (card.late_rate !== undefined) body.late_rate = card.late_rate
  return hudumika.post("/v1/gulax/hire/rates", body)
}

// Services ─ in gulax-api; matched on industry + code, else industry + name.
type Svc = { id: string; industry_key: string; service_code: string; category: string; name: string; description: string | null; line_type: string; unit_label: string; currency: string; default_price: number; cost_price: number; estimated_hours: number | null; is_taxable: boolean; is_active: boolean }
type SvcCtx = { byCode: Map<string, Svc>; byName: Map<string, Svc>; industries: Map<string, string>; fallback: string; currency: string }
const SVC_FIELD: Record<string, keyof Svc> = { industry: "industry_key", name: "name", category: "category", price: "default_price", cost: "cost_price", unit: "unit_label", hours: "estimated_hours", lineType: "line_type", taxable: "is_taxable", active: "is_active", description: "description", currency: "currency", code: "service_code" }
const services: Adapter<SvcCtx> = {
  async load(ctx) {
    const [res, ws] = await Promise.all([
      gulaxApi.get<{ services: Svc[]; industries: { industry_key: string; display_name: string }[]; default_industry_key: string }>("/v1/gulax/services?auto_seed=false"),
      getWorkspace().catch(() => null),
    ])
    const industries = new Map<string, string>()
    for (const i of res.industries) { industries.set(normHeading(i.industry_key), i.industry_key); industries.set(normHeading(i.display_name), i.industry_key) }
    const want = ctx.industry && ctx.industry !== "all" ? industries.get(normHeading(ctx.industry)) : undefined
    return {
      byCode: new Map(res.services.map(s => [`${s.industry_key}|${normHeading(s.service_code)}`, s])),
      byName: new Map(res.services.map(s => [`${s.industry_key}|${normHeading(s.name)}`, s])),
      industries, fallback: want ?? res.default_industry_key, currency: ws?.company ? currencyFor(ws.company.country) : "TZS",
    }
  },
  check(w, c) {
    const d = w.data
    let ind = c.fallback
    if (d.industry) {
      const k = c.industries.get(normHeading(String(d.industry)))
      if (!k) w.errors.push(`Industry "${d.industry}" isn't one of yours`)
      else ind = k
    }
    d.industry = ind
    if (d.code && String(d.code).length < 2) w.errors.push("Service code needs at least 2 characters")
    if (d.name && String(d.name).length < 2) w.errors.push("Name needs at least 2 characters")
    if (d.category && String(d.category).length < 2) w.errors.push("Category needs at least 2 characters")
    const s: Svc | undefined = d.code ? c.byCode.get(`${ind}|${normHeading(String(d.code))}`) : d.name ? c.byName.get(`${ind}|${normHeading(String(d.name))}`) : undefined
    w.key = String(d.code ?? d.name ?? "")
    w.label = String(d.name ?? s?.name ?? w.key)
    if (s) w.match = { id: s.id, current: Object.fromEntries(Object.entries(SVC_FIELD).map(([k, col]) => [k, s[col]])) }
  },
  current(m, key) { return m!.current[key] },
  async create(w, c) {
    const d = w.data
    const res = await gulaxApi.post<{ service: { id: string } }>("/v1/gulax/services", {
      industry_key: d.industry, service_code: d.code, category: d.category, name: d.name, description: d.description ?? null,
      line_type: d.lineType ?? "labour", unit_label: d.unit ?? "service", currency: String(d.currency ?? c.currency).toUpperCase(),
      default_price: d.price, cost_price: d.cost ?? 0, estimated_hours: d.hours ?? null, is_taxable: d.taxable ?? true, is_active: d.active ?? true,
    })
    return { id: res.service.id }
  },
  async update(w, changed) {
    const body: Record<string, unknown> = {}
    const before: Record<string, unknown> = {}
    for (const k of changed) {
      const col = SVC_FIELD[k]
      if (!col || k === "code" || k === "industry") continue
      body[col] = k === "currency" ? String(w.data[k]).toUpperCase() : w.data[k]
      before[col] = w.match!.current[k] ?? null
    }
    if (Object.keys(body).length) await gulaxApi.patch(`/v1/gulax/services/${w.match!.id}`, body)
    return before
  },
  async undo(item) {
    if (item.action === "created") await gulaxApi.delete(`/v1/gulax/services/${item.id}`)
    else await gulaxApi.patch(`/v1/gulax/services/${item.id}`, item.before ?? {})
  },
}

// Vehicles ─ matched on registration, else VIN.
type VehCtx = { byPlate: Map<string, Record<string, unknown>>; byVin: Map<string, Record<string, unknown>>; customers: { id: string; name: string; phone: string | null }[] }
const plateKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "")
const vehicles: Adapter<VehCtx> = {
  async load() {
    const [list, customers] = await Promise.all([listVehicles(), listCustomers().catch(() => [])])
    return {
      byPlate: new Map(list.map(v => [plateKey(v.plate), v as unknown as Record<string, unknown>])),
      byVin: new Map(list.filter(v => v.vin).map(v => [plateKey(v.vin!), v as unknown as Record<string, unknown>])),
      customers: customers.map(c => ({ id: c.id, name: c.name, phone: c.phone })),
    }
  },
  check(w, c) {
    const d = w.data
    const v: Record<string, unknown> | undefined = (d.plate ? c.byPlate.get(plateKey(String(d.plate))) : undefined) ?? (d.vin ? c.byVin.get(plateKey(String(d.vin))) : undefined)
    w.key = String(d.plate ?? d.vin ?? "")
    w.label = [d.make ?? v?.make, d.model ?? v?.model].filter(Boolean).join(" ") || w.key
    if (d.year !== undefined && (Number(d.year) < 1900 || Number(d.year) > new Date().getFullYear() + 1)) w.errors.push(`Year ${d.year} doesn't look right`)
    if (d.customer !== undefined) {
      const raw = String(d.customer)
      const digits = raw.replace(/\D/g, "")
      const hits = c.customers.filter(x => normHeading(x.name) === normHeading(raw) || (digits.length >= 9 && (x.phone ?? "").replace(/\D/g, "").endsWith(digits.slice(-9))))
      if (hits.length === 1) d.customer = hits[0].id
      else {
        w.warnings.push(hits.length ? `Owner "${raw}" matches ${hits.length} customers; left as it is` : `Owner "${raw}" isn't a customer yet; left as it is`)
        delete d.customer
      }
    }
    if (v) {
      w.match = { id: String(v.id), current: v }
      if (d.plate && plateKey(String(d.plate)) !== plateKey(String(v.plate))) w.warnings.push(`Matched on VIN; its registration ${v.plate} isn't changed by an import`)
    }
  },
  current(m, key) { return key === "customer" ? m!.current.customerId : m!.current[key] },
  async create(w) {
    const { customer, ...rest } = w.data
    const v = await createVehicle({ ...rest, customerId: customer ?? undefined } as Parameters<typeof createVehicle>[0])
    return { id: v.id }
  },
  async update(w, changed) {
    const body: Record<string, unknown> = {}
    const before: Record<string, unknown> = {}
    for (const k of changed) {
      const col = k === "customer" ? "customerId" : k
      body[col] = w.data[k]
      before[col] = (k === "customer" ? w.match!.current.customerId : w.match!.current[k]) ?? ""
    }
    await updateVehicle(w.match!.id, body)
    return before
  },
  async undo(item) {
    if (item.action === "created") await deleteVehicle(item.id)
    else await updateVehicle(item.id, item.before ?? {})
  },
}

const ADAPTERS: Record<ImportKind, Adapter<any>> = { products, equipment, services, vehicles } // eslint-disable-line @typescript-eslint/no-explicit-any

// ── Engine ─────────────────────────────────────────────────────────────

async function checkAll(kind: ImportKind, rows: RawRow[], ctx: ImportContext) {
  if (rows.length > IMPORT_MAX_ROWS) throw new HudumikaError(400, `An import takes up to ${IMPORT_MAX_ROWS} rows at a time; this file has ${rows.length}. Split it into smaller files.`)
  const spec = IMPORT_SPECS[kind]
  const adapter = ADAPTERS[kind]
  const c = await adapter.load(ctx)
  const seen = new Map<string, number>()
  const out: Work[] = rows.map((raw, i) => {
    const w: Work = { row: i + 1, key: "", label: "", action: "create", changes: [], errors: [], warnings: [], data: {}, match: null }
    for (const f of spec.fields) {
      const v = cell(f, raw[f.key], w.errors)
      if (v !== undefined) w.data[f.key] = v
    }
    adapter.check(w, c)
    // A required cell that was given but unreadable already has its own error; only report truly empty ones.
    if (!w.match) for (const f of spec.fields) if (f.required && w.data[f.key] === undefined && blank(raw[f.key])) w.errors.push(`${f.label} is missing`)
    if (!w.key && !w.match && !w.errors.length && kind !== "services") w.errors.push(`${spec.fields.find(f => f.key === spec.matchOn || f.required)?.label} is missing`)
    const dupKey = w.match ? `id:${w.match.id}` : w.key ? `key:${normHeading(w.key)}` : ""
    if (dupKey) {
      const first = seen.get(dupKey)
      if (first) w.errors.push(`Same ${spec.noun} as row ${first}`)
      else seen.set(dupKey, w.row)
    }
    if (w.errors.length) w.action = "error"
    else if (w.match) {
      w.changes = spec.fields.filter(f => f.key !== spec.matchOn && w.data[f.key] !== undefined && !same(w.data[f.key], adapter.current(w.match, f.key))).map(f => f.key)
      w.action = w.changes.length ? "update" : "unchanged"
    }
    return w
  })
  return { out, c, adapter }
}

const rowView = (kind: ImportKind) => {
  const f = fieldsOf(kind)
  return (w: Work): CheckedRow => ({ row: w.row, key: w.key, label: w.label, action: w.action, changes: w.changes.map(k => f[k]?.label ?? k), errors: w.errors, warnings: w.warnings })
}

export async function previewImport(kind: ImportKind, rows: RawRow[], ctx: ImportContext) {
  const { out } = await checkAll(kind, rows, ctx)
  return summarise(out.map(rowView(kind)))
}

function summarise(rows: CheckedRow[]) {
  const count = (a: RowAction) => rows.filter(r => r.action === a).length
  return { counts: { create: count("create"), update: count("update"), unchanged: count("unchanged"), error: count("error") }, rows }
}

/** Run in small parallel batches: fast enough for a thousand rows, gentle on the API. */
async function pool<T>(items: T[], size: number, fn: (t: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) await fn(items[i++]) }))
}

export async function applyImport(kind: ImportKind, rows: RawRow[], opts: { onMatch: "update" | "skip"; fileName: string; sheetName?: string | null; ctx: ImportContext }) {
  const { out, c, adapter } = await checkAll(kind, rows, opts.ctx)
  const publicRow = rowView(kind)
  const results: ApplyResult[] = []
  const items: ImportItem[] = []
  let denied: string | null = null
  const todo = out.filter(w => w.action === "create" || (w.action === "update" && opts.onMatch === "update"))
  if (adapter.prepare) await adapter.prepare(todo, c)
  await pool(todo, 4, async w => {
    if (denied) { results.push({ ...publicRow(w), done: "failed", error: denied }); return }
    try {
      if (w.action === "create") {
        const r = await adapter.create(w, c)
        items.push({ id: r.id, action: "created", key: w.key, label: w.label })
        results.push({ ...publicRow(w), warnings: [...w.warnings, ...(r.warnings ?? [])], done: "created" })
      } else {
        const before = await adapter.update(w, w.changes, c)
        items.push({ id: w.match!.id, action: "updated", key: w.key, label: w.label, before })
        results.push({ ...publicRow(w), done: "updated" })
      }
    } catch (e) {
      if (forbidden(e)) denied = message(e)
      results.push({ ...publicRow(w), done: "failed", error: message(e) })
    }
  })
  for (const w of out) if (!todo.includes(w)) results.push({ ...publicRow(w), done: w.action === "error" ? "failed" : "skipped", error: w.action === "error" ? w.errors.join("; ") : undefined })
  results.sort((a, b) => a.row - b.row)
  const failures = results.filter(r => r.done === "failed").map(r => ({ row: r.row, key: r.key.slice(0, 200), error: (r.error ?? "Failed").slice(0, 500) }))
  let importId: string | null = null
  if (items.length) {
    const rec = await hudumika.post<{ import: { id: string } }>("/v1/gulax/imports", {
      kind, file_name: opts.fileName.slice(0, 200) || "import", sheet_name: opts.sheetName ?? null, on_match: opts.onMatch,
      rows_total: rows.length, rows_skipped: results.filter(r => r.done === "skipped").length, items, failures,
    })
    importId = rec.import.id
  }
  return {
    importId,
    counts: {
      created: results.filter(r => r.done === "created").length, updated: results.filter(r => r.done === "updated").length,
      skipped: results.filter(r => r.done === "skipped").length, failed: failures.length,
    },
    rows: results,
  }
}

export async function undoImport(id: string) {
  const { import: imp } = await hudumika.post<{ import: { id: string; kind: ImportKind; items: ImportItem[] } }>(`/v1/gulax/imports/${id}/undo`)
  const adapter = ADAPTERS[imp.kind]
  const results: { id: string; ok: boolean; error?: string; label: string }[] = []
  for (const item of [...imp.items].reverse()) {
    try { await adapter.undo(item); results.push({ id: item.id, ok: true, label: item.label }) }
    catch (e) { results.push({ id: item.id, ok: false, error: message(e).slice(0, 500), label: item.label }) }
  }
  await hudumika.post(`/v1/gulax/imports/${id}/undone`, { results: results.map(({ id, ok, error }) => ({ id, ok, error })) })
  return { undone: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok) }
}

export const listImports = (kind: ImportKind) =>
  hudumika.get<{ imports: Record<string, unknown>[] }>("/v1/gulax/imports", { kind, limit: 30 }).then(r => r.imports)
