import "server-only"
import { cache } from "react"
import { hudumika } from "@/lib/hudumika/client"
import { isBusinessType, type BusinessType } from "@/lib/business"

/** The signed-in user's Hudumika workspace (tenant) and their own record. Once per request. */
export const getWorkspace = cache(async () => {
  const me = await hudumika.get<{
    user: { id: string; name: string; role: string; avatar_url: string | null; email: string | null } | null
    tenant: { id: string; name: string; slug: string; logo_url: string | null; favicon_url?: string | null; primary_color: string | null; country: string | null; plan: string } | null
    business?: { type: string; declared: boolean; needs_setup: boolean }
  }>("/v1/gulax/me")
  return {
    business: { type: (isBusinessType(me.business?.type) ? me.business.type : "garage") as BusinessType, needsSetup: me.business?.needs_setup ?? false },
    user: me.user ? { id: me.user.id, name: me.user.name, role: me.user.role, avatarUrl: me.user.avatar_url, email: me.user.email } : null,
    company: me.tenant ? { id: me.tenant.id, name: me.tenant.name, slug: me.tenant.slug, logoUrl: me.tenant.logo_url, faviconUrl: me.tenant.favicon_url ?? null, country: me.tenant.country, plan: me.tenant.plan } : null,
  }
})

const CURRENCY_BY_COUNTRY: Record<string, string> = { TZ: "TZS", KE: "KES", UG: "UGX", RW: "RWF", BI: "BIF", ZM: "ZMW", MW: "MWK" }

/** Hudumika keeps no per-workspace base currency (FinOps defaults to TZS); follow the workspace's country. */
export const currencyFor = (country: string | null | undefined) => CURRENCY_BY_COUNTRY[(country ?? "").toUpperCase()] ?? "TZS"
