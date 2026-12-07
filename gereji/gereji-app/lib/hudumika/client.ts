import "server-only"
import { headers } from "next/headers"
import { readSessionToken } from "./session-token"

/**
 * Gereji's only data source: Hudumika's API, called as the signed-in user
 * with their Ondi access token. Hudumika enforces everything (tenant,
 * role, the 'gereji' entitlement, Ondi scopes, RLS), so nothing here filters
 * by company: a token only ever sees its own workspace.
 *
 * Server-only (server components, route handlers, server actions). The
 * token comes from this request's session cookie; proxy.ts has already
 * refreshed it when needed.
 */

export class HudumikaError extends Error {
  constructor(public status: number, message: string, public body?: unknown) {
    super(message)
    this.name = "HudumikaError"
  }
}

const apiBase = () => (process.env.HUDUMIKA_API_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "")

type Query = Record<string, string | number | boolean | null | undefined>
type Options = { query?: Query; body?: unknown; signal?: AbortSignal }

async function request<T>(method: string, path: string, opts: Options = {}): Promise<T> {
  const token = await readSessionToken(await headers())
  if (!token?.accessToken) throw new HudumikaError(401, "Not signed in")

  const url = new URL(apiBase() + path)
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v))

  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${token.accessToken}`,
      accept: "application/json",
      ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    cache: "no-store",
    signal: opts.signal ?? AbortSignal.timeout(20_000),
  })
  const text = await res.text()
  const body = text ? safeJson(text) : null
  if (!res.ok) {
    const msg = (body && typeof body === "object" && ("error" in body || "message" in body))
      ? String((body as { error?: unknown; message?: unknown }).error ?? (body as { message?: unknown }).message)
      : `Hudumika ${method} ${path} failed (${res.status})`
    throw new HudumikaError(res.status, msg, body)
  }
  return body as T
}

function safeJson(text: string): unknown {
  try { return JSON.parse(text) } catch { return text }
}

export const hudumika = {
  get: <T>(path: string, query?: Query) => request<T>("GET", path, { query }),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, { body: body ?? {} }),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, { body }),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, { body }),
  delete: <T>(path: string) => request<T>("DELETE", path),
}

/**
 * A GET whose body isn't JSON (a CSV export): the response is passed through as-is, headers
 * included, so the browser gets the exact bytes Hudumika fingerprinted.
 */
export async function rawGet(path: string, query: Query = {}): Promise<Response> {
  const token = await readSessionToken(await headers())
  if (!token?.accessToken) throw new HudumikaError(401, "Not signed in")
  const url = new URL(apiBase() + path)
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v))
  const res = await fetch(url, { headers: { authorization: `Bearer ${token.accessToken}` }, cache: "no-store", signal: AbortSignal.timeout(60_000) })
  if (!res.ok) {
    const body = safeJson(await res.text())
    throw new HudumikaError(res.status, body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : `Export failed (${res.status})`, body)
  }
  const out = new Headers()
  for (const h of ["content-type", "content-disposition", "x-content-sha256", "x-row-count"]) { const v = res.headers.get(h); if (v) out.set(h, v) }
  return new Response(res.body, { status: 200, headers: out })
}

/** Route-handler helper: turn a HudumikaError into the same status for the browser. */
export function errorResponse(e: unknown): Response {
  if (e instanceof HudumikaError) return Response.json({ error: e.message }, { status: e.status })
  // A check in lib/data that refused the request itself (status 4xx).
  const status = (e as { status?: unknown })?.status
  if (typeof status === "number" && status >= 400 && status < 500) return Response.json({ error: (e as Error).message }, { status })
  console.error(e)
  return Response.json({ error: "Something went wrong" }, { status: 500 })
}
