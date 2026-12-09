"use server"

import { refresh } from "next/cache"
import { publicRequest } from "@/lib/hudumika/public"

/** A contractor's report on a shared job card, sent with only the link's token. */
export async function sendReport(token: string, input: { summary: string; hours?: number; charge: number; invoice_ref?: string; report_key: string }) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return { ok: false as const, error: "This link is not valid." }
  try { await publicRequest("POST", `/v1/gereji-share/${token}/report`, input); refresh(); return { ok: true as const } }
  catch (e) { return { ok: false as const, error: (e as Error).message } }
}
