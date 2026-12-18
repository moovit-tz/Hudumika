import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { getVehicle } from "@/lib/data/vehicles"
import { listCustomers } from "@/lib/data/customers"
import { buildPageMetadata } from "@/lib/seo"
import { equipmentType } from "@/lib/equipment-types"
import { isRoadVehicle, unitWords } from "@/lib/units"
import {
  BODY_TYPES,
  DRIVE_TYPES,
  FUEL_TYPES,
  MANUFACTURE_MONTHS,
  ORIGIN_MARKETS,
  STEERING_TYPES,
  TRANSMISSION_TYPES,
} from "@/lib/car-data"

const FUELS = FUEL_TYPES.map((v) => ({ value: v, label: v }))
const BODIES = BODY_TYPES.map((b) => ({ value: b.id, label: b.label }))
const TRANSMISSIONS = TRANSMISSION_TYPES.map((t) => ({ value: t, label: t }))
const STEERINGS = STEERING_TYPES.map((s) => ({ value: s.value, label: s.label }))
const DRIVES = DRIVE_TYPES.map((d) => ({ value: d, label: d }))
const ORIGINS = ORIGIN_MARKETS.map((o) => ({ value: o, label: o }))
const MONTHS = MANUFACTURE_MONTHS.map((m) => ({ value: String(m.value), label: m.label }))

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
            ...(road ? [
              { name: "modelCode", label: "Model / Chassis code", placeholder: "e.g. GDJ150W, NT32, SC6458" },
              { name: "bodyType", label: "Body type", type: "select" as const, options: BODIES },
            ] : []),
            { name: "year", label: "Year", type: "number", min: 1900 },
            ...(road ? [
              { name: "manufactureMonth", label: "Manufacture month (1–12)", type: "number" as const, min: 1, placeholder: MONTHS[0]?.label },
              { name: "color", label: "Colour" },
              { name: "fuelType", label: "Fuel / Energy", type: "select" as const, options: FUELS, required: true },
              { name: "transmission", label: "Transmission", type: "select" as const, options: TRANSMISSIONS },
              { name: "steering", label: "Steering", type: "select" as const, options: STEERINGS },
              { name: "driveType", label: "Drivetrain", type: "select" as const, options: DRIVES },
              { name: "engineSize", label: "Engine displacement / Battery", placeholder: "e.g. 2,800cc (2.8L)" },
              { name: "originCountry", label: "Origin / Market", type: "select" as const, options: ORIGINS },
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
