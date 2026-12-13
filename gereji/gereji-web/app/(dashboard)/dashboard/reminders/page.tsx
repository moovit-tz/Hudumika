import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Service Reminders",
  description: "Evaluate meter/calendar due rules and track SMS and notification reminder delivery.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
