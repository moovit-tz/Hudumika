import { auth } from "@/lib/auth"
import { redirect, notFound } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { HudumikaError } from "@/lib/hudumika/client"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit Aviation Customer",
  description: "Update airline or operator contacts, AOC references, and billing settings.",
  index: false,
})

export const dynamic = "force-dynamic"
const or404 = (e: unknown): never => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }

export default async function EditAngaCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "manage:anga")) redirect("/dashboard/anga/customers")
  const { id } = await params
  const c = await angaGet<AngaRow>(`/customers/${encodeURIComponent(id)}`).catch(or404)
  return (
    <>
      <Header title={`Edit ${c.name}`} />
      <main className="g-main">
        <RecordForm
          endpoint={`/api/anga/customers/${id}`}
          backHref={`/dashboard/anga/customers/${id}`}
          backLabel="Back to customer"
          initial={c}
          fields={[
            { name: "name", label: "Name", required: true },
            { name: "email", label: "Email", type: "email" },
            { name: "phone", label: "Phone", type: "tel" },
            { name: "currency", label: "Currency", required: true, placeholder: "USD" },
            { name: "paymentTermsDays", label: "Payment terms (days)", type: "number", min: 0 },
            { name: "taxId", label: "Tax ID" },
            { name: "address", label: "Address", wide: true },
            { name: "escalationContactName", label: "Escalation contact" },
            { name: "escalationContactPhone", label: "Escalation phone", type: "tel" },
            { name: "escalationContactEmail", label: "Escalation email", type: "email" },
          ]}
        />
      </main>
    </>
  )
}
