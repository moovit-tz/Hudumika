import { Suspense } from "react"
import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { buildPageMetadata } from "@/lib/seo"
import { activeIndustry } from "@/lib/data/industry"
import BookingsClient from "./_bookings-client"

export const metadata = buildPageMetadata({
  title: "Bookings",
  description:
    "The booking desk: today's bookings, who is doing them, what needs action, and new bookings.",
  index: false,
})

export default async function BookingsPage() {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:dashboard")) redirect("/dashboard")
  return (
    <Suspense fallback={null}>
      <BookingsClient key={(await activeIndustry()) ?? "all"} />
    </Suspense>
  )
}
