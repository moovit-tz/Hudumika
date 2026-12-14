import { Suspense } from "react"
import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Customer Portal",
  description: "Track your vehicles, open job cards, service reminders, quotes, and invoices in Gulax.",
  index: false,
})

export default function Page() {
  return (
    <Suspense>
      <PageClient />
    </Suspense>
  )
}
