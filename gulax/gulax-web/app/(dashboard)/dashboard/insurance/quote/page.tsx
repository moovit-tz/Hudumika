import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Cover Quote Calculator",
  description: "Estimate comprehensive, third-party, and add-on insurance premiums across vehicle classes.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
