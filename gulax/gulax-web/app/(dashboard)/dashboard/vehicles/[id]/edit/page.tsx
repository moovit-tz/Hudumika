import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { getVehicle } from "@/lib/data/vehicles"
import { listCustomers } from "@/lib/data/customers"
import { buildPageMetadata } from "@/lib/seo"
import { equipmentType } from "@/lib/equipment-types"
import { isRoadVehicle, unitWords } from "@/lib/units"

const FUELS = ["Petrol", "Diesel", "Hybrid", "Electric", "LPG"].map(v => ({ value: v, label: v }))

export const metadata = buildPageMetadata({
  title: "Edit Vehicle",
  description: "Update vehicle specifications, registration details, current mileage, and customer owner.",
  index: false,
})

export default async function EditVehiclePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [detail, customers] = await Promise.all([getVehicle(id), listCustomers()])
  if (!detail) notFound()
  const v = detail.vehicle
  const road = isRoadVehicle(v.industry), type = equipmentType(v.industry), words = unitWords(v.industry)
  return (
    <>
      <Header title={`Edit ${v.plate}`} />
      <main className="g-main">
        <RecordForm
          endpoint={`/api/vehicles/${id}`}
          backHref={`/dashboard/vehicles/${id}`}
          backLabel={`Back to ${words.one}`}
          initial={{ ...v }}
          fields={[
            { name: "plate", label: road ? "Number plate" : type.identifierLabel, required: true },
            { name: "customerId", label: "Owner", type: "select", options: customers.map(c => ({ value: c.id, label: c.name })) },
            { name: "make", label: "Make", required: true },
            { name: "model", label: "Model", required: true },
            { name: "year", label: "Year", type: "number", min: 1900 },
            // Where it is, its meter and its specifications are kept on its equipment record.
            ...(road ? [
              { name: "color", label: "Colour" },
              { name: "fuelType", label: "Fuel", type: "select" as const, options: FUELS, required: true },
              { name: "engineSize", label: "Engine size", placeholder: "e.g. 2.0L" },
              { name: "mileage", label: "Mileage (km)", type: "number" as const, min: 0 },
            ] : []),
            { name: "vin", label: type.secondIdentifierLabel ?? "Serial number" },
            { name: "notes", label: "Notes", type: "textarea" },
          ]}
        />
      </main>
    </>
  )
}
