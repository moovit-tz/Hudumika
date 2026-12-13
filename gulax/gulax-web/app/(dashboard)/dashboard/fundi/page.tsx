import { auth } from "@/lib/auth"
import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "My work",
  description: "Your own bookings, job cards and tasks: what's on now, what's booked ahead, and where you've been tagged.",
  index: false,
})

/** Who may start a booking from here: independent fundis (their own customers) and front-desk staff. */
const CAN_BOOK = new Set(["independent_fundi", "owner", "admin", "receptionist", "super_admin"])

export default async function Page() {
  const session = await auth()
  return <PageClient canBook={CAN_BOOK.has(session?.user?.role ?? "")} />
}
