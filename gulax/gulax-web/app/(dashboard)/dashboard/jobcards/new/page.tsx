import { buildPageMetadata } from "@/lib/seo"
import { activeIndustry, workspaceIndustries } from "@/lib/data/industry"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "New Job Card",
  description: "Check in a vehicle or equipment asset and open a new workshop service job card.",
  index: false,
})

export default async function Page({ searchParams }: { searchParams: Promise<{ vehicleId?: string; assetId?: string; customerId?: string }> }) {
  const [sp, industries, active] = await Promise.all([searchParams, workspaceIndustries(), activeIndustry()])
  // Opened from one vehicle or piece of equipment, the job already knows its industry.
  return <PageClient industries={industries} startIndustry={active ?? industries[0]?.key ?? "cars"} unitId={sp.vehicleId ?? sp.assetId} startCustomerId={sp.customerId} />
}
