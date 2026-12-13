import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "New Insurance Policy",
  description: "Record an issued motor or commercial cover policy with premium and excess terms.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
