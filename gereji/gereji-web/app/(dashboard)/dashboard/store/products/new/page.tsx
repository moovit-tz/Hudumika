import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "New Store Product",
  description: "Publish a new spare part or service SKU with retail, trade, and inventory settings.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
