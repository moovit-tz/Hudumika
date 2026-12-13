import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { gulaxApi } from "@/lib/hudumika/gulax-api"
import { HudumikaError } from "@/lib/hudumika/client"
import { BookingForm } from "../../_booking-form"
import { bookingFormOptions } from "../../_booking-data"
import { buildPageMetadata } from "@/lib/seo"

type Booking = {
  id: string; booking_number: string; customer_id: string; asset_id: string; industry_key: string; status: string
  requested_tasks: { title: string }[]; preferred_date: string | null; assigned_provider_id: string | null; internal_notes?: string | null
}

export const metadata = buildPageMetadata({
  title: "Edit Fundi Profile",
  description: "Update fundi trade certifications, license expiry, and workshop authorization scopes.",
  index: false,
})

export default async function EditBookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  let booking: Booking
  try {
    booking = (await gulaxApi.get<{ booking: Booking }>(`/v1/gulax/bookings/${encodeURIComponent(id)}`)).booking
  } catch (e) {
    if (e instanceof HudumikaError && e.status === 404) notFound()
    throw e
  }
  const opts = await bookingFormOptions()
  return (
    <>
      <Header title={`Edit ${booking.booking_number}`} />
      <main className="g-main">
        <BookingForm
          mode="edit"
          bookingId={booking.id}
          initial={{
            customer_id: booking.customer_id, asset_id: booking.asset_id, industry_key: booking.industry_key,
            tasks: (booking.requested_tasks ?? []).map(t => t.title).join("\n"),
            preferred_date_iso: booking.preferred_date, assigned_provider_id: booking.assigned_provider_id ?? "",
            internal_notes: booking.internal_notes ?? "",
          }}
          {...opts}
        />
      </main>
    </>
  )
}
