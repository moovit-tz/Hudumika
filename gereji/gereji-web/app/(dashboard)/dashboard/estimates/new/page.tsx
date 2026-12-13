import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "New Estimate",
  description: "Prepare an itemized labour and spare-parts workshop estimate for customer approval.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
