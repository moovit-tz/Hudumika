import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Branches & Locations",
  description: "Manage garage branches, slipways, hangars, and store warehouse pickup locations.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
