import { Header } from "@/components/layout/header"
import { BookingForm } from "../_booking-form"
import { bookingFormOptions } from "../_booking-data"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Register Fundi Profile",
  description: "Onboard a new certified fundi or technician profile into the Gulax workshop roster.",
  index: false,
})

export default async function NewBookingPage() {
  const opts = await bookingFormOptions()
  return (
    <>
      <Header title="New booking" />
      <main className="g-main">
        <BookingForm mode="new" initial={{}} {...opts} />
      </main>
    </>
  )
}
