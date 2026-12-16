import { listJobCards } from "@/lib/data/job-cards"
import { activeIndustry } from "@/lib/data/industry"
import { JobCardsClient } from "./_jobcards-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Job Cards",
  description: "Job Cards workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function JobCardsPage() {
  const industry = await activeIndustry()
  const rows = await listJobCards({ industry })
  const jobs = rows.map(r => ({
    id: r.id, number: r.number, status: r.status, priority: r.priority, description: r.description,
    mileageIn: r.mileageIn, checkinAt: r.checkinAt, createdAt: r.createdAt,
    vehicleId: r.vehicleId, plate: r.plate, make: r.make, model: r.model,
    customerId: r.customerId, customerName: r.customerName, customerPhone: r.customerPhone,
    assignedToId: r.assignedToId, mechanicName: r.mechanicName, invoiceId: r.invoiceId,
    nextServiceDate: r.nextServiceDate, nextServiceKm: r.nextServiceKm, industry: r.industry, meterType: r.meterType,
  }))

  return (
    <main className="kb-page">
      <JobCardsClient key={industry ?? "all"} jobs={jobs} />
    </main>
  )
}
