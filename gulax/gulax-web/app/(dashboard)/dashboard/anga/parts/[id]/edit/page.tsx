import { auth } from "@/lib/auth"
import { redirect, notFound } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { HudumikaError } from "@/lib/hudumika/client"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit Aviation Part",
  description: "Update PMA/OEM part numbers, alternates, and airworthiness certificate rules.",
  index: false,
})

export const dynamic = "force-dynamic"
const or404 = (e: unknown): never => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }


export default async function EditAngaPartPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "manage:anga")) redirect("/dashboard/anga")
  const { id } = await params
  const p = await angaGet<AngaRow>(`/parts/${encodeURIComponent(id)}`).catch(or404)
  return (
    <>
      <Header title={`Edit ${String(p.pn)}`} />
      <main className="g-main">
        <RecordForm
          endpoint={`/api/anga/parts/${id}`}
          backHref="/dashboard/anga"
          backLabel="Back to catalogue"
          redirectTo="/dashboard/anga"
          initial={p}
          blankAs="empty"
          fields={[
            { name: "pn", label: "Part number", required: true },
            { name: "description", label: "Description", wide: true },
            { name: "manufacturer", label: "Manufacturer" },
            { name: "cageCode", label: "CAGE code" },
            { name: "ataChapter", label: "ATA chapter" },
            { name: "uom", label: "Unit of measure", required: true },
            { name: "hazmatClass", label: "Hazmat class" },
            { name: "hsCode", label: "HS code" },
            { name: "leadTimeDays", label: "Lead time (days)", type: "number", min: 0 },
            { name: "serialised", label: "Serialised", type: "checkbox" },
            { name: "rotable", label: "Rotable", type: "checkbox" },
            { name: "shelfLifeControlled", label: "Shelf-life controlled", type: "checkbox" },
            { name: "exportControlled", label: "Export controlled", type: "checkbox" },
            { name: "prohibited", label: "Prohibited", type: "checkbox" },
            { name: "certificateRequired", label: "Certificate required to ship", type: "checkbox" },
            { name: "dutySuspensionEligible", label: "Duty suspension eligible", type: "checkbox" },
          ]}
        />
      </main>
    </>
  )
}
