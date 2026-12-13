import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "New Parts Diagram",
  description: "Upload and annotate an exploded parts schematic for interactive workshop fitment lookup.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
