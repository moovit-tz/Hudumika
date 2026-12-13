import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Store Products & Services",
  description: "Manage retail and trade-priced spare parts, service packages, and stock levels.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
