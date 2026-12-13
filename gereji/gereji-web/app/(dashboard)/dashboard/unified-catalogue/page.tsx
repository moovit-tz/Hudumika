import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Unified Catalogue & Serialized Units",
  description: "Track serialized assets and high-value units across sales, hire, and workshop commitments.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
