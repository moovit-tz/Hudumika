import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Edit Store Product",
  description: "Update product pricing, trade tier eligibility, stock quantities, and store visibility.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
