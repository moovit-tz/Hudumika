import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Spare Part Details",
  description: "View and update spare-part pricing, stock levels, supplier links, and movement history.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
