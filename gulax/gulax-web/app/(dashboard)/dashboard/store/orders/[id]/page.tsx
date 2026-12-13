import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Order Details",
  description: "Verify payment references, reconcile partial settlements, and process FinOps reversals.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
