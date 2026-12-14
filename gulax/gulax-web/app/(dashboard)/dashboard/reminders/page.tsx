import { buildPageMetadata } from "@/lib/seo"
import { listAssets } from "@/lib/data/assets"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Service Reminders",
  description: "Evaluate meter/calendar due rules and track SMS and notification reminder delivery.",
  index: false,
})

export default async function Page() {
  const assets = (await listAssets({ status: "active" }).catch(() => [])).filter(a => a.owner_customer_id)
  return <PageClient assets={assets.map(a => ({ id: a.id, label: `${a.name}${a.registration_or_hull ? ` · ${a.registration_or_hull}` : ""} · ${a.permanent_code}`, customer_id: a.owner_customer_id!, owner: a.owner_name ?? "" }))} />
}
