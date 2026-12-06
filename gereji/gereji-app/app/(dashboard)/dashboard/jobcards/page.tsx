import { Header } from "@/components/layout/header"
import { listJobCards } from "@/lib/data/job-cards"
import { JobCardsClient } from "./_jobcards-client"

export const metadata = { title: "Job Cards" }

export default async function JobCardsPage() {
  const rows = await listJobCards()
  const jobs = rows.map(r => ({
    id: r.id, number: r.number, status: r.status, priority: r.priority, description: r.description,
    mileageIn: r.mileageIn, checkinAt: r.checkinAt, createdAt: r.createdAt,
    plate: r.plate, make: r.make, model: r.model,
    customerName: r.customerName, customerPhone: r.customerPhone, mechanicName: r.mechanicName,
  }))

  return (
    <>
      <Header title="Job Cards" />
      <main className="kb-page">
        <JobCardsClient jobs={jobs} />
      </main>
    </>
  )
}
