import { Header } from "@/components/layout/header"
import { BookingForm } from "../_booking-form"
import { bookingFormOptions } from "../_booking-data"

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
