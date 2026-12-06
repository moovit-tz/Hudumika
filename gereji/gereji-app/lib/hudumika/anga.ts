import "server-only"
import { NextRequest } from "next/server"
import { hudumika, errorResponse } from "./client"

/**
 * ANGA on Hudumika (/v1/gereji/anga/*). Hudumika's ANGA tables mirror the
 * standalone app's 1:1, in snake_case with tenant_id; the ANGA screens were
 * written against camelCase rows with companyId. This layer translates keys
 * both ways, unwraps Hudumika's list envelopes ({ parts: [...] } → [...]),
 * turns Postgres numeric strings back into numbers for money/usage fields,
 * and maps the few synonyms the two vocabularies use (migration 948 added
 * the values that were genuinely different).
 */

const camelKey = (k: string) => (k === "tenant_id" ? "companyId" : k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase()))
const snakeKey = (k: string) => (k === "companyId" ? "tenant_id" : k.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`))
const NUMERIC_KEY = /(Minor|Percent|Hours|Cycles|Rate|Days|^quantity$|^sequence$|^version$|Qty$|Count$)/
// The screens (and the SLA clock) work with Date objects, as the SQLite rows gave them.
const DATE_KEY = /(At|Date|Until|^expiry$|Expiry|^requiredBy$)$/
const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/

// Same meaning, different words: Gereji UI ← → Hudumika.
const OUT: Record<string, Record<string, string>> = {
  status: { sent: "issued", rejected: "declined" }, // quotes only (see applyQuoteStatus)
  ownership: { CONSIGNMENT: "CONSIGNED" },
}
const IN: Record<string, Record<string, string>> = {
  status: { issued: "sent", declined: "rejected" },
  ownership: { CONSIGNED: "CONSIGNMENT" },
}

function toCamel(v: unknown, quote: boolean): unknown {
  if (Array.isArray(v)) return v.map(x => toCamel(x, quote))
  if (!v || typeof v !== "object" || v instanceof Date) return v
  const out: Record<string, unknown> = {}
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    const key = camelKey(k)
    let val = toCamel(raw, quote || k === "quote" || k === "quotes")
    if (typeof val === "string" && NUMERIC_KEY.test(key) && /^-?\d+(\.\d+)?$/.test(val)) val = Number(val)
    if (typeof val === "string" && DATE_KEY.test(key) && ISO.test(val)) val = new Date(val)
    if (typeof val === "string" && key === "ownership") val = OUT.ownership[val] ?? val
    if (typeof val === "string" && key === "status" && quote) val = OUT.status[val] ?? val
    out[key] = val
  }
  return out
}

function toSnake(v: unknown, quote: boolean): unknown {
  if (Array.isArray(v)) return v.map(x => toSnake(x, quote))
  if (!v || typeof v !== "object") return v
  const out: Record<string, unknown> = {}
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    let val = toSnake(raw, quote)
    if (typeof val === "string" && (k === "ownership" || (k === "to" && val in IN.ownership))) val = IN.ownership[val] ?? val
    if (typeof val === "string" && k === "status" && quote) val = IN.status[val] ?? val
    // The transition axis is a column name too.
    if (k === "axis" && val === "customsStatus") val = "customs_status"
    if (val === "") val = null // empty form fields mean "not set"
    out[snakeKey(k)] = val
  }
  return out
}

function dropNulls(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(dropNulls)
  if (!v || typeof v !== "object") return v
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== null).map(([k, x]) => [k, dropNulls(x)]))
}

/** Hudumika lists come as { things: [...] }; the screens expect the array. */
function unwrap(body: unknown): unknown {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const entries = Object.entries(body as Record<string, unknown>)
    if (entries.length === 1 && Array.isArray(entries[0][1])) return entries[0][1]
  }
  return body
}

const isQuotePath = (p: string) => /^\/quotes(\/|$)/.test(p)

export async function angaGet<T = unknown>(path: string, query?: Record<string, string | undefined>): Promise<T> {
  return toCamel(unwrap(await hudumika.get(`/v1/gereji/anga${path}`, query)), isQuotePath(path)) as T
}

export async function angaSend<T = unknown>(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const q = isQuotePath(path)
  let payload = body === undefined ? undefined : toSnake(body, q)
  // On create, an empty optional field is simply absent (Hudumika's create schemas don't take null).
  if (method === "POST") payload = dropNulls(payload)
  const res = method === "POST" ? await hudumika.post(`/v1/gereji/anga${path}`, payload)
    : method === "PATCH" ? await hudumika.patch(`/v1/gereji/anga${path}`, payload ?? {})
    : await hudumika.delete(`/v1/gereji/anga${path}`)
  return toCamel(unwrap(res), q) as T
}

/** Route-handler helper: proxy this request to the same ANGA path on Hudumika. */
export async function angaProxy(req: NextRequest, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, status = 200) {
  try {
    if (method === "GET") {
      const query: Record<string, string> = {}
      req.nextUrl.searchParams.forEach((v, k) => { query[snakeKey(k)] = v })
      return Response.json(await angaGet(path, query))
    }
    const body = method === "DELETE" ? undefined : await req.json().catch(() => ({}))
    return Response.json(await angaSend(method, path, body), { status: method === "POST" ? status : 200 })
  } catch (e) {
    return errorResponse(e)
  }
}

/**
 * A translated ANGA row. The screens' own prop types describe the fields they
 * use; the rows arrive from Hudumika at runtime, so loaders hand them through
 * as this one deliberate escape hatch rather than re-declaring every shape.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AngaRow = any
