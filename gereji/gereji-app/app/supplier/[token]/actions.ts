"use server"

import { refresh } from "next/cache"
import { publicRequest } from "@/lib/hudumika/public"

/**
 * The supplier's edits, sent to Hudumika with only the link's token. Hudumika checks the token
 * (hash, expiry, withdrawal) on every call and limits it to this supplier's own listings.
 */
export type ListingInput = {
  name: string; part_number?: string | null; brand?: string | null; category?: string | null; description?: string | null
  condition: "new" | "oem" | "aftermarket" | "used" | "refurbished"; unit_price: number
  available_qty?: number | null; lead_time_days?: number | null; is_active?: boolean
}
type Result = { ok: true } | { ok: false; error: string }

const tokenOk = (t: string) => /^[A-Za-z0-9_-]{20,100}$/.test(t)

export async function addListing(token: string, input: ListingInput): Promise<Result> {
  if (!tokenOk(token)) return { ok: false, error: "This link is not valid." }
  try { await publicRequest("POST", `/v1/gereji-supplier-link/${token}/listings`, input); refresh(); return { ok: true } }
  catch (e) { return { ok: false, error: (e as Error).message } }
}

export async function updateListing(token: string, id: string, input: Partial<ListingInput>): Promise<Result> {
  if (!tokenOk(token) || !/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "This link is not valid." }
  try { await publicRequest("PATCH", `/v1/gereji-supplier-link/${token}/listings/${id}`, input); refresh(); return { ok: true } }
  catch (e) { return { ok: false, error: (e as Error).message } }
}
