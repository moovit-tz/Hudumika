import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Edit Job Card",
  description: "Update job card work scope, multi-point inspection findings, priority, and stage.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
