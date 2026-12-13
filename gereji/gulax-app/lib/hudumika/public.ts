import "server-only"
import { HudumikaError } from "./client"

/**
 * Calls to Hudumika's public, token-scoped endpoints (no user session), such as a supplier's
 * private link. The token in the path is the only credential; nothing else is sent.
 */
const apiBase = () => (process.env.HUDUMIKA_API_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "")

export async function publicRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(apiBase() + path, {
    method,
    headers: { accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  })
  const text = await res.text()
  let data: unknown = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) {
    const msg = data && typeof data === "object" && "error" in data ? String((data as { error: unknown }).error) : `Request failed (${res.status})`
    throw new HudumikaError(res.status, msg, data)
  }
  return data as T
}
