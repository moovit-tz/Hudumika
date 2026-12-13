import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "File Insurance Claim",
  description: "Submit a new motor or workshop custody claim linked to an active policy.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
