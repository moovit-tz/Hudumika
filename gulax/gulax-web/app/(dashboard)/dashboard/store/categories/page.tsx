import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Store Categories",
  description: "Organize spare-parts and equipment product categories across counter and storefront.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
