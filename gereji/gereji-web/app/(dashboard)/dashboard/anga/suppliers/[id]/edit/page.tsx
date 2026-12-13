import { auth } from "@/lib/auth"
import { redirect, notFound } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { HudumikaError } from "@/lib/hudumika/client"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit Aviation Supplier",
  description: "Maintain approved aviation vendor ratings and EASA/FAA/TCAA certificate expiry.",
  index: false,
})

export const dynamic = "force-dynamic"
const or404 = (e: unknown): never => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }
const STATUS = ["pending", "approved", "expired", "rejected"].map(s => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))

export default async function EditAngaSupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "manage:anga")) redirect("/dashboard/anga/suppliers")
  const { id } = await params
  const s = await angaGet<AngaRow>(`/suppliers/${encodeURIComponent(id)}`).catch(or404)
  return (
    <>
      <Header title={`Edit ${s.name}`} />
      <main className="g-main">
        <RecordForm
          endpoint={`/api/anga/suppliers/${id}`}
          backHref="/dashboard/anga/suppliers"
          backLabel="Back to suppliers"
          initial={s}
          fields={[
            { name: "name", label: "Name", required: true },
            { name: "contactEmail", label: "Contact email", type: "email" },
            { name: "contactPhone", label: "Contact phone", type: "tel" },
            { name: "approvalStatus", label: "Approval", type: "select", options: STATUS, required: true },
            { name: "approvalScope", label: "Approval scope", wide: true },
            { name: "approvalExpiry", label: "Approval expires", type: "date" },
          ]}
        />
      </main>
    </>
  )
}
