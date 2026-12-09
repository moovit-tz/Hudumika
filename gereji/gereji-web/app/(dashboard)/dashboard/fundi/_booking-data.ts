import "server-only"
import { hudumika } from "@/lib/hudumika/client"
import { gerejiApi } from "@/lib/hudumika/gereji-api"
import { listCustomers } from "@/lib/data/customers"
import { listTeam } from "@/lib/data/team"
import type { AssetRow } from "@/lib/data/assets"

/** Everything the booking form needs to pick from, read as the signed-in user. */
export async function bookingFormOptions() {
  const [customers, assets, industries, team] = await Promise.all([
    listCustomers(),
    hudumika.get<{ assets: AssetRow[] }>("/v1/gereji/assets", { status: "active" }),
    gerejiApi.get<{ available_built_in: { industry_key: string; display_name: string }[]; workspace_industries: { industry_key: string }[] }>("/v1/gereji/industries"),
    listTeam().catch(() => []),
  ])
  const enabled = new Set(industries.workspace_industries.map(i => i.industry_key))
  const industryOpts = industries.available_built_in
    .filter(i => enabled.size === 0 || enabled.has(i.industry_key))
    .map(i => ({ value: i.industry_key, label: i.display_name }))
  return {
    customers: customers.map(c => ({ value: c.id, label: c.name })),
    assets: assets.assets.map(a => ({
      id: a.id, ownerId: a.owner_customer_id,
      label: [a.name, a.registration_or_hull ?? a.permanent_code].filter(Boolean).join(" · "),
    })),
    industries: industryOpts.length ? industryOpts : [{ value: "cars", label: "Cars" }],
    team: team.filter(m => m.active).map(m => ({ value: m.id, label: m.name ?? m.email ?? "Unnamed" })),
  }
}
