import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { getCustomer } from "@/lib/data/customers"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit Customer",
  description: "Update customer contact details, billing preferences, and account notes.",
  index: false,
})

export default async function EditCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const c = await getCustomer(id)
  if (!c) notFound()
  return (
    <>
      <Header title={`Edit ${c.name}`} />
      <main className="g-main">
        <RecordForm
          endpoint={`/api/customers/${id}`}
          backHref={`/dashboard/customers/${id}`}
          backLabel="Back to customer"
          initial={{ ...c }}
          fields={[
            { name: "name", label: "Name", required: true },
            { name: "phone", label: "Phone", type: "tel" },
            { name: "email", label: "Email", type: "email" },
            { name: "address", label: "Address", wide: true },
            { name: "notes", label: "Notes", type: "textarea" },
          ]}
        />
      </main>
    </>
  )
}
