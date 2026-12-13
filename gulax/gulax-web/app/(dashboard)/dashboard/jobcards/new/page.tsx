import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "New Job Card",
  description: "Check in a vehicle or equipment asset and open a new workshop service job card.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
