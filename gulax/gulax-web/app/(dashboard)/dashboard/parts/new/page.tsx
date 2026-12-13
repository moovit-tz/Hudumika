import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "New Spare Part",
  description: "Add a spare part SKU, pricing, compatibility fitment, and stock threshold to workshop inventory.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
