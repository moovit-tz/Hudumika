import { buildPageMetadata } from "@/lib/seo"
import { activeIndustry } from "@/lib/data/industry"
import ServicesPageClient from "./_services-client"

export const metadata = buildPageMetadata({
  title: "Services & Pricing",
  description:
    "Configure billable services and prices across every built-in and custom industry for job cards, estimates and POS billing.",
  index: false,
})

export default async function ServicesCatalogPage() {
  return <ServicesPageClient key={(await activeIndustry()) ?? "all"} />
}
