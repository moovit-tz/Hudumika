import { getCustomer } from "@/lib/data/customers"
import { listVehicles } from "@/lib/data/vehicles"
import { listJobCards } from "@/lib/data/job-cards"
import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { CustomerProfile } from "./customer-profile"
import { buildPageMetadata } from "@/lib/seo"

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const customer = await getCustomer(id).catch(() => null)
  return buildPageMetadata({
    title: customer?.name ?? "Customer",
    description: "Customer 360 profile, linked vehicles, and workshop job card history.",
    index: false,
  })
}

export default async function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const customer = await getCustomer(id)
  if (!customer) notFound()

  const [customerVehicles, jobs] = await Promise.all([
    listVehicles({ customerId: id }),
    listJobCards({ customerId: id }),
  ])

  return (
    <>
      <Header title={customer.name} />
      <main className="g-main">
        <CustomerProfile
          customer={customer}
          vehicles={customerVehicles.map(v => ({
            id: v.id, plate: v.plate, make: v.make, model: v.model, year: v.year, color: v.color, fuelType: v.fuelType,
          }))}
          jobs={jobs.slice(0, 40).map(j => ({
            id: j.id, number: j.number, status: j.status, description: j.description,
            checkinAt: j.checkinAt, plate: j.plate, make: j.make, model: j.model,
          }))}
        />
      </main>
    </>
  )
}
