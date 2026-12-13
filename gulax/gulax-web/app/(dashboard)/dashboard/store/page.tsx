import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Spares Store Overview",
  description: "Monitor counter and storefront orders, top spare parts, revenue, and verified settlements.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
