import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "New Customer",
  description: "Register a new private or fleet customer in the unified Hudumika CRM directory.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
