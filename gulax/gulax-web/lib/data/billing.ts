import "server-only"
import { hudumika } from "@/lib/hudumika/client"
import { gulaxApi } from "@/lib/hudumika/gulax-api"
import {
  BILLING_PLANS,
  normalizeApiPackage,
  selectCurrencyPlans,
  type ApiPackage,
  type BillingPlanSpec,
} from "@/app/(dashboard)/dashboard/billing/_plans-catalog"

export type LiveAddon = {
  id: string
  code: string
  name: string
  description: string | null
  price: number
  currency: string
  purchased?: boolean
}

export async function fetchLivePlans(currency: string): Promise<{
  allPlans: BillingPlanSpec[]
  currencyPlans: BillingPlanSpec[]
}> {
  try {
    const res = await hudumika.get<{ data: ApiPackage[] }>("/v1/packages")
    const mapped = (res.data ?? [])
      .filter(p => p.is_active !== false)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map(normalizeApiPackage)
    if (mapped.length > 0) {
      return {
        allPlans: mapped,
        currencyPlans: selectCurrencyPlans(mapped, currency),
      }
    }
  } catch {
    // Fallback to synced baseline catalog if packages endpoint is temporarily unreachable.
  }
  return {
    allPlans: BILLING_PLANS,
    currencyPlans: selectCurrencyPlans(BILLING_PLANS, currency),
  }
}

export async function fetchLiveAddons(): Promise<LiveAddon[]> {
  try {
    const res = await hudumika.get<{ data: LiveAddon[] }>("/v1/addons")
    return res.data ?? []
  } catch {
    return []
  }
}

export async function fetchEnabledIndustries(): Promise<Array<{ industry_key: string; display_name: string; is_default?: boolean }>> {
  try {
    const res = await gulaxApi.get<{ workspace_industries?: Array<{ industry_key: string; display_name: string; is_enabled?: boolean; is_default?: boolean }> }>("/v1/gulax/industries")
    return (res.workspace_industries ?? []).filter(i => i.is_enabled !== false)
  } catch {
    return []
  }
}
