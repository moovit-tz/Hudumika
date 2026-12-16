import "server-only"
import { cache } from "react"
import { cookies } from "next/headers"
import { INDUSTRY_COOKIE, type WorkspaceIndustry } from "@/lib/units"
import { fetchEnabledIndustries } from "./billing"

/** Industries this workspace works in, the default first. Once per request. */
export const workspaceIndustries = cache(async (): Promise<WorkspaceIndustry[]> => {
  const rows = await fetchEnabledIndustries()
  return rows.map(i => ({ key: i.industry_key, name: i.display_name, isDefault: i.is_default === true }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
})

/**
 * The industry chosen in the selector, or undefined for all of them. Ignored when the workspace has
 * only one, or no longer works in the chosen one, so records can never be hidden by a stale choice.
 * Lists opt in by passing this on; pages about one record never do.
 */
export async function activeIndustry(): Promise<string | undefined> {
  const chosen = (await cookies()).get(INDUSTRY_COOKIE)?.value
  if (!chosen) return undefined
  const all = await workspaceIndustries()
  return all.length > 1 && all.some(i => i.key === chosen) ? chosen : undefined
}
