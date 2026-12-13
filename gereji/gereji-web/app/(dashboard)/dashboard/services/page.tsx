import { buildPageMetadata } from "@/lib/seo"
import ServicesPageClient from "./_services-client"

export const metadata = buildPageMetadata({
  title: "Services & Pricing",
  description:
    "Configure billable services and prices across every built-in and custom industry for job cards, estimates and POS billing.",
  index: false,
})

export default function ServicesCatalogPage() {
  return <ServicesPageClient />
}
