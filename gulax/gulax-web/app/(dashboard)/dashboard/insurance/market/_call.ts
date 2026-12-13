/** Browser-side call to the insurance marketplace proxy. Throws the API's own message on refusal. */
export async function im<T = unknown>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/insurance-market/${path}`, { method, headers: body !== undefined ? { "Content-Type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error ?? "Something went wrong")
  return d as T
}
