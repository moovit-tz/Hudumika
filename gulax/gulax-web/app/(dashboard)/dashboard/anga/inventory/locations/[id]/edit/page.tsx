import { auth } from "@/lib/auth"
import { redirect, notFound } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit Hangar Bin Location",
  description: "Configure aviation quarantine, bonded storage, and serviceable shelf bin settings.",
  index: false,
})

export const dynamic = "force-dynamic"
const CUSTOMS = [{ value: "DUTY_PAID", label: "Duty-paid" }, { value: "BONDED", label: "Bonded" }]

export default async function EditAngaLocationPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "manage:anga")) redirect("/dashboard/anga/inventory/locations")
  const { id } = await params
  const loc = (await angaGet<AngaRow[]>("/locations")).find((l: AngaRow) => l.id === id)
  if (!loc) notFound()
  return (
    <>
      <Header title="Edit bin location" />
      <main className="g-main">
        <RecordForm
          endpoint={`/api/anga/locations/${id}`}
          backHref="/dashboard/anga/inventory/locations"
          backLabel="Back to locations"
          initial={loc}
          fields={[
            { name: "warehouse", label: "Warehouse", required: true },
            { name: "zone", label: "Zone" },
            { name: "rack", label: "Rack" },
            { name: "shelf", label: "Shelf" },
            { name: "bin", label: "Bin" },
            { name: "customsZone", label: "Customs zone", type: "select", options: CUSTOMS, required: true },
            { name: "isActive", label: "In use", type: "checkbox" },
          ]}
        />
      </main>
    </>
  )
}
